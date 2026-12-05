FROM node:24.22.3-bookworm-slim@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530
RUN apt-get update && apt-get install -y --no-install-recommends chromium poppler-utils && rm -rf /var/lib/apt/lists/*
WORKDIR /worker
COPY --chown=node:node LICENSE NOTICE ./
COPY --chown=node:node deploy/renderer-worker.mjs ./renderer-worker.mjs
USER node
ENTRYPOINT ["node", "renderer-worker.mjs"]
