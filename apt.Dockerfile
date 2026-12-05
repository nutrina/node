# syntax=docker/dockerfile:1

# Patched Debian image of an upstream tag that is not Node: the upstream image with Debian's
# security updates applied. One Dockerfile covers every flavor in flavors.json that names it:
#   docker build -f apt.Dockerfile --build-arg BASE_IMAGE=chromedp/headless-shell:159.0.8154.59 -t nutrina/headless-shell:159.0.8154.59 .
#
# Only `apt-get upgrade`: these images have no npm to patch, and no Node to run
# scripts/patch-image.js. chromedp/headless-shell is rebuilt when Chromium moves, not when Debian
# fixes a library: on 2026-12-05 its newest digest (159.0.8154.59, also `stable` and `latest`)
# still shipped OpenSSL 3.5.9 with fixable High CVEs that Debian had fixed in 3.5.10. That gap is
# what this closes. Entrypoint, command, user and working directory stay as upstream has them.

ARG BASE_IMAGE=chromedp/headless-shell:159.0.8154.59
FROM ${BASE_IMAGE}

ARG BASE_IMAGE

# BASE_IMAGE is not an official image, so it has a namespace and no library/ prefix.
LABEL org.opencontainers.image.source="https://github.com/nutrina/node" \
      org.opencontainers.image.url="https://github.com/nutrina/node" \
      org.opencontainers.image.description="Upstream image with Debian security updates applied" \
      org.opencontainers.image.base.name="docker.io/${BASE_IMAGE}"

# /etc/apt-image-patch.txt records what was upgraded, one "name (old -> new)" per line, in the
# same form as apk.Dockerfile's record. Nothing new is installed and the package lists are removed,
# so the image only differs from upstream in the upgraded packages.
#
# CACHE_DATE is the build day (CI passes the run date). Changing it every day keeps a build cache
# from serving an earlier day's `apt-get upgrade` layer when the base image has not changed.
ARG CACHE_DATE=unknown
RUN export DEBIAN_FRONTEND=noninteractive \
    && apt-get update \
    && apt-get -s upgrade | sed -n 's/^Inst \([^ ]*\) \[\([^]]*\)\] (\([^ ]*\) .*/\1 (\2 -> \3)/p' > /etc/apt-image-patch.txt \
    && apt-get upgrade -y --no-install-recommends \
    && apt-get clean \
    && rm -rf /var/lib/apt/lists/* \
    && cat /etc/apt-image-patch.txt

ARG IMAGE_REVISION=unknown
LABEL org.opencontainers.image.revision="${IMAGE_REVISION}"
