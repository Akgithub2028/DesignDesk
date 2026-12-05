# DesignDesk

A collaborative workspace for designing and reviewing editable screens, under independent development. The first increment lets someone create an account, sign in, search their own canvases, create a private canvas with a starting page and rename it. Sign-out revokes the session. The remaining editor and collaboration workflows are tracked in the [implementation tracker](IMPLEMENTATION_TRACKER.md).

## Run locally

Use the Node version in `.nvmrc`.

```sh
npm ci
npm run build
npm start
```

Open localhost on port 3000. Local defaults keep the SQLite file under `data/`. Copy `.env.example` to `.env` to set a different origin, data path or signup policy. With SMTP configured, new accounts must verify their email. Verified accounts can request a password reset from sign-in. Local development can run without a relay.

```sh
npm run lint
npm run typecheck
npm test
npx playwright-core install chromium
npm run test:browser
```

With a compatible system Chromium, set `CHROMIUM_PATH` for the browser check.

The [MVP launch tracker](docs/MVP_LAUNCH_TRACKER.md) tracks the hosted Render, Neon and Vercel cutover. The [deployment guide](DEPLOYMENT.md) also covers the existing single-host HTTPS package. Hosted design tasks can use an explicitly selected bring-your-own-key provider account when configured. Manual editing and local workers are available independently.

See [client integrations](integrations/README.md) to install browser tab capture or connect an MCP client over HTTP or stdio.

See [AGENTS.md](AGENTS.md), [roadmap](docs/ROADMAP.md), [status](docs/STATUS.md), [architecture](ARCHITECTURE.md), [deployment](DEPLOYMENT.md) and [license audit](LICENSE_AUDIT.md). First-party project files are available under the Apache License, Version 2.0. See the [license](LICENSE) and [notice](NOTICE).
