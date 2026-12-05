# Hosted MVP launch tracker

The release gate is [M7 #8](https://github.com/Akgithub2028/DesignDesk/issues/8). The MVP serves consumer accounts on a free plan with private editing, saving, sharing, and PNG and PDF export. Render runs the backend, Neon stores durable data, and Vercel serves the frontend. Build the public marketing page on Vercel after the app passes hosted acceptance.

| Stage | Status | Change and acceptance |
| --- | --- | --- |
| 1. PostgreSQL foundation | Ready for review | Add a TLS-verified PostgreSQL connection probe and checksummed native migrations for accounts, sessions, workspaces, canvases, pages and frames. A disposable PostgreSQL 18 database verifies failed migration rollback, concurrent startup, relationship constraints and persistence after reconnect. |
| 2. Durable application paths | Pending | Port the actual HTTP account and session flows, workspace authorization, design writes and assets to the PostgreSQL adapter. Test concurrent edits, restart and tenant isolation. Confirm whether an existing SQLite dataset needs importing before moving any real data. Add bounded storage limits against the Neon allowance. |
| 3. Pilot enrollment | Pending | Add an explicit invite-only email/password mode without outgoing mail. Keep signup closed by default. Verify one-use admission and document the absence of email verification and password recovery in this mode. |
| 4. Vercel and Render | Pending | Use the Render free Node service in Singapore with Neon in Singapore. Deploy the app frontend to Vercel. Verify HTTPS, cookie scope, CSRF checks, route handling, streaming and reconnect on the actual hosts. Confirm the Vercel plan permits this public consumer product and the Render workspace has sufficient free instance hours. |
| 5. PNG and PDF | Required for launch | Preserve authorization and revision binding. The existing isolated export worker depends on a shared local spool. Validate a supported path within the free host's isolation, memory and time limits. Open downloaded PNG and PDF files and compare the content and dimensions with the saved design. |
| 6. Hosted acceptance | Pending | From a fresh browser, enroll, sign in, open a design, save, restart the backend, sign in again and reopen the saved design. Verify the same for uploaded assets, share/revoke access, and export both file formats. Test denial across accounts. Record actual URLs, commit and results before widening enrollment. |
| 7. Marketing page | After app acceptance | Build the landing page in Vercel with entry points for the shipped app. |

## Service settings

| Service | Purpose | Setup owned by the operator |
| --- | --- | --- |
| Neon Free, Singapore | Durable PostgreSQL | Rotate the database role password and store the full authenticated connection string with TLS options only in Render's protected `DATABASE_URL` setting. |
| Render Free, Singapore | One Node backend and public backend HTTPS | Connect this GitHub repository, select the reviewed commit, and wait for the web adapter before deploying. See [deployment settings](../DEPLOYMENT.md#hosted-mvp-in-preparation). |
| Vercel | App frontend and later landing page | Connect GitHub once the frontend build and plan eligibility are verified. Supply the backend origin to the frontend configuration when routing is implemented. |

The MVP excludes paid workspace billing, subscription workers and a separate backup service. [Billing #71](https://github.com/Akgithub2028/DesignDesk/issues/71) stays open, with Razorpay as a future alternative. [Subscription worker #72](https://github.com/Akgithub2028/DesignDesk/issues/72) stays open. The hosted release will depend on Neon's available restore history. The hosted stages have no production evidence yet.
