# Hosted MVP launch tracker

The release gate is [M7 #8](https://github.com/Akgithub2028/DesignDesk/issues/8). PostgreSQL replaces SQLite as the application database. The first release serves invited consumer accounts with private editing, saving, and sharing. One Render service hosts the backend and will serve the browser frontend on the same origin. Neon PostgreSQL stores durable data, including bounded media. The public homepage introduces the app and links to a browsable workspace preview. Signed-in users can manage their design library through the PostgreSQL API. PNG/PDF export and the interactive browser editor are deferred from this initial public page.

## PostgreSQL cutover tasks

Work through these tasks in dependency order. Keep each original feature and acceptance reference in the main implementation tracker.

| ID | Status | Task and acceptance |
| --- | --- | --- |
| MVP-01 | Merged | Establish native connectivity, transactional migrations and a PostgreSQL CI service. Refs OPS-01 #10. [PR #161](https://github.com/Akgithub2028/DesignDesk/pull/161) contains the base implementation. |
| MVP-02 | Local HTTP verified | The normal startup exposes native storage, operator-issued invitations and the HTTP handler. Local checks cover redemption, default-closed signup, origin checks, session cookies and logout. The browser journey over public HTTPS remains pending. Refs ACC-01 #11 and ACC-02 #13. |
| MVP-03 | Merged | PostgreSQL HTTP routes cover private canvas and workspace lifecycle, scoped membership and policy, revision-checked pages and frames, layer edits, guides and snapping, undo/redo, saved frame revision reads and restore, and durable assets. Upload tickets are one-use and bytes are limited to two fonts, 24 assets and 16 MiB per canvas, with 128 MiB of media per instance. The HTTP fixture proves revision conflicts, restart persistence, role isolation, rollback, and independent copies. Refs WSP-01, WSP-02, CAN-01 through CAN-09 and IO-01. |
| MVP-04 | Local HTTP verified, review pending | PostgreSQL HTTP covers durable save receipts, role-scoped sharing and comments, state, SSE, presence and reconnect, plus revision-bound approvals and handoff, frame stream ownership and replay, activity and digest policy, revocable gallery publication, and protected diagnostics. The reverse-proxy fixture uses loopback. Refs COL-01 through COL-06, CAN-09, WSP-02 and OPS-03. |
| MVP-05 | Deferred for first release | Deliver revision-bound PNG and PDF export and verify that renderer failures leave editing available. Refs IO-07 and OPS-02. |
| MVP-06 | Startup locally verified, hosted validation pending | Normal startup, development, and tests use PostgreSQL. Verify migrations before listening, reject inconsistent history, and reopen saved data across restarts. Keep SQLite compatibility and its regression suites until equivalent PostgreSQL coverage exists. The first hosted database starts empty. Import prior SQLite data only after an operator identifies a need and approves reconciliation. |
| MVP-07 | Backend readiness verified, homepage verified locally | The Render service reported writable PostgreSQL storage. Serve the public homepage at the same origin and build the interactive browser editor from there. Verify public HTTPS, auth cookies, origin checks, streaming, reconnect, and revocation. Enroll an invited user, save, restart Render, and reopen the design. Record the service URL, commit and results before widening signup. |

MVP-03 merged in [PR #161](https://github.com/Akgithub2028/DesignDesk/pull/161). The MVP-04 review branch is `feat/8-mvp-04-collaboration`. The normal PostgreSQL startup exposes the routes verified in the integration fixture. Instance administration and deferred feature routes and workers remain gated. Comment digest delivery is opt-in, requires a verified address and current durable access, and runs only when a sender is configured. The fixture uses a controlled sender. Live relay delivery and verification enrollment still require hosted configuration and acceptance.

**Next** Verify the browser workspace on Render, then develop the spatial canvas editor and test the full invited-user journey over public HTTPS. Signup stays closed during public preview. Reuse the [existing Render service and deployment branch](../DEPLOYMENT.md#update-the-existing-service).

## Verify before handing off

Run `npm run lint` and `npm run typecheck`. Start a fresh PostgreSQL 18 instance bound to loopback with an empty database named `designdesk_test`. Set `DESIGNDESK_TEST_POSTGRES_URL` and run `npm test`. The `hosted-postgres` CI job provides the same disposable service. Run `npm run test:legacy` and `npm run test:browser` for the legacy regression suites.

Check [Render Free limits](https://render.com/docs/free) and verify health, TLS, migrations and restart against the actual Neon database before enabling the hosted pilot.

## Frontend routing

Use the Render service's public HTTPS hostname, or its approved custom domain, as the canonical `APP_ORIGIN`. Serve the browser UI, HTTP API and SSE from this origin. Keep the Neon URL and other backend credentials in Render.

## Service settings

| Service | Purpose | Setup owned by the operator |
| --- | --- | --- |
| Neon Free, Singapore | Durable PostgreSQL | Rotate the database role password and store the full authenticated connection string with TLS options only in Render's protected `DATABASE_URL` setting. |
| Render Free, Singapore | One Node service for backend and eventual browser app | Connect this GitHub repository and deploy the reviewed startup commit after configuring Neon. See [deployment settings](../DEPLOYMENT.md#hosted-mvp-in-preparation). |

The MVP excludes paid workspace billing, subscription workers and a separate backup service. [Billing #71](https://github.com/Akgithub2028/DesignDesk/issues/71) stays open, with Razorpay as a future alternative. [Subscription worker #72](https://github.com/Akgithub2028/DesignDesk/issues/72) stays open. The hosted release will depend on Neon's available restore history. The hosted stages have no production evidence yet.
