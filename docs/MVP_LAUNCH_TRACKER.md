# Hosted MVP launch tracker

The release gate is [M7 #8](https://github.com/Akgithub2028/DesignDesk/issues/8). PostgreSQL replaces SQLite as the application database. The MVP serves consumer accounts on a free plan with private editing, saving, sharing, and PNG and PDF export. Render runs the backend, Neon stores durable data, and Vercel serves the frontend. Build the public marketing page on Vercel after the app passes hosted acceptance.

| Stage | Status | Change and acceptance |
| --- | --- | --- |
| 1. PostgreSQL foundation | Ready for review | Add a TLS-verified PostgreSQL connection probe and checksummed native migrations for accounts, sessions, workspaces, canvases, pages and frames. A disposable PostgreSQL 18 database verifies failed migration rollback, concurrent startup, relationship constraints and persistence after reconnect. |
| 2. Durable application paths | Pending | Port the actual HTTP account and session flows, workspace authorization, design writes and assets to the PostgreSQL adapter. Test concurrent edits, restart and tenant isolation. Confirm whether an existing SQLite dataset needs importing before moving any real data. Add bounded storage limits against the Neon allowance. |
| 3. Pilot enrollment | Storage verified locally | PostgreSQL stores expiring invitation digests and atomically redeems them with account and session creation. Port the HTTP forms, check cookie and origin handling and keep signup closed by default. Document the absence of email verification and password recovery in this mode. |
| 4. Vercel and Render | Pending | Use the Render free Node service in Singapore with Neon in Singapore. Deploy the app frontend to Vercel. Verify HTTPS, cookie scope, CSRF checks, route handling, streaming and reconnect on the actual hosts. Confirm the Vercel plan permits this public consumer product and the Render workspace has sufficient free instance hours. |
| 5. PNG and PDF | Required for launch | Preserve authorization and revision binding. The existing isolated export worker depends on a shared local spool. Validate a supported path within the free host's isolation, memory and time limits. Open downloaded PNG and PDF files and compare the content and dimensions with the saved design. |
| 6. Hosted acceptance | Pending | From a fresh browser, enroll, sign in, open a design, save, restart the backend, sign in again and reopen the saved design. Verify the same for uploaded assets, share/revoke access, and export both file formats. Test denial across accounts. Record actual URLs, commit and results before widening enrollment. |
| 7. Marketing page | After app acceptance | Build the landing page in Vercel with entry points for the shipped app. |

## PostgreSQL cutover tasks

Work through these tasks in dependency order. Keep each original feature and acceptance reference in the main implementation tracker.

| ID | Status | Task and acceptance |
| --- | --- | --- |
| MVP-01 | In review | Establish native connectivity, transactional migrations and a PostgreSQL CI service. Refs OPS-01 #10. [PR #161](https://github.com/Akgithub2028/DesignDesk/pull/161) contains the base implementation. |
| MVP-02 | In progress | Native invitation, account and session storage plus operator issuance are implemented. The PostgreSQL fixture passes email binding, concurrent redemption, rollback, reconnect, rotation and expiry. Next, wire the HTTP forms and cookie lifecycle to this service and verify them over HTTPS. Refs ACC-01 #11 and ACC-02 #13. |
| MVP-03 | Pending | Port workspace membership, canvas authorization and private starter creation. Port pages, frames, revision history, layer and asset writes, and durable media quotas. Check that each scoped read and write rejects a foreign canvas or workspace. Refs WSP-02, CAN-01 through CAN-09 and IO-01. |
| MVP-04 | Pending | Port durable edit receipts, comments, shares, and the collaborative state read path. Verify reconnect and revocation through the deployed proxy. Port administrative and operational state for enabled routes. Gate deferred feature entry points and background dispatch until their storage is ported. Refs COL-01 through COL-05 and OPS-03. |
| MVP-05 | Pending | Deliver revision-bound PNG and PDF export on the free resources. Verify both formats from authorized saved designs and confirm that a renderer failure leaves editing and persistence available. Refs IO-07 and OPS-02. |
| MVP-06 | Pending | Switch server startup, local development and test entry points to PostgreSQL. Remove the SQLite runtime, legacy deployment configuration, and SQLite runtime tests after equivalent PostgreSQL coverage exists. Review whether an offline import is needed and reconcile counts and IDs before importing. Confirm a clean deploy and restart can use the same Neon data. |
| MVP-07 | Pending | Configure the Render backend, deploy the Vercel app frontend, and run the full hosted acceptance journey. Keep #8 open until screenshots or recordings and reproducible smoke results are attached to the final PR. Build the landing page after app acceptance. |

Use the next unfinished row to resume. The current branch is `feat/8-hosted-mvp-postgres`. The migration test only targets a disposable loopback database named `designdesk_test`. Review pull request checks before stacking route changes. Production PostgreSQL access comes from the authenticated Neon URL in Render.

## Verify before handing off

Run `npm run lint`, `npm run typecheck` and `npm test`. Start a fresh PostgreSQL 18 instance bound to loopback with an empty database named `designdesk_test`. Set `DESIGNDESK_TEST_POSTGRES_URL` to its connection URL and run `npm run test:postgres`. The `hosted-postgres` CI job provides the same disposable service. Use `npm run test:browser` after changes to account, canvas or export journeys.

Check [Render Free limits](https://render.com/docs/free) and [Vercel plan eligibility](https://vercel.com/docs/plans/hobby) before enabling public deployment. Verify readiness on the actual backend, including a cold start, and ensure the Vercel frontend can reach it with authenticated requests.

## Service settings

| Service | Purpose | Setup owned by the operator |
| --- | --- | --- |
| Neon Free, Singapore | Durable PostgreSQL | Rotate the database role password and store the full authenticated connection string with TLS options only in Render's protected `DATABASE_URL` setting. |
| Render Free, Singapore | One Node backend and public backend HTTPS | Connect this GitHub repository, select the reviewed commit, and wait for the web adapter before deploying. See [deployment settings](../DEPLOYMENT.md#hosted-mvp-in-preparation). |
| Vercel | App frontend and later landing page | Connect GitHub once the frontend build and plan eligibility are verified. Supply the backend origin to the frontend configuration when routing is implemented. |

The MVP excludes paid workspace billing, subscription workers and a separate backup service. [Billing #71](https://github.com/Akgithub2028/DesignDesk/issues/71) stays open, with Razorpay as a future alternative. [Subscription worker #72](https://github.com/Akgithub2028/DesignDesk/issues/72) stays open. The hosted release will depend on Neon's available restore history. The hosted stages have no production evidence yet.
