# Patched Node.js images

Docker images that start from the official [Node.js image](https://hub.docker.com/_/node) and clear the vulnerabilities Grype can actually fix. CI builds each flavor, scans that image with Grype, and publishes it to Docker Hub only when the scan passes.

```dockerfile
FROM nutrina/node:24.24.0-bookworm-slim
```

The images keep the official entrypoint, command, and root user, so they can replace `node:24.24.0-alpine` and `node:24.24.0-bookworm-slim`.

The same pipeline also publishes patched Alpine images of two other official images, `nutrina/nginx` and `nutrina/golang`, and a patched Debian image of `chromedp/headless-shell`, `nutrina/headless-shell` (see [Other images](#other-images)).

## Flavors

`flavors.json` is the list CI builds. Every entry pins the official patch release.

| Published image | Official base |
| --- | --- |
| `nutrina/node:24.24.0-alpine` | `node:24.24.0-alpine` |
| `nutrina/node:24.24.0-bookworm-slim` | `node:24.24.0-bookworm-slim` |
| `nutrina/nginx:1.31.11-alpine-slim` | `nginx:1.31.11-alpine-slim` |
| `nutrina/golang:1.27.5-alpine` | `golang:1.27.5-alpine` |
| `nutrina/headless-shell:160.0.8195.45` | `chromedp/headless-shell:160.0.8195.45` |

Each publish also pushes a date tag, such as `nutrina/node:24.22.2-bookworm-slim-20261029`. The version tag moves when that Node release is rebuilt with newer packages. The date tag stays on that build.

Images are published for `linux/amd64` and `linux/arm64`.

## What the build changes

The Dockerfile runs `scripts/patch-image.js`.

1. It upgrades distro packages (`apt-get upgrade` on Debian, `apk upgrade` on Alpine).
2. It installs the npm version in `patches.json` when the base image has an older npm. Node 24.24.0 ships npm 11.21.3. The pin is npm 11.21.3.
3. It replaces the bundled npm dependencies named in `patches.json` with those exact versions, staying on the same major and never downgrading a newer copy.

`/etc/node-image-patch.json` records the npm version and package versions that ended up in the image.

On 29 October 2026, Grype 0.121.0 reported these fixable findings in the official images. The rest were distro packages Debian or Alpine will not fix, and `apt-get` / `apk` had nothing newer to install that day.

| Official image | Fixable findings | After this patch |
| --- | --- | --- |
| `node:24.22.2-bookworm-slim` (npm 11.19.1) | 17, all in npm | 0 |
| `node:24.22.2-alpine` (npm 11.19.1) | 17, all in npm | 0 |

Upgrading to npm 11.21.1 cleared every fixable package on the Bookworm image except `undici@6.29.0` and `ip-address@10.7.2`. `patches.json` pins those to `6.29.1` and `10.7.4`. Alpine gets the same pins.

On 5 December 2026, `patches.json` added `glob@13.0.7` (GHSA-3g3m-2fjr-6pw4, now fixed on glob 13) and `tar@7.5.24` (GHSA-ph3c-p786-j4rp), replacing npm's bundled `glob@13.0.6` and `tar@7.5.22`.

On 27 December 2026, `patches.json` added `postcss-selector-parser@7.1.8` (GHSA-67xj-gfww-g738), replacing npm's bundled `postcss-selector-parser@7.1.6`.

Grype still lists High findings in packages such as glibc, perl, ncurses, and busybox. Those are marked wont-fix or have no fixed package, so a rebuild cannot clear them. The CI gate fails on fixable findings at medium or above. The full report is uploaded as a workflow artifact.

## Other images

A flavor with `image`, `base` and `dockerfile` is not Node. It is built from `apk.Dockerfile`, which takes the official image (`BASE_IMAGE`) and runs `apk upgrade`, and nothing else: there is no npm to patch and no Node to run `scripts/patch-image.js`. `/etc/apk-image-patch.txt` lists what was upgraded.

Alpine often publishes a fix days before the official image is rebuilt with it. On 7 November 2026, every `nginx:*-alpine*` and `golang:*-alpine` tag still shipped zlib 1.3.2-r1 (CVE-2026-4738, critical), while Alpine already had 1.4-r0. These flavors close that gap. The scan and the push are the same as for Node. `smoke` chooses the smoke test: `nginx` serves its welcome page, `go` builds and runs a binary.

```json
{"tag": "1.31.11-alpine-slim", "image": "nutrina/nginx", "base": "nginx:1.31.11-alpine-slim", "dockerfile": "apk.Dockerfile", "smoke": "nginx", "aliases": []}
```

### headless-shell

`chromedp/headless-shell` is Debian, so its flavor names `apt.Dockerfile`, which does the same with `apt-get upgrade` and records the upgrades in `/etc/apt-image-patch.txt`. chromedp rebuilds the image when Chromium moves, not when Debian fixes a library. On 5 December 2026 its newest digest, 159.0.8154.59 (also `stable` and `latest`), still shipped OpenSSL 3.5.9 with fixable High CVEs that Debian had fixed in 3.5.10. The tag is the Chromium version. The `chrome` smoke test checks that version and prints a page to PDF.

```json
{"tag": "160.0.8195.45", "image": "nutrina/headless-shell", "base": "chromedp/headless-shell:160.0.8195.45", "dockerfile": "apt.Dockerfile", "smoke": "chrome", "aliases": []}
```

The rules in `.grype.yaml` are npm's, so on these images they match nothing and `check-ignored-fixes.js` warns, as it does for any flavor a rule does not apply to.

The first push of `nutrina/nginx`, `nutrina/golang` and `nutrina/headless-shell` creates those Docker Hub repositories. `DOCKERHUB_TOKEN` needs write access to them, which a token scoped to `nutrina/node` alone does not have.

## CI

`.github/workflows/images.yml` runs on pull requests, on pushes to `main`, every Monday at 06:00 UTC, and on manual dispatch.

Each flavor is built once, for `linux/amd64` and `linux/arm64`, into an OCI archive. Grype scans every platform in that archive before anything is published. The Grype version and the failing severity are `grype` and `failOn` in `flavors.json`. The job fails when any platform has a fixable finding at medium or above.

After the scan passes, CI loads the amd64 image from the same archive and runs the smoke test (`node`, `npm`, and a real `npm install` as the `node` user). The push copies that archive to Docker Hub. It does not build the image again, and it checks that the scan wrote its pass marker. A failed scan or a failed smoke test skips the push. Pull requests build and scan, and they do not push. The Grype reports are uploaded as workflow artifacts.

A merge to `main` does not build the image again when a pull request already built it. Pull request runs from branches in this repository upload the tested OCI archive for 7 days. Its name includes a hash of the build inputs: the flavor's Dockerfile, `.dockerignore`, `patches.json`, `scripts/patch-image.js`, the flavor's `image`, `tag`, `nodeTag` and `base`, and the platforms. A push to `main` looks for an archive with the same hash and uses it in place of a build. It still scans that archive with the current Grype database, runs the ignored-advisory check and the smoke test, and only then pushes. The summary links the run that built it. When no archive matches, for example after it expired or a commit on `main` changed an input, `main` builds as before. Archives from forks are never used. Scheduled and manual runs always build, to pick up new base images and distro updates. A reused image's `org.opencontainers.image.revision` label is the pull request commit it was built from.

Each image job writes its tags to the run's summary page. On `main`, the summary lists every published tag with the digest of the pushed image and a `docker pull` command pinned to that digest. On pull requests, it lists the tags a merge would publish.

### Releases

The [latest release](https://github.com/nutrina/node/releases/latest) lists every image currently published. After the image jobs on `main` finish, the `publish` job writes one release per publish day, named `images-YYYYMMDD` after the date in that day's tags. Its notes have a table of each image with its tags, official base, and digest, a `docker pull` line pinned to each digest, and what each build changed (npm and its patched dependencies for Node, upgraded apk packages for nginx and golang). Images that failed are listed under "Not published", and their previous tags stay as they were. `images.json` is attached for scripts.

A second run on the same day, such as a re-run of failed jobs, updates that day's release rather than creating another one. An image published earlier that day stays listed even if a later run fails it. When no image was published, no release is written. Only the `publish` job can write to the repository (`contents: write`), and each release adds a git tag on the commit that was published.

Publishing needs a repository variable and a repository secret:

- `DOCKERHUB_USERNAME`, a variable. It is not a secret on purpose: GitHub masks secret values in logs and summaries, and the username is part of every image name.
- `DOCKERHUB_TOKEN`, a secret: a Docker Hub access token with write access

The published repository name is the `image` field in `flavors.json`.

## Add a flavor

Add an object to `flavors.json`. `nodeTag` is the official tag. `tag` is the name published here. `aliases` are extra names on the same image.

```json
{"tag": "24.24.0-alpine", "nodeTag": "24.24.0-alpine", "aliases": []}
```

## Update the pins

When the Grype step fails, it prints the package, the installed version, and the fixed version. Put the fixed version in `patches.json` when it is the same major. When the fix is only on a newer major, move the `npm` pin instead and rebuild. A pin is skipped when the base image is already newer, and the build fails when the only installed copy is a different major.

## Ignored advisories

Some fixes cannot be applied yet. For example, the fixed version may be on a new major that npm does not bundle, and `patch-image.js` will not swap npm's copy to a new major. Those advisories go in `.grype.yaml`, which every scan uses. Each rule names the advisory, the package, and the location, so the same advisory in any other package still fails the gate.

| Advisory | Package | Why it is ignored |
| --- | --- | --- |
| GHSA-g3hv-75wg-m249 | `minimatch` 10 bundled with npm | Fixed only in minimatch 11.0.1. npm 11.21.2 and 12.2.2 still bundle minimatch 10. |
| GHSA-mpg7-vg3p-wc3m | `tar` 7 bundled with npm | Fixed only in tar 8.0.0. npm 11.21.3 and 12.2.3 still depend on tar ^7.5.22. |
| GHSA-jmj2-9c5q-vw73 | `tar` 7 bundled with npm | Fixed only in tar 8.0.0. npm 11.21.3 and 12.2.3 still depend on tar ^7.5.22. |
| GHSA-3wwj-8j6r-q339 | `tar` 7 bundled with npm | Fixed only in tar 8.0.0. npm 11.21.3 and 12.2.3 still depend on tar ^7.5.22. |
| GHSA-4pf9-5fpx-xmr6 | `tar` 7 bundled with npm | Fixed only in tar 8.0.0. npm 11.21.3 and 12.2.3 still depend on tar ^7.5.22. |
| GHSA-gvrf-jx37-rjv5 | `tar` 7 bundled with npm | Fixed only in tar 8.0.0. npm 11.21.3 and 12.2.3 still depend on tar ^7.5.22. |
| GHSA-hqgx-p3r3-2cfg | `tar` 7 bundled with npm | Fixed only in tar 8.0.0. npm 11.21.3 and 12.2.3 still depend on tar ^7.5.22. |
| GHSA-6wwr-g865-f46r | `tar` 7 bundled with npm | Fixed only in tar 8.0.0. npm 11.21.3 and 12.2.3 still depend on tar ^7.5.22. |
| GHSA-mhqm-9wj8-w7r4 | `tar` 7 bundled with npm | Fixed only in tar 8.0.0. npm 11.21.3 and 12.2.3 still depend on tar ^7.5.22. |
| GHSA-72fp-85cc-g945 | `tar` 7 bundled with npm | Fixed only in tar 8.0.0. npm 11.21.3 and 12.2.3 still depend on tar ^7.5.22. |
| GHSA-rgjp-p5j7-w36x | `tar` 7 bundled with npm | Fixed only in tar 8.0.0. npm 11.21.3 and 12.2.3 still depend on tar ^7.5.22. |
| GHSA-xm6h-2993-3ch9 | `tar` 7 bundled with npm | Fixed only in tar 8.0.0. npm 11.21.3 and 12.2.3 still depend on tar ^7.5.22. |
| GHSA-wpwg-r92p-fjjh | `tar` 7 bundled with npm | Fixed only in tar 8.0.0. npm 11.21.3 and 12.2.3 still depend on tar ^7.5.22. |
| GHSA-qv2w-fc3h-pm27 | `tar` 7 bundled with npm | Fixed only in tar 8.0.0. npm 11.21.3 and 12.2.3 still depend on tar ^7.5.22. |
| GHSA-25mm-r35j-6hgm | `tar` 7 bundled with npm | Fixed only in tar 8.0.0. npm 11.21.3 and 12.2.3 still depend on tar ^7.5.22. |
| GHSA-9hmx-4f52-v64x | `tar` 7 bundled with npm | Fixed only in tar 8.0.0. npm 11.21.3 and 12.2.3 still depend on tar ^7.5.22. |
| GHSA-98v3-7xjr-fg83 | `tar` 7 bundled with npm | Fixed only in tar 8.0.0. npm 11.21.3 and 12.2.3 still depend on tar ^7.5.22. |
| GHSA-ffhw-4r4q-5cwv | `tar` 7 bundled with npm | Fixed only in tar 8.0.0. npm 11.21.3 and 12.2.3 still depend on tar ^7.5.22. |
| GHSA-7c32-79xj-j3jp | `tar` 7 bundled with npm | Fixed only in tar 8.0.2. npm 11.21.3 and 12.2.3 still depend on tar ^7.5.22. |
| GHSA-qxr8-q827-836c | `glob` 13 bundled with npm | Fixed only in glob 14.0.6. npm 11.21.3 and 12.2.3 still depend on glob ^13.0.6. |
| GHSA-c859-jr93-m5j4 | `minimatch` 10 bundled with npm | Fixed only in minimatch 11.0.8. npm 11.21.3 and 12.2.3 still depend on minimatch ^10.2.5. |
| GHSA-p96f-8xj2-g85p | `tar` 7 bundled with npm | Fixed only in tar 8.0.0. npm 11.21.3 and 12.2.3 still depend on tar ^7.5.22. |
| GHSA-9239-v992-p74f | `tar` 7 bundled with npm | Fixed only in tar 8.0.0. npm 11.21.3 and 12.2.3 still depend on tar ^7.5.22. |
| GHSA-343g-5v7x-x325 | `tar` 7 bundled with npm | Fixed only in tar 8.0.0. npm 11.21.3 and 12.2.3 still depend on tar ^7.5.22. |
| GHSA-5qxq-cgm8-6j7r | `tar` 7 bundled with npm | Fixed only in tar 8.0.0. npm 11.21.3 and 12.2.3 still depend on tar ^7.5.22. |

After the scan, CI runs `scripts/check-ignored-fixes.js`. It fails the job before the push when an ignored advisory has a fix this repo can apply:

- the advisory lists a fixed version on the installed major, so the fix can go in `patches.json`, or
- the finding is inside npm, and a newer npm release bundles only fixed copies. The releases checked are the latest on the pinned npm major and npm's `latest` tag.

The log and the job summary name the fix to apply. Apply it and remove the rule from `.grype.yaml` in the same change. A rule that matches nothing in a flavor gets a warning, not a failure, because the rules are shared across flavors.

## Go vulnerability check

For flavors with `"smoke": "go"`, CI runs `scripts/govulncheck.sh` after the smoke test. It installs [govulncheck](https://go.dev/doc/tutorial/govulncheck) inside the image (the version is `govulncheck` in `flavors.json`) and scans the toolchain binaries the image ships: `go`, `gofmt`, and the tools in `pkg/tool`.

The job fails, and the image is not pushed, when a binary calls a vulnerable function and the advisory names a fixed version. Advisories the binaries do not call, or that have no fix, are listed and do not fail. The reports are uploaded with the Grype reports.

The fix is almost always in the Go standard library, so it means a newer Go patch release. Move the flavor's `tag` and `base` in `flavors.json` to it, for example from `golang:1.27.3-alpine` to `golang:1.27.4-alpine`.

Build one flavor locally:

```sh
docker build --build-arg NODE_TAG=24.24.0-bookworm-slim -t nutrina/node:24.24.0-bookworm-slim .
docker run --rm nutrina/node:24.24.0-bookworm-slim node -p process.version
docker run --rm nutrina/node:24.24.0-bookworm-slim cat /etc/node-image-patch.json
```

`NODE_TAG` defaults to `24.24.0-bookworm-slim`.

## Run the CI checks locally

CI runs the scan, the ignored-advisory check, the smoke test, and govulncheck for Go flavors from scripts. `scripts/test-flavor.sh` builds a flavor and runs the same scripts on it, without pushing:

```sh
scripts/test-flavor.sh 24.24.0-alpine        # one flavor, this machine's platform
scripts/test-flavor.sh                       # every flavor
scripts/test-flavor.sh --all-platforms 24.24.0-alpine
scripts/test-flavor.sh --skip-build 24.24.0-alpine   # rescan the last build
```

It needs Docker with buildx and the containerd image store (the Docker Desktop default), `grype`, `jq`, and `node`. When `yq` is not installed, the `mikefarah/yq` image is used instead. Archives and Grype reports go to `.local-test/`. By default only this machine's platform is built, so arm64-only or amd64-only findings can still fail in CI. Use `--all-platforms` to build and scan both.

The scripts also run on their own:

| Script | What it does |
| --- | --- |
| `scripts/scan-image.sh <oci-archive> [out-dir] [platforms]` | Grype scan, fails at `failOn` |
| `scripts/check-ignored.sh <grype-full-*.json>...` | Runs `check-ignored-fixes.js` with the rules from `.grype.yaml` |
| `scripts/smoke-test.sh <flavor-tag> <image>` | The flavor's smoke test on a local image |
| `scripts/govulncheck.sh <image> [out-dir]` | govulncheck on the Go binaries in a local image |
