# DesignDesk

A collaborative workspace for designing and reviewing editable screens, under independent development. The browser workspace includes private canvases, workspaces, an editable page and frame canvas, revision history, comments, and revocable sharing. The [implementation tracker](IMPLEMENTATION_TRACKER.md) records feature coverage.

## Run locally

Use the Node version in `.nvmrc` and a dedicated local PostgreSQL database. Copy `.env.example` to `.env` and set `DATABASE_URL` to that database before starting.

```sh
npm ci
npm run build
npm start
```

The server applies migrations before listening. Check `/health/ready` on port 3000. Open `/` for the product landing page, `/preview` for a sample canvas, or sign in to use `/app`. Local defaults bind to loopback. Registration is closed until you set `INVITE_SIGNUP_ENABLED=true`. Then `npm run postgres -- invite recipient@example.test` issues a one-time code. Use `npm run dev` to restart on changes to the built server.

```sh
npm run lint
npm run typecheck
# Set DESIGNDESK_TEST_POSTGRES_URL to a fresh loopback database named designdesk_test.
npm test
```

The legacy SQLite app and tests remain available for routes awaiting PostgreSQL coverage. Use `npm run start:legacy` with `.env.legacy.example` copied to `.env.legacy`. Run `npm run test:legacy` and `CHROMIUM_PATH=/path/to/chromium npm run test:browser` for its regressions.

The [MVP launch tracker](docs/MVP_LAUNCH_TRACKER.md) and [deployment guide](DEPLOYMENT.md) cover Neon, Render, the same-origin browser app, and the hosted verification gates.

See [client integrations](integrations/README.md) to install browser tab capture or connect an MCP client over HTTP or stdio.

See [AGENTS.md](AGENTS.md), [roadmap](docs/ROADMAP.md), [status](docs/STATUS.md), [architecture](ARCHITECTURE.md), [deployment](DEPLOYMENT.md) and [license audit](LICENSE_AUDIT.md). First-party project files are available under the Apache License, Version 2.0. See the [license](LICENSE) and [notice](NOTICE).
