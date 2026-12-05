# Hosted MVP launch tracker

The release gate is [M7 #8](https://github.com/Akgithub2028/DesignDesk/issues/8). PostgreSQL replaces SQLite as the application database. The MVP serves consumer accounts on a free plan with private editing, saving, sharing, and PNG and PDF export. Render runs the backend, Neon stores durable data, and Vercel serves the frontend. Build the public marketing page on Vercel after the app passes hosted acceptance.

## PostgreSQL cutover tasks

Work through these tasks in dependency order. Keep each original feature and acceptance reference in the main implementation tracker.

| ID | Status | Task and acceptance |
| --- | --- | --- |
| MVP-01 | Merged | Establish native connectivity, transactional migrations and a PostgreSQL CI service. Refs OPS-01 #10. [PR #161](https://github.com/Akgithub2028/DesignDesk/pull/161) contains the base implementation. |
| MVP-02 | Local HTTP verified | Native storage, operator issuance and the HTTP handler pass local fixture checks for invitation redemption, signup closed by default, origin checks, session cookies and logout. Hosted server composition and the full browser journey over public HTTPS remain pending. Refs ACC-01 #11 and ACC-02 #13. |
| MVP-03 | Merged | PostgreSQL HTTP routes cover private canvas and workspace lifecycle, scoped membership and policy, revision-checked pages and frames, layer edits, guides and snapping, undo/redo, saved frame revision reads and restore, and durable assets. Upload tickets are one-use and bytes are limited to two fonts, 24 assets and 16 MiB per canvas, with 128 MiB of media per instance. The HTTP fixture proves revision conflicts, restart persistence, role isolation, rollback, and independent copies. Refs WSP-01, WSP-02, CAN-01 through CAN-09 and IO-01. |
| MVP-04 | Local HTTP verified, review pending | PostgreSQL HTTP covers durable save receipts, role-scoped sharing and comments, state, SSE, presence and reconnect, plus revision-bound approvals and handoff, frame stream ownership and replay, activity and digest policy, revocable gallery publication, and protected diagnostics. The reverse-proxy fixture uses loopback. Refs COL-01 through COL-06, CAN-09, WSP-02 and OPS-03. |
| MVP-05 | Pending | Deliver revision-bound PNG and PDF export on the free resources. Replace the shared local spool for the hosted setup. Verify dimensions and content from authorized saved revisions and confirm that renderer failure leaves editing and persistence available. Refs IO-07 and OPS-02. |
| MVP-06 | Pending | Switch server startup, local development and test entry points to PostgreSQL. Remove the SQLite runtime, legacy deployment configuration, and SQLite runtime tests after equivalent PostgreSQL coverage exists. Review whether an offline import is needed and reconcile counts and IDs before importing. Confirm a clean deploy and restart can use the same Neon data. |
| MVP-07 | Pending | Configure the Render backend, deploy the Vercel app frontend, and verify public HTTPS, auth cookies, origin checks, streaming and reconnect. From a fresh browser, enroll, edit and save, restart Render, then reopen the design and its uploads. Share and revoke access, check isolation, and open both export formats. Record the URLs, commit and results before widening signup. Build the landing page after app acceptance. |

MVP-03 merged in [PR #161](https://github.com/Akgithub2028/DesignDesk/pull/161). The MVP-04 review branch is `feat/8-mvp-04-collaboration`. The PostgreSQL app exposes the locally verified routes in the integration fixture. Instance administration and deferred feature routes and workers remain gated. Comment digest delivery is opt-in, requires a verified address and current durable access, and runs only when a sender is configured. The fixture uses a controlled sender. Live relay delivery and verification enrollment still require hosted configuration and acceptance.

**Next** Start MVP-05 with authenticated PNG and PDF export from saved PostgreSQL revisions, using independent renderer health so edits can continue during export failures. Production startup remains gated until MVP-06. Verify public Vercel-to-Render proxy streaming, reconnect and revocation under MVP-07.

## Verify before handing off

Run `npm run lint`, `npm run typecheck` and `npm test`. Start a fresh PostgreSQL 18 instance bound to loopback with an empty database named `designdesk_test`. Set `DESIGNDESK_TEST_POSTGRES_URL` to its connection URL and run `npm run test:postgres`. The `hosted-postgres` CI job provides the same disposable service. Use `npm run test:browser` after changes to account, canvas or export journeys.

Check [Render Free limits](https://render.com/docs/free) and [Vercel plan eligibility](https://vercel.com/docs/plans/hobby) before enabling public deployment. Verify readiness on the actual backend, including a cold start, and ensure the Vercel frontend can reach it with authenticated requests.

## Frontend routing

Use the Vercel app hostname as the browser's canonical origin. Route browser API and event requests on that origin to Render so host-only session cookies, form origin checks and SSE can work across the split deployment. Test whether the chosen Vercel routing preserves cookies and reconnects through a Render cold start. Keep the Neon URL and all backend credentials in Render.

## Service settings

| Service | Purpose | Setup owned by the operator |
| --- | --- | --- |
| Neon Free, Singapore | Durable PostgreSQL | Rotate the database role password and store the full authenticated connection string with TLS options only in Render's protected `DATABASE_URL` setting. |
| Render Free, Singapore | One Node backend and public backend HTTPS | Connect this GitHub repository, select the reviewed commit, and wait for the web adapter before deploying. See [deployment settings](../DEPLOYMENT.md#hosted-mvp-in-preparation). |
| Vercel | App frontend and later landing page | Connect GitHub once the frontend build and plan eligibility are verified. Supply the backend origin to the frontend configuration when routing is implemented. |

The MVP excludes paid workspace billing, subscription workers and a separate backup service. [Billing #71](https://github.com/Akgithub2028/DesignDesk/issues/71) stays open, with Razorpay as a future alternative. [Subscription worker #72](https://github.com/Akgithub2028/DesignDesk/issues/72) stays open. The hosted release will depend on Neon's available restore history. The hosted stages have no production evidence yet.
