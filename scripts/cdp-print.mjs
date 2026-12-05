// Prints a page to PDF through the Chrome DevTools Protocol, the way chromedp drives
// headless-shell, and fails unless a PDF comes back. scripts/smoke-test.sh runs it in a
// node container that shares the browser container's network, so it reaches the
// browser on 127.0.0.1:9222 (run.sh's socat in front of the DevTools port).
//
//   node cdp-print.mjs
//
// headless-shell 159 hangs on the one-shot command-line modes (--print-to-pdf,
// --dump-dom), upstream as well, so the smoke test cannot use them.

const endpoint = 'http://127.0.0.1:9222'
const deadline = Date.now() + 60_000

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

let version
while (!version) {
  try {
    version = await (await fetch(`${endpoint}/json/version`)).json()
  } catch (error) {
    if (Date.now() > deadline) throw new Error(`no DevTools endpoint at ${endpoint}: ${error.message}`)
    await sleep(500)
  }
}
console.log(version.Browser)

const ws = new WebSocket(version.webSocketDebuggerUrl)
await new Promise((resolve, reject) => {
  ws.onopen = resolve
  ws.onerror = () => reject(new Error('could not open the DevTools WebSocket'))
})

let nextId = 1
const pending = new Map()
const waiters = []
ws.onmessage = ({ data }) => {
  const message = JSON.parse(data)
  if (message.id && pending.has(message.id)) {
    const { resolve, reject } = pending.get(message.id)
    pending.delete(message.id)
    if (message.error) reject(new Error(`${message.error.message} (${message.error.code})`))
    else resolve(message.result)
  } else if (message.method) {
    for (const waiter of waiters) if (waiter.method === message.method && waiter.sessionId === message.sessionId) waiter.resolve(message.params)
  }
}

const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
  const id = nextId++
  pending.set(id, { resolve, reject })
  ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
})
const once = (method, sessionId) => new Promise((resolve) => waiters.push({ method, sessionId, resolve }))

const timer = setTimeout(() => {
  console.error('timed out printing to PDF')
  process.exit(1)
}, Math.max(deadline - Date.now(), 10_000))

const { targetId } = await send('Target.createTarget', { url: 'about:blank' })
const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true })
await send('Page.enable', {}, sessionId)
const loaded = once('Page.loadEventFired', sessionId)
// Romanian's letters: they need the image's fonts, which an upgrade could drop.
await send('Page.navigate', { url: 'data:text/html;charset=utf-8,<h1>Ofertă: ț ș ă î â</h1>' }, sessionId)
await loaded
const { data } = await send('Page.printToPDF', {}, sessionId)
const pdf = Buffer.from(data, 'base64')
if (pdf.subarray(0, 5).toString() !== '%PDF-') throw new Error('Page.printToPDF did not return a PDF')
console.log(`PDF printed, ${pdf.length} bytes`)

clearTimeout(timer)
ws.close()
