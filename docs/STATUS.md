# Development status

## 5 December 2026 · Public landing and canvas entry

- **M7 #8 / MVP-07 · APP-01, ACC-01, CAN-03, CAN-04** The public landing, sample viewer, hosted sign-in, and authenticated workspace use separate entry points. The editor supports direct dragging to resize an unrotated selected frame using the existing revision-checked save API.
- **Verification** Local Chromium checked the landing at 320, 390, 768, and 1440 pixels, then exercised the sample viewer, invite signup, frame resizing, approval, review, guest previews, and HTML export. Build, lint, type check, and the PostgreSQL integration suite cover the same-origin routes. Hosted prototype and agent workflows remain open.

## 5 December 2026 · Same-origin browser workspace

- **M7 #8 / MVP-07 · ACC-01, APP-01, CAN-01 through CAN-04, CAN-09, COL-01, COL-03, COL-05** [PR #163](https://github.com/Akgithub2028/DesignDesk/pull/163) adds the responsive dashboard, editor, and shared-canvas viewer to normal PostgreSQL startup. Frame previews and HTML downloads are rendered as sandboxed documents. Guest preview access follows link revocation.
- **Verification** Lint, type check, build, and all five PostgreSQL tests passed locally. Chromium verified the public preview, invite redemption, canvas creation and reopening, frame save and approval, comments, guest frame rendering, HTML export, and a 390-pixel editor viewport.
- **Next** Confirm the deployed revision and test the signed-in workflow over the Render service's HTTPS origin. Prototype authoring, hosted agent workflows, and raster export remain outside this browser increment.

## 5 December 2026 · Public DesignDesk homepage

- **M7 #8 / MVP-07** the same Render app now serves a public DesignDesk homepage at `/`. It shows an illustrated workspace preview and introduces canvases, pages, version history and review without a sign-in prompt. The workspace illustration is an original sample project with generated photography. The interactive browser editor and hosted account acceptance remain pending.
- **Verification** `npm run lint`, `npm run typecheck`, `npm run build`, and `npm test` passed locally, including the public HTML, stylesheet and image checks and private API authentication. Chromium verified homepage navigation, asset loading and responsive layout at 320, 390 and 1440 pixels. The existing Render service returned HTTP 200 and writable storage before the homepage update.

## 5 December 2026 · MVP-06 PostgreSQL startup locally verified

- **M7 #8 / OPS-01 #10, ACC-01 #11, COL-02 #26** normal start, development and the production image now use PostgreSQL. The process checks migrations and storage before listening. Invite-only registration defaults to closed, and shutdown drains HTTP and closes live streams and the PostgreSQL pool. SQLite starts only through its explicit compatibility command and remains available for regression coverage. The initial hosted database starts empty. Any legacy import requires operator identification and approval.
- **Verification** `npm run lint`, `npm run typecheck`, `npm test` (5 PostgreSQL tests on fresh loopback PostgreSQL 18), `npm run test:legacy` (50 tests), and `CHROMIUM_PATH=/usr/bin/chromium npm run test:browser` (19 tests) passed. The process fixture verifies saved canvas and session persistence across restart and startup refusal when migration history differs. The production image started with verified TLS and required channel binding against a disposable PostgreSQL 18 service, reported writable readiness, applied all ten migrations on first boot and zero on restart, and kept registration closed. A process with an untrusted database certificate failed before listening.
- **Next** Review the startup branch, configure the intended Neon database in Render's protected `DATABASE_URL`, and verify the single Render backend over HTTPS before building the same-origin browser frontend. Live Neon and Render are pending. MVP-05 PNG/PDF export and the landing page are deferred. GitHub Projects access was denied to the integration.

## 5 December 2026 · MVP-04 PostgreSQL collaboration ready for review

- **M7 #8 / COL-05 #30, COL-02 #26, CAN-09 #28** resume from `7991b30`. Batch review checks the exact saved revision and rolls back if any target is stale. Handoff serves the approved snapshot. Metadata moves preserve approval, content changes invalidate it, and active frame streams block review and competing writes. Stream completion can replay its acknowledgment and saved checkpoints.
- **COL-04 #29, COL-06 #38, WSP-02 #16, OPS-03 #74** add scoped activity, opt-in comment digests, gallery withdrawal, independent storage readiness and operator-only diagnostics. The fixture covers digest grouping, concurrent claim, read and opt-out suppression, revocation and controlled delivery. It verifies title-only gallery listings, independent copies, and withdrawal that stays effective after workspace policy is re-enabled. Renderer degradation leaves writes available. Deferred administration and automation routes remain gated.
- **Verification** `npm run lint`, `npm run typecheck`, `npm test` (50 tests), `CHROMIUM_PATH=/usr/bin/chromium npm run test:browser` (19 tests), and `npm run test:postgres` (four fixtures on a fresh loopback PostgreSQL 18 container using the CI image) passed. The PostgreSQL fixture retains sharing, comments, save replay, editor presence, reconnect and link revocation through a loopback reverse proxy. The Node-suite rerun used the fixture clock for the renderer heartbeat timestamp.
- **Next** Review `feat/8-mvp-04-collaboration`, then start MVP-05 revision-bound PNG and PDF export. Production startup stays gated until MVP-06. Public Vercel-to-Render proxy verification remains MVP-07. A live SMTP relay and deployed renderer remain unverified. GitHub Projects access was denied to the integration.

## 5 December 2026 · MVP-04 checkpoint

- **M7 #8 / COL-01 #12, COL-02 #26, COL-03 #27** pause on `feat/8-mvp-04-collaboration` with PostgreSQL save receipts, direct grants, role-bound share links, pinned threaded comments, canvas state, SSE and editor presence.
- **Verification** `npm run test:postgres` passed all four fixtures on a disposable PostgreSQL 18 service. The local reverse-proxy fixture verified receipt replay across backend instances, conflicting receipt rejection, guest comment denial, editor presence, recovery of current state after reconnect, and revocation that disconnects the guest while preserving an invited editor’s direct access.
- **Next** port approval and handoff (COL-05 #30), activity and digest policy (COL-04 #29), operational diagnostics (OPS-03 #74), and frame stream ownership and gallery withdrawal. Public Vercel-to-Render acceptance remains pending. MVP-03 is merged in PR #161.

## 5 December 2026 · MVP-03 editor persistence ready for review

- **M7 #8 / MVP-03** completes the PostgreSQL persistence slice for WSP-01 #15, WSP-02 #16, CAN-01 through CAN-09, and IO-01 #46. The PostgreSQL HTTP fixture verifies workspace invite matching and role revocation, concurrent page conflicts, stale frame rejection, guide snapping and undo, layer enclosure reversal, page archive and frame transfer reversal, historical frame reads and restore, and independent canvas and asset copies. It also verifies that a matching upload ticket succeeds only once and that private downloads remain scoped.
- **Review** [PR #161](https://github.com/Akgithub2028/DesignDesk/pull/161) includes the staged migrations. The hosted process remains gated until the PostgreSQL runtime cutover. Continue with MVP-04 for sharing, receipt replay, live collaboration, and revocation through that transport. Public hosted acceptance remains under MVP-07.

## 5 December 2026 · PostgreSQL editor saves

- **M7 #8 / MVP-03** adds PostgreSQL page and frame CRUD, layer edits, frame transfer, and durable frame history and restore. The PostgreSQL 18 HTTP fixture passes concurrent page revision rejection, stale frame denial, saved revision restore, reopen from a second backend, and cross-account denial. The same suite now verifies case-insensitive workspace invitations, signup matching and access revocation, and ticket-bound PNG uploads, failed validation rollback, single-use races, private download and attached asset retention. Remaining editor acceptance is in progress.

## 5 December 2026 · PostgreSQL cutover handoff

- **M7 #8 / MVP-01** is in review in [PR #161](https://github.com/Akgithub2028/DesignDesk/pull/161). The PostgreSQL fixture, 50 existing Node tests, 19 existing Chromium tests, both npm audits and the production Docker dependency-notice build passed locally.
- **MVP-02 / ACC-01 #11** implements PostgreSQL invitation, account and session storage. The integration fixture verifies email binding, single redemption under concurrency, rollback when session creation fails, durable sign-in, logout and expiry. A loopback HTTP fixture covers closed signup, invite-only signup, cross-origin denial, secure cookie headers, rotation and logout. The handler is wired into the PostgreSQL HTTP app exercised by the test. Production startup remains gated. The [cutover tracker](MVP_LAUNCH_TRACKER.md#postgresql-cutover-tasks) queues canvas data, collaboration, export, and runtime replacement. [Agent instructions](../AGENTS.md#resume-the-hosted-mvp) record how to pick up the next task.
- **MVP-03 / CAN-01 #18** verifies workspace creation, private canvas creation and a title save through the PostgreSQL HTTP app. A second backend instance reopened the canvas and its first page. The test verifies account isolation and workspace access before and after membership revocation. Next, port revision-checked page and frame edits, asset persistence and membership changes.
- **Hosted gate** the Render runtime will require Neon PostgreSQL. Vercel will serve the frontend and later the landing page. The existing app still requires SQLite until its routes have migrated. No hosted signup or production cutover has been verified.

## 5 December 2026 · Hosted MVP storage foundation

- **M7 #8 / OPS-01 #10** starts the move to Neon PostgreSQL for the hosted MVP. The new command checks connectivity with verified TLS, and the first migration owns a checksummed schema for the identity, workspace and canvas foundations. The current HTTP app refuses Render or `DATABASE_URL` startup while it still uses SQLite.
- **Verified locally** the PostgreSQL 18 fixture covered concurrent migrations, rejected a changed migration checksum and a cross-canvas frame reference, rolled back conflicting DDL, and reopened a saved frame from a new connection. The connection probe succeeded.
- **Next** port the HTTP storage paths and the no-mail pilot enrollment flow, then verify the Vercel frontend and Render backend through hosted sign-in, save/reopen, live collaboration and PNG and PDF export. The [hosted MVP tracker](MVP_LAUNCH_TRACKER.md) records the release gates. M5 #6, #71 and #72 remain open.

## 5 December 2026 · M6 release gate

- **M6 #7** reconciles the closed feature issues for OPS-03 #74, ADM-01 #73 and ADM-02 #75. The owner reviewed first-party provenance and approved Apache-2.0. The project license and notice are bundled with the app, renderer, desktop and Android artifacts. The app builds an npm notice file from the six reviewed runtime packages and rejects changed notice text.
- **Verification** lint, type checking, build, all 50 Node tests, all 19 Chromium tests, both npm audits, signed desktop upgrade, and APK signature and license asset checks passed. The fresh production package passed SQLite readiness, private-default checks and Caddy validation. The network-disabled renderer emitted a heartbeat and generated a PNG. The [test report](../TEST_REPORT.md#m6-release-gate) and [license audit](../LICENSE_AUDIT.md) record the artifact evidence.
- **Next release stage** M7 #8 retains public deployment, publication approval and review of corresponding source and notices for any redistributed upstream binaries. M5 issues #6, #71 and #72 remain open.

## 5 December 2026 · M6 operator diagnostics

- **OPS-03 #74** adds a renderer-worker heartbeat and an optional operator-token diagnostics endpoint. Public liveness and SQLite readiness keep their existing contract. The diagnostics expose queue and lease counts, renderer state, recent mail and model failures, and disabled analytics. JSON failure logs carry a server-generated correlation ID.
- **Verification** `npm run lint`, `npm run build`, `node --test dist/test/foundation.test.js`, and renderer script syntax passed. The HTTP fixture verifies access protection, healthy canvas writes during renderer degradation, renderer recovery and staleness, storage failure, and email failure redaction. The rebuilt network-disabled Docker worker published its heartbeat and produced a valid 200 × 150 PNG.
- **Next** continue ADM-01 #73 with verified bootstrap and auditable read-only support access, then ADM-02 #75 with guarded instance settings.

## 5 December 2026 · M6 instance administration

- **ADM-01 #73** adds verified-email admin bootstrap, curated account, workspace, feedback and audit lists, and audited addition of verified members. Ordinary canvas authorization remains scoped to membership.
- **Verification** `npm run lint`, `npm run build` and `node --test dist/test/admin.test.js` passed. The fixture denies the unverified claimant and unprivileged account, verifies a sandboxed single-canvas preview, blocks writes and token creation in support mode, and checks exit, expiry and audit entries.
- **Next** ADM-02 #75 will add guarded instance defaults. Test accounts and optional email or OIDC configuration remain operator-controlled.

## 5 December 2026 · M6 instance settings and free-tier checks

- **ADM-02 #75** adds administrator overrides for password signup, verified default-workspace enrollment, and automatic OIDC sign-in. Successful administrator sign-in through the configured issuer is required to enable the redirect. Direct password sign-in remains available at `/signin?manual=1`.
- **Verification** lint, type checking, build, and all 13 selected foundation, administration, workspace and OIDC tests passed. The fixtures cover role denial, signup toggles and default reset, verified enrollment, support-session denial and the SSO lockout safeguard. Chromium verified the support preview and exit, and exercised signup off and reset through the settings form.
- **Initial M6 audit** found six runtime entries with MIT, MIT-0 or BSD-2-Clause declarations. The release gate entry above records the completed license approval and package checks.

## 5 December 2026 · Free-tier launch MVP

- **MOB-03 #70** passed the [Android 13 emulator check](https://github.com/Akgithub2028/DesignDesk/actions/runs/47489536013/job/145578852087) in PR #154. Denial registered no monitor and posted no notification. Grant registered one monitor and posted an ongoing notification. Stopping the task retired both.
- **WSP-03 #71** stays open and paused for the free launch. The opt-in Stripe test pilot is on main from PR #156, with fixture coverage for authorization, signed events and seats. Live checkout was unverified. Consider Razorpay Payment Links as an India-first alternative when paid workspace access returns.
- **AI-06 #72** stays open and deferred. A later subscription worker needs a supported provider contract and approved test enrollment. The free launch uses local workers and optional approved BYOK.
- **M5 #6** retains the live provider checks listed below. MOB-01 #68 remains in the backlog. M6 free-tier work starts with OPS-03 #74, followed by ADM-01 #73 and ADM-02 #75. GitHub Projects access was denied by the integration.

## 5 December 2026 · M5 Android mobile scope

- **MOB-01 #68** is deferred to the backlog. Apple client and Live Activities work are outside M5.
- **MOB-03 #70** covers Android ongoing task notifications. API 28 emulator evidence covers queued status and removal after a task stops. The native HTTP fixture covers duplicate starts, access revocation and sign-out. PR #154 records the separate Android 13 permission check.

## 5 December 2026 · M5 signed desktop installation

- **CLI-02 #55** supports an operator-signed Linux package and a user-initiated update. The installer pins the independently provisioned Ed25519 key, verifies packages before reading their contents, and switches the launcher atomically after accepting a newer version.
- **Verification** `npm run build` and `python3 test/desktop-release.py` passed. The fixture covers installation and upgrade, an untrusted signer, a tampered package, an unexpected archive member, same-version replay and rollback. It verifies the installed CLI launches. The existing Linux Tk and native HTTP evidence covers the launcher and editor handoff.
- **Distribution** production release keys and publication remain operator tasks.

## 5 December 2026 · M5 desktop tabs and native save

- **CLI-02 #55** adds a Tk desktop launcher with browser approval, account- and instance-scoped tab persistence, tab reordering, authorized browser handoff and a native save dialog for static frame previews. The CLI verifies the selected account before opening, exporting or ending its session.
- **Verification** a Linux Tk smoke against the local server passed device approval, adding and reordering canvas tabs, restoring them, browser handoff, static HTML save and sign-out. The native HTTP and CLI fixture passed account mismatch, wrong instance, expiration, replay, revision and access changes.
- **Remaining** desktop installer signing and update verification need platform packaging and a signing identity. The launcher opens editing in the browser.

## 5 December 2026 · M5 Android canvas management

- **MOB-02 #69** adds owned and shared filters and native private canvas creation, rename and duplication. Browser-approved edit scope and live role checks apply. The Android client uses the web for workspace and sharing management.
- **Verification** the native HTTP fixture checks cross-instance and cross-origin denial, cookie-only denial, browse and read-only scope, the starting page, independent copy IDs, owned and shared results, and commenter rename denial. The Android debug APK built and its signature verified. Earlier emulator and export fixture evidence covers AC-MOB-02.
- **Distribution** Android store signing and physical-device checks remain outside the debug implementation acceptance. CLI-02 #55, MOB-01 #68, MOB-03 #70, WSP-03 #71 and AI-06 #72 remain open.

## 5 December 2026 · M5 Android background status

- **MOB-03 #70** adds explicit Android notification opt-in for queued and running tasks. A foreground service watches one task at a time without putting the task brief in the notification. Terminal state, server access loss, local stop and sign-out end monitoring.
- **Verification** the API 28 emulator kept the foreground notification visible while a task was queued and removed it after the server stopped the task. The native HTTP fixture also passed for duplicate starts, revocation and session logout.
- **MOB-02 #69** passed an API 28 emulator journey from browser approval through drawing and saving a frame, changing geometry, undoing, posting an anchored comment and reply, and seeing the canvas revocation error. GitHub verified the Android debug package, production package and web suite in PR #149.
- **Remaining** iOS Live Activities, push delivery and recent Android device acceptance remain open. The API 28 emulator cannot cover Android 13+ notification permission prompts.

## 5 December 2026 · M5 Android client

- **MOB-02 #69** adds a native Android debug client for browser-approved read-only or editing sessions, canvas search, frame drawing and revisioned editing, comments, task submission and saved PNG download. Workspace and canvas administration open on the web. Android Keystore encrypts tokens using the instance origin as authenticated data.
- **Verification** the JDK 21 and Android SDK 35 build produced an APK with a verified debug signature. The API 28 emulator installed and launched it. The Android client displayed a challenge and opened the correct local instance in its browser.
- **Remaining** continue device coverage, native canvas administration and release packaging under #69. Background delivery remains with MOB-03 #70. The six merged provider issues are closed. GitHub allowed board reads and denied status edits to this integration.

## 5 December 2026 · M5 provider implementation acceptance

These six issues meet the implementation acceptance criteria with controlled provider responses. Live provider acceptance stays on the M5 umbrella [#6](https://github.com/Akgithub2028/DesignDesk/issues/6) for authorized test accounts and egress.

| Feature | Passing test evidence | Live check pending |
| --- | --- | --- |
| AI-04 #44 | `hosted model accounts isolate encrypted credentials, route explicit usage, and fail safely on withdrawal or revocation` | OpenAI and Anthropic catalog, billing attribution and revocation with approved BYOK keys. |
| AI-08 #51 | `canvas image tools enforce consent, capabilities, replay and quotas and keep descriptions lease-scoped` | Image generation and descriptions with an entitled BYOK account. |
| AUT-02 #53 | `approval automations group revisions once across restart and stop a dependent step when approval changes` and `GitHub ticket handoffs check approval and never repeat an unconfirmed write after restart` | End-to-end automation with approved Slack, Meta and GitHub test destinations. |
| INT-02 #59 | `Linear delegation checks the signature, actor and team and creates only one private canvas` | OAuth, signed delivery and result posting in an approved Linear workspace. |
| INT-03 #60 | `Slack verifies signed routing, queues one job, and avoids retrying an uncertain thread reply` | Signed mention and reply delivery in an approved Slack workspace and channel. |
| INT-04 #61 | `Meta creative imports stay in the selected account and support scheduled handoffs` | Read-only import from an authorized test ad account and approved media hosts. |

PR #146 merged the shared native design API. CLI-02 #55 still needs the desktop shell and distribution. MOB-01–03 #68–70 still need platform clients or platform delivery and device checks. WSP-03 #71 and AI-06 #72 remain gated on approved billing and subscription pilots.

## 5 December 2026 · M5 native task submission and frame export

- **MOB-01 #68 and MOB-02 #69** can queue and list the requester's design tasks through the shared native API. Submission IDs survive a reconnect and protect against duplicate tasks. The existing task monitor accepts the resulting task ID.
- **MOB-02 #69** adds native PNG downloads from saved frame revisions using existing renderer bounds and current-access checks. The native HTTP fixture checks exact revision and PNG bytes, oversized frames, read-only behavior, task ownership, and canvas revocation during rendering. The existing PNG and PDF export fixture also passed with both clients using the shared frame PNG path.
- **Remaining platform work** iOS and Android clients still need device and emulator verification. MOB-03 #70 still needs platform notification delivery.

## 5 December 2026 · M5 model catalog refresh

- **P1 AI-04 #44** adds an account-scoped model refresh in settings and API. Supported model choices update after a successful check, and a withdrawn default is shown as unavailable. An unsuccessful check preserves the last verified catalog. An in-flight refresh cannot overwrite a changed credential.
- **Verification** the hosted-model HTTP fixture covers expired authentication before dispatch, a transient refresh failure, an empty catalog, cross-account denial, a stale refresh after reconnect and fallback to a local worker.
- **Live acceptance** the OpenAI and Anthropic endpoints returned Cloud proxy 403, and the environment has no approved test credentials. Continue with outbound provider access and owner-supplied test accounts. The Project board is unavailable to this integration.


## 5 December 2026 · M5 landing and provider follow-up

- [PR #140](https://github.com/Akgithub2028/DesignDesk/pull/140) merged into main with the **CLI-02 #55** desktop handoff and **MOB-03 #70** polling contract from [PR #142](https://github.com/Akgithub2028/DesignDesk/pull/142). The conflict resolution preserved Slack schema version 58 and appended native monitoring at version 59. Lint, type checking, all 45 local Node tests and both GitHub CI jobs passed.
- **AUT-02 #53 and INT-04 #61** merged into main in [PR #143](https://github.com/Akgithub2028/DesignDesk/pull/143). GitHub tickets link to the saved approved revision and return to that revision after sign-in.
- **Upgrade verification** both known schema-59 variants upgraded to version 60. A native monitor and terminal-state trigger remained functional after upgrade. A pre-existing Meta import receipt and Slack event receipts were preserved. Both upgrades passed SQLite integrity and foreign-key checks.


## 5 December 2026 · M5 GitHub issue handoffs

- **AUT-02 #53** adds GitHub issue creation after a recorded handoff. The automation verifies the scoped repository and current approval before writing. A lost reply is recorded durably and pauses future runs until the owner reviews the outcome.
- **Verification** lint, type checking, build and all 47 Node tests passed on the stacked branch. `GitHub ticket handoffs check approval and never repeat an unconfirmed write after restart` covers another canvas's grant, invalid step order, accepted-but-unconfirmed delivery, durable replay prevention, explicit review, a confirmed new issue and approval revocation during GitHub preflight.
- **Resume** review this branch after [Slack PR #138](https://github.com/Akgithub2028/DesignDesk/pull/138) and [Meta PR #139](https://github.com/Akgithub2028/DesignDesk/pull/139). Live acceptance needs an authorized GitHub test repository and a fine-grained token scoped to Issues write. Slack, Meta and Linear still need the live prerequisites below. [PR #140](https://github.com/Akgithub2028/DesignDesk/pull/140) carries the desktop and editor handoff, and [PR #142](https://github.com/Akgithub2028/DesignDesk/pull/142) adds native task monitoring. Both native issues still need platform work.

## 5 December 2026 · M5 Meta creative import

- **INT-04 #61** binds read-only Marketing API access to one ad account and DesignDesk canvas owner. Recent creatives import as editable frames with private media. Empty results and missing media appear in import receipts. **AUT-02 #53** can schedule the import and record its result in a handoff.
- **Verification** `Meta creative imports stay in the selected account and support scheduled handoffs` passed. Its HTTP fixture covers a foreign provider account, local cross-canvas denial, empty and missing media, retry receipts, duplicate creatives and scheduled handoffs.
- **Blocked verification** the Cloud proxy still denies `graph.facebook.com`. Live Meta acceptance needs an approved `ads_read` token, a selected test ad account with creatives, approved CDN hosts and network access. The GitHub ticket step is included in the follow-up PR.

## 5 December 2026 · M5 integration merge and Slack verification

- **INT-02 #59 and AI-08 #51** merged in PRs #135 and #136 after the verification and production-package jobs passed. The combined revision passed 44 Node tests and preserved Linear activity receipts while installing the image schema. Both issues still require live provider acceptance.
- **INT-03 #60** implements signed Slack mention intake and scoped thread replies. **AUT-02 #53** adds an owner-configured Slack posting step and explicit posting from completed handoffs. Fixture acceptance exercises out-of-scope input, duplicate events, ambiguous posting and approval revocation during provider preflight.
- **Blocked verification** Slack requires an approved test app, one matched workspace, channel and actor, a canvas-owner intake grant and outbound access to `slack.com`. The Cloud connection probe returned proxy `403`. INT-04 #61 still needs an approved Meta test installation and provider access.

## 5 December 2026 · M5 verification status

[M5 #6](https://github.com/Akgithub2028/DesignDesk/issues/6) has 20 closed feature issues and 12 open. The GitHub milestone reports 13 open entries including the umbrella issue #6. AI-05 #50, INT-01 #58, IO-05 #65 and IO-09 #67 merged in PRs #131–134 after the verification and production-package jobs passed. The repository work-card suite passed all 42 local tests. The GitHub Project board was unavailable to the integration. The issues, PRs and this file carry the handoff state.

| Open issues | Current state | Dependency or verification gate |
| --- | --- | --- |
| AI-04 #44 | BYOK account and hosted routing fixtures pass. | Approved OpenAI and Anthropic test credentials and outbound access for live consent, usage and revocation. |
| AI-08 #51 | Image catalog, generation, descriptions and lease scoping implemented in [PR #136](https://github.com/Akgithub2028/DesignDesk/pull/136). | Approved BYOK billing, model entitlements and outbound provider access for live vision and generation. |
| INT-02 #59 | Signed Linear intake, task handling and reconciled replies implemented in [PR #135](https://github.com/Akgithub2028/DesignDesk/pull/135). Fixture verification covers signed intake, duplicate delivery and safe reply retries. | Approved Linear app, test workspace, signing secret, app-actor credentials and provider access. |
| AUT-02 #53, INT-03 #60 and INT-04 #61 | Local queue, wait and handoff are merged. Slack posting, Meta imports and GitHub tickets are merged in [#138](https://github.com/Akgithub2028/DesignDesk/pull/138) and [#143](https://github.com/Akgithub2028/DesignDesk/pull/143). | Verify with approved Slack, Meta and GitHub accounts and egress. |
| CLI-02 #55 | Browser approval, authorized deep links and one-time static previews merged in #140. | Desktop tab shell, native save, updater and signed distribution. |
| MOB-01–03 #68–70 | Native task polling supports per-session task monitoring. Native editors and platform delivery remain open. | iOS requires Xcode and an Apple test target. The current Linux instance has Java 21 but no Android SDK tools or emulator. |
| WSP-03 #71 and AI-06 #72 | Billing and isolated subscription pilots remain open. | Owner authorization for the paid pilot, provider test accounts and verified enrollment and billing terms. |

Read-only connection probes from Cloud returned proxy `403` for OpenAI, Anthropic, Linear, Slack, Meta and Stripe on 5 December. Live acceptance evidence remains pending for the affected provider work.

## 5 December 2026 · M5 native design API

- **P2 MOB-01 #68 and MOB-02 #69** add explicit browser approval for native design reads and edits, including revision-checked frame saves, undo and anchored comments. The device can downgrade its own session to read-only. Previously issued device tokens remain browse-scoped.
- **Verification** lint, type checking, build and the native HTTP fixture passed. The fixture exercises edit consent, replayed frame saves, stale revisions, Unicode comments, canvas role enforcement, device read-only mode and access loss. The SQLite upgrade from 60 to 61 preserved the previous access of active sessions and pending challenges.
- **Remaining P2 work** CLI-02 #55 still needs the native desktop host and signed updates. MOB-01–03 #68–70 need platform app and notification implementation and device verification. The merged provider work under #53, #59, #60 and #61 needs approved test accounts and provider egress. WSP-03 #71 requires an approved Stripe test pilot.
- **P3 AI-06 #72** remains gated on confirmed provider terms and approved pilot enrollment. No pilot verification is recorded.

## 5 December 2026 · Native task monitor

- **MOB-03 #70** adds opt-in native polling for an account's tasks. The server registers one monitor per task and native session, records terminal status even if the task is quickly retried, and retires the registration after delivery or sign-out.
- **Verification** the native HTTP fixture exercises concurrent starts, a task owned by another requester, terminal status after an immediate retry, manual retirement, revoked canvas access and logout.
- **Resume** connect the server contract to iOS Live Activities and Android foreground notifications and test them on their platforms. APNs configuration and opt-in delivery remain open.

## 5 December 2026 · Desktop and editor handoff

- **CLI-02 #55** adds per-instance canvas and frame link resolution and single-use grants for editor previews. The exchange checks the issuing session, current canvas permission and selected frame revision.
- **Verification** `npm run lint`, `npm run typecheck` and `npm test` passed with 44 Node tests. The native fixture invokes both CLI commands and checks other-instance denial, expiry, concurrent replay, edit conflicts, access revocation and logout.
- **Resume** exercise the handoff in a native desktop host and add tab persistence, native save and verified update packaging. Keep the issue open until the shell and platform checks pass.

## 5 December 2026 · M5 Linear delegation

- **IO-09 #67** merged in PR #134 after both GitHub CI jobs passed. GitHub closed the issue. Lint, type checking and all 42 local Node tests passed.
- **INT-02 #59** adds connected issue lookup, selected-team delegation, private canvas creation and queued or terminal replies. The HTTP fixture verifies that concurrent signed deliveries create one canvas and one task. It also verifies that Linear can confirm an already-created result activity after its response is lost, with one mutation for each activity.
- **Blocked verification** live Linear consent, signed event delivery and activity posting require an approved OAuth app, a test workspace, a signing secret, app-actor credentials and Cloud access to `api.linear.app`. The fixture uses controlled provider responses. Cross-provider workflows remain under AUT-02 #53.

## 5 December 2026 · M5 canvas image tools

- **P2 AI-08 #51** cancels an in-flight provider image request when canvas edit access or the selected credential changes. The targeted HTTP fixture revokes a key during generation and verifies provider transport cancellation, a replayable failed receipt and no new media. Lint, type checking and compilation passed.

- **AI-08 #51** adds a bundled icon catalog, explicitly authorized BYOK generation and PNG descriptions. The canvas limits requests and records recoverable outcomes. Scoped task leases expose descriptions only for attached images.
- **Verification** the HTTP and MCP fixture exercised icon import, disabled mode, provider consent, text and image capabilities, submission replay, the rolling quota and lease denial. A SQLite upgrade from the Linear revision preserved a delegation and its sent activity and then installed the image schema. Live generation and vision requests require approved provider credentials and outbound access.

## 5 December 2026 · M5 repository work cards

- **IO-05 #65** merged in PR #133 after both GitHub CI jobs passed. GitHub closed the issue.
- **IO-09 #67** adds exact-revision source access through the task's active worker lease and links completed sketch cards to their canvas frames. The HTTP and MCP fixture covers copied leases, alternate paths, moved branches, missing revisions and revoked access. A live check requires an authorized fine-grained GitHub token.
- **M5 #6** remains open. Provider work continues with AI-04 #44, AI-08 #51, AUT-02 #53 and INT-02–04 #59–61. Native issues CLI-02 #55 and MOB-01–03 #68–70 remain open. WSP-03 #71 and AI-06 #72 require billing or subscription pilot authorization.

## 5 December 2026 · M5 repository screen selection

- **INT-01 #58** merged in PR #132 after both GitHub CI jobs passed. Live OAuth consent still requires approved test clients and provider network access.
- **IO-05 #65** adds encrypted canvas-scoped repository grants, default-branch browsing, pinned screen selections, inspectable sketch tasks and source color proposals that require review. Task briefs retain the selection and leave private file contents out.
- **Verification** targeted Node HTTP tests verify denied repository and canvas access, symlink denial, branch changes, idempotent queueing and a repository disappearing from the grant. Tests used controlled GitHub responses.
- **Resume** provide task-scoped exact-revision source access and result links under IO-09 #67.

## 5 December 2026 · M5 provider connection lifecycle

- **AI-05 #50** merged in PR #131 after verification and production-package CI passed. GitHub closed the issue.
- **INT-01 #58** adds account-scoped GitHub and Linear OAuth consent, single-use session-bound callbacks, protected token storage, provider profile checks and disconnect. The HTTP fixture verifies a different account and browser session cannot use the callback, a cross-provider replay is rejected, and disconnect cancels in-flight consent and removes profile access.
- **Verification** lint, type check and all 41 Node tests passed with controlled provider responses. Live consent requires authorized OAuth clients and outbound access. Provider-specific delegation and repository import have separate issues.

## 4 December 2026 · M5 local desktop runner

- **AI-05 #50** adds a runnable desktop worker command and canvas-scoped online status. The runner verifies the current lease while a local process produces checkpoints and completes the task. Native desktop shell and signed distribution remain with CLI-02 #55.
- **Verification** lint, type check and all 40 Node tests passed. A local child process produced a checkpoint and a saved frame without receiving the runner's key or lease. The HTTP fixture verifies that an offline worker leaves tasks queued, heartbeat expiry clears availability and an expired lease cannot deliver a late result.
- **M5 #6** remains open. Provider work still includes AI-04 #44, AI-08 #51, AUT-02 #53 and INT-01–04 #58–61. Repository import and context remain under IO-05 #65 and IO-09 #67. Native clients remain with CLI-02 #55 and MOB-01–03 #68–70. WSP-03 #71 and AI-06 #72 require billing or subscription pilot authorization. Current Cloud policy denied read-only OpenAI, Anthropic, Linear, Slack, Meta and Stripe endpoint checks. The instance has no configured test accounts for those operations or native signing toolchain.
- **Resume** AUT-01 #52 merged in PR #130 after both GitHub CI jobs passed. Local automation execution is available. Validate the provider-specific handoff requirements under #53 when authorized integration accounts are available.

## 4 December 2026 · M5 approval and schedule automations

- **AUT-01 #52** adds owner-managed presets, manual and approval triggers, and daily, weekday or weekly scheduling in an IANA timezone. A persistent receipt groups approved revisions and prevents replay across restarts. Run history shows active and terminal state.
- **AUT-02 #53** has local design queue, wait and handoff steps. The engine checks approval and permissions before each step, stops stale work, and links completed drafts. Provider pulls, posting and ambiguous external outcome handling remain open.
- **Verification** lint, type check and all 39 Node tests passed. The HTTP and MCP fixture verifies grouping, restart deduplication, stale approval cancellation, waiting and generated-frame handoff. Civil-day tests cover skipped and repeated DST hours. Chromium configured an enabled approval workflow and opened its recorded revision.
- **Resume** IO-06 #66 merged in PR #129 after both GitHub CI jobs passed. Continue desktop runner availability under AI-05 #50. Provider workflow steps remain with AUT-02 and the corresponding provider issues.

## 4 December 2026 · M5 Storybook capture and resynchronization

- **IO-06 #66** adds a local catalog capture package with selected Storybook variants. DesignDesk previews the package, tracks imported components by source and story ID, and reports creation, update, replay and local conflicts. Supported tokens and WOFF2 fonts use the existing canvas resource limits.
- **Verification** lint, type check and all 37 Node tests passed. The HTTP fixture verifies a changed element tree updates the tracked component, replay preserves its revision, an edited source yields a conflict, and existing names and tokens survive collisions. A real Storybook 11 fixture and Chromium verified capture, browser upload, update and no-op replay.
- **Resume** INT-05 #62 merged in PR #128 after both GitHub CI checks passed. IO-05 #65 and IO-09 #67 still need authorized repository connection and task context. AUT-01 #52 and AUT-02 #53 remain open.

## 4 December 2026 · M5 outbound signed subscriptions

- **INT-05 #62** adds owner and scoped-agent subscriptions, encrypted signing secrets, transactional events and bounded delivery retries. Each attempt rechecks permission and the destination allowlist. Task events are scoped to the requester.
- **Verification** lint, type check and all 36 Node tests passed. The HTTP fixture verifies denial to a link-only visitor, a rejected private address, an encrypted one-time secret, stable retry IDs after a 503, new HMAC verification after rotation, and suppression after target access changes. The controlled receiver verifies the signed body and headers. A live operator endpoint was outside the fixture.
- **Resume** CLI-01 #54 merged in PR #127 after both GitHub CI jobs passed. AUT-01 #52 and AUT-02 #53 remain open for workflow triggers and execution. INT-01 #58 and provider-specific delegation still need configured integrations and live verification.

## 4 December 2026 · M5 shell client device sign-in and delivery

- **CLI-01 #54** adds device login/logout, canvas and frame project links, metadata inspection, revision waits, generic scoped MCP calls, and PNG/source export. The project link excludes credentials and tracks the last successful source synchronization.
- **Verification** lint, type check and all 35 Node tests passed. The shell fixture approves a device code through native sign-in, links an accessible canvas, revokes the session, exercises implicit revision-aware push, and distinguishes conflict, timeout and authorization errors. The isolated renderer produced a 360 × 240 PNG through the shell command, which refused to overwrite an existing file.
- **Resume** CLI-03 #56 merged in PR #126 after both GitHub checks passed, including unpacked-extension loading and the ineligible-tab UI on the GitHub runner. Native desktop packaging remains with CLI-02 #55 and AI-05 #50. INT-05 #62 remains open for signed event delivery.

## 4 December 2026 · M5 browser capture and MCP client package

- **CLI-03 #56** adds an unpacked Chromium extension that previews an explicitly chosen tab and sends its visible static content to a page-scoped capture connection. An MCP stdio bridge connects client tools to the same canvas-scoped HTTP endpoint as native HTTP clients.
- **Verification** lint, type check and all 35 Node tests passed. The extension fixtures prove denied destination permission, expired tab access and a changed active tab suppress transmission. The MCP fixture verifies bridge negotiation and an actual write refusal for a view key. The managed Cloud Chromium denied unpacked extension loading, so the browser loading check runs in GitHub CI.
- **Resume** IO-04 #64 merged in PR #125 after both GitHub CI jobs passed. CLI-01 #54 remains open for device authorization and the remaining shell commands. Live provider onboarding and signed native releases still have separate prerequisites.

## 4 December 2026 · M5 live app screen sync

- **IO-04 #64** adds owner-issued capture keys bound to a page, scoped route synchronization, and prototype navigation built from explicit route pairs. An unchanged capture keeps the same frame revision. Later submissions skip frames changed by an editor and preserve prototype hotspots an editor changed or removed.
- **Verification** lint, type check and all 32 Node tests passed. HTTP verifies private key management, revoked-key rejection, route replay, stable frame refresh, sanitization and atomic rollback. Chromium issued a key through the owner form, synchronized two screens and followed the generated navigation in the prototype player.
- **Resume** OPS-02 #49 merged in PR #124 after both GitHub CI jobs passed. CLI-03 #56 remains open for active browser-tab capture tooling. CLI-01 #54 still needs the remaining shell commands and device authorization workflow.

## 4 December 2026 · M5 renderer cache and local media storage

- **OPS-02 #49** delivers the local-storage option for rendering and media. A short, bounded live image cache uses the saved revision, dimensions and rendered dependencies. The app checks the image grant before lookup and again after renderer output arrives. Canvas asset IDs remain scoped and point to private immutable objects in SQLite. Copies share bytes and backups include both objects and references.
- **Verification** lint, type check and all 31 Node tests passed. The HTTP fixture covers queue saturation, available metadata after render failure, cache expiry, revision refresh and revoked links. The offline Docker worker produced different PNG bytes after a saved edit and a revoked grant blocked delivery. Backup and restore tests check scoped IDs and final-reference cleanup. A pre-change database migrated and retained exact PNG and WOFF2 bytes, IDs and MIME types.
- **Resume** IO-03 #63 merged in PR #123 after both GitHub CI jobs passed. CLI-03 #56 still tracks browser-tab capture. Live model verification under AI-04 #44 requires authorized accounts and provider egress.

## 4 December 2026 · M5 website capture

- **IO-03 #63** discovers pages from approved public HTTPS sites. Editors can preview a viewport and import selected pages atomically. Supported static source remains editable. The offline renderer produces private PNG assets for larger snapshots. Scoped MCP edit connections can inspect a page without placing it.
- **Verification** the HTTP fixture covers private-address rejection, link selection, a failed second page with no partial import, sanitization, and browser and MCP preview responses. A Chromium smoke with the network-disabled Docker worker decoded a 680 × 480 screenshot and imported only the selected fixture page. The Cloud instance lacks direct public DNS, so the smoke provided site HTML through a controlled fixture.
- **Resume** OPS-02 #49 tracks render cache and durable local object handling. CLI-03 #56 tracks active browser-tab capture and packaging. CLI-04 #57 merged in PR #122 after both GitHub CI jobs passed.

## 4 December 2026 · M5 agent-client frame previews

- **CLI-04 #57** adds `preview_frame` for normal canvas-scoped connections. Clients can request an inline PNG and open the intended frame through an authenticated editor link. Text-only clients receive usable metadata and the same destination.
- **Verification** `npm run lint`, `npm run typecheck` and `npm test` passed. The scoped-agent and export fixtures verify the signed-in editor destination, cross-canvas denial, text fallback, inline image and resource-link output, and suppression of the image when a grant is revoked during rendering.
- **Resume** continue the renderer and website import work under OPS-02 #49 and IO-03 #63. AI-04 #44 remains open for authorized live-provider checks. GitHub Projects access is unavailable to this connection. The issue list and implementation tracker carry progress.

## 4 December 2026 · M5 task intake

- **AI-01 #41** adds entry from the dashboard, selected editor content and comment threads. Intake-only integration keys submit local jobs for their own canvas. A seven-day receipt makes an identical retried submission return the original task.
- **Verification** the HTTP fixture confirms anchored comment context, cross-canvas denial, concurrent submission deduplication, rejection of changed retries, separate worker and intake capabilities, and delivery of one integration draft on the intended page. Chromium opened the dashboard and frame entry points and queued a brief from its comment thread.
- **Resume** provider-specific integrations remain in INT-01 through INT-04. AI-04 #44 still needs authorized live provider verification.

## 4 December 2026 · M5 BYOK model routing

- **AI-04 #44** adds protected provider accounts for OpenAI and Anthropic, independent account defaults, explicit hosted task dispatch, provider-reported usage and local retry. Tasks pin a model and credential revision and never fall back to another billing account.
- **Verification** 30 Node tests passed. The provider fixture checks encrypted key custody, separate accounts, withdrawal, cancellation after revocation and local retry. Chromium configured a fixture account, ran a hosted task and showed the reported usage.
- **Blocker** the Cloud proxy denied both official model catalog endpoints and no live test credentials are configured. Keep #44 open until the allowed provider paths and authorized accounts are verified. The local worker remains available for independent M5 work.

## 4 December 2026 · M5 scoped specialist pipelines and skills

- **AI-02 #42** adds personal and canvas skills, selected frame revisions and tokens, ordered specialist handoffs and opt-in suggestions for human review. Task-only leases still cannot read or edit unrelated canvases.
- **Verification** the HTTP task fixture covers private skills, omission after skill edits, pinned frame revisions, out-of-order and repeated stage updates, pending-only guidance proposals and viewer denial. A Chromium smoke created a skill, queued a two-stage run and observed the active specialist.
- **Resume** connect protected provider accounts under AI-04 #44. Live provider verification needs approved egress and an authorized test credential.

## 4 December 2026 · M5 live task progress and feedback

- **AI-03 #43** adds lease-bound draft previews with visible stages. A checkpoint survives expiry or stop and the requester can save it as a frame on the original page. An explicit toggle shares live draft previews with signed-in canvas collaborators while keeping the task brief and feedback private.
- **Verification** the HTTP task fixture exercises repeated and out-of-order progress, sharing and revocation, interruption with recovery, and deduplicated feedback claimed and answered by the current worker. A Chromium smoke observed a live preview and feedback answer, waited for expiry, and recovered the draft through the browser.
- **Resume** connect protected model accounts and routing under AI-04 #44. Comment delegation and hosted dispatch remain tracked under AI-01 #41 and related integrations.

## 4 December 2026 · M5 file import

- **IO-02 #47** places supported SVG as editable frame source or as a static asset above the source limit. Editors select up to four PDF pages, which the isolated worker rasterizes in selection order. Failed or unauthorized imports leave the page and asset library intact.
- **Verification** the HTTP fixture edits imported SVG source, rejects unsupported resources and invalid selections, rolls back a batch with a damaged second page, and rechecks editor access before placement. An offline Docker smoke imported a real two-page PDF in reverse order, verified aspect ratios and alpha channels, and rejected corrupt and out-of-range input.
- **Resume** use the renderer and import boundaries for OPS-02 #49 and IO-03 #63. GitHub Projects remains inaccessible. The issue list and tracker carry current M5 progress.

## 4 December 2026 · M5 vector and URL ingestion

- **IO-01 #46** adds static SVG upload and paste, approved HTTPS image imports, and typed asset references for frame fills, downloads and task attachments. Existing single-use tickets, canvas quotas and private delivery guard the expanded formats. SVG assets are normalized to static geometry.
- **Verification** HTTP fixtures check ticket replay and size mismatches, rejected active SVG, denied and allowed URL origins, private delivery and access revocation while downloading. The real HTTPS importer fetched the repository PNG fixture through the trusted Cloud proxy and matched its bytes.
- **Resume** use the vector sanitizer for editable file import under #47. PR #116 merged and closed #46. The larger filesystem or object-storage adapter and website capture remain with #49 and #63.

## 4 December 2026 · M5 selected layers and live frame images

- **IO-07 #48** adds transparent PNG exports for frame and page layers and owner-issued live frame image links. Links expire after seven days, respect workspace policy, and can be revoked or replaced. They return only the latest visible frame image.
- **Verification** the export fixture checks the exact revision, layer isolation, ordered PDF pages, a linked font changing during an in-flight render, anonymous private-export denial and live link revocation and expiry. The isolated-worker smoke verifies actual PNG transparency, current and historical snapshots, PDF order and live link delivery.
- **Resume** #49 still tracks broader renderer capture and storage workflows.

## 4 December 2026 · M5 ordered frame PDFs

- **IO-07 #48** adds private PDF export for up to 40 selected frame revisions. Each page uses its frame's saved dimensions. The offline worker renders the exact selected order.
- **Verification** the HTTP fixture checks PDF selection order, historical source isolation, no anonymous access and spool cleanup. A Docker smoke produced an ordered two-page PDF with distinct saved dimensions and confirmed the second page contained historical source. Selected-layer exports and derivative links remain open under #48.

## 4 December 2026 · M5 private PNG rendering

- **OPS-02 #49 and IO-07 #48** add an optional, network-isolated Chromium worker and a revision-scoped PNG export. The worker receives a private, self-contained snapshot through a bounded spool. The web app checks frame access again before sending the result.
- **Verification** the HTTP fixture checks revision isolation, concurrent saturation, a render failure with editing still available, and denial if access is revoked during rendering. A Docker smoke test rendered 360 × 240 PNGs for the original and edited revisions from a network-disabled worker and verified anonymous requests were denied.
- **Resume** PDF selection, layer exports, derivative links, capture and durable object storage remain under #48 and #49.

## 4 December 2026 · M5 conditional frame CLI

- **CLI-01 #54** adds scoped frame status, pull, diff and revision-checked push. Pull creates a new local file, while push targets the stable frame ID and preserves independently edited metadata.
- **Verification** a CLI process fixture covers a local rename racing a remote rename, stale revision rejection, preservation of the local file, successful push using the current revision and distinct exits for credential failure and timeout.
- **Resume** add device login, linked project state, waits and renderer-backed export under #54, #55 and #48.

## 4 December 2026 · M5 scoped specialist context

- **AI-02 #42** adds a specialist choice and optional current canvas guidance for a page task. A task key now grants only task operations. The worker can save its leased drafts and read its selected attachments.
- **Verification** the task fixture checks the selected specialist, accepted-context filtering, omission when guidance is disabled and rejection of an ordinary frame write by a task credential.
- **Resume** add reusable skills and pipelines under #42, hosted routing under #44, and the isolated renderer under #49. #45 is closed after the scoped-tool and OAuth PRs merged.

## 4 December 2026 · M5 design task image references

- **AI-01 #41 and IO-01 #46** let editors attach existing canvas PNGs to a design brief. Only the requesting account's worker with the active task lease can fetch the bytes. Queued or running tasks protect their attached images from deletion.
- **Verification** the HTTP fixture reads original PNG bytes through the active lease and denies access by a second worker, another canvas's asset and a completed lease. Removing the PNG succeeds after the task completes.
- **Resume** vector and URL ingestion are open under #46. Continue context and provider work under #42 and #44.

## 4 December 2026 · M5 queued design tasks

- **AI-01 #41** adds page-scoped design briefs with a durable queue, local MCP worker claims, stop, retry, failure reporting and committed draft links. Only a worker with explicit task permission can claim the original requester's jobs.
- **Verification** the HTTP fixture exercises two competing claims, a stop racing the workers, stale and mismatched leases, expiry, an invalid batch that rolls back the first draft, and an actionable failure. The completed draft is saved to the requested page.
- **Resume** add other intake points, attachment context and provider dispatch under #41, #42 and #44. The current cloud Chromium cannot start with its sandbox enabled. Renderer work under #49 needs a separate isolated worker before using authored designs.

## 4 December 2026 · M5 OAuth consent and refresh for MCP

- **AI-07 #45** adds OAuth discovery for registered public clients, explicit canvas and scope consent, single-use S256 PKCE codes, capped credential lifetimes, refresh rotation and replay revocation. Operators configure exact redirect URLs. Manual agent keys remain available.
- **Verification** the HTTP fixture rejects a changed callback, another account's consent, an incorrect verifier and a reused code. It exercises expiry, successful refresh, refresh replay revocation and a still-live refresh credential presented after consent revocation.
- **Resume** continue IO-01 #46 and OPS-02 #49 / IO-07 #48. Extend MCP tools alongside the features that own each operation.

## 4 December 2026 · M5 scoped agent connections

- **AI-07 #45** adds canvas-scoped credentials that can be listed, rotated and revoked. The initial MCP tools read frames and replace markup at the current revision. Each request rechecks the issuing account's membership, and saved revisions retain the account and connection label.
- **Verification** the HTTP fixture covers cross-canvas reads, attempted writes with a view key, refused creation of an edit key by a viewer, revision conflicts, and rejection after expiration, membership removal, rotation and revocation.
- **Resume** OAuth consent and refresh are still open under #45. Continue file ingestion under #46 and renderer-backed export under #48 and #49. PR #106 merged the upload-ticket slice after both GitHub CI checks passed.

## 4 December 2026 · M5 asset upload tickets

- **M4 #5** is closed on GitHub with all eight feature issues closed and PRs #103–#105 merged. The final M4 revision passed the verification and production-package CI jobs. Full independent accessibility and release validation remain under later milestones.
- **IO-01 #46** adds expiring upload tickets for the existing canvas PNG and WOFF2 formats. The ticket and asset commit together, and private downloads check live canvas access. The HTTP fixture covers concurrent use, changed file size, corrupt PNG data, expiration, wrong actor or canvas and revoked download access.
- **Next** keep #46 open for broader ingestion and task attachments. Proceed with scoped MCP tools (AI-07 #45) and renderer-backed export (OPS-02 #49 and IO-07 #48). GitHub Projects access returned an integration permission error.

## 4 December 2026 · M4 design media and guidance

- **LIB-04 #36 and LIB-05 #40** add canvas-scoped WOFF2 and transparent PNG uploads and clipboard paste, image crops, historical media rendering and authenticated self-contained HTML export. Editors can pin examples, review proposals, inspect guideline history and export accepted memory. A removed exemplar leaves review context without an active design link.
- **Verification** 21 Node tests and 19 Chromium journeys passed locally. The browser fixture loads an original WOFF2 and a 2×2 transparent PNG across reloads, verifies scoped export and media protection, and confirms that accepted guidance survives deleted exemplars while rejected suggestions stay out of the guide. The HTTP design-system fixture covers structured artwork in linked components and library releases.
- **Resume** M4 feature evidence is in the implementation tracker. M5 can start with private asset ingestion (IO-01 #46), scoped agent tools (AI-07 #45) and user-owned provider routing (AI-04 #44). Automatic distillation (AI-02 #42), renderer-backed export (IO-07 #48), live release validation and full accessibility review remain in later milestones. GitHub Projects access remains unavailable.

## 4 December 2026 · Tokens, components and workspace releases

- **LIB-01 #34, LIB-02 #35 and LIB-03 #39** add typed canvas tokens, theme overrides, revision-tracked bindings, component definitions and instances, and immutable workspace component releases. Definitions propagate through nested references. Withdrawn releases leave placed instances usable and block new imports or updates.
- **Verification** the HTTP fixture covers alias cycles, token rename, theme isolation and fallback, nested archived parts, detached instances, cross-workspace denial and overriding an imported instance through a release update. Lint, type check and all 21 Node tests passed.
- **Next** authorized fonts and media and reviewed design memory.

## 4 December 2026 · M4 product experience

- **ACC-04 #33, APP-02 #37 and COL-06 #38** add persistent appearance and language preferences, a private editable starter canvas, idempotent local product feedback, and explicit gallery previews and copying. Title-only listings retain their previous visibility. Copy and withdrawal share the SQLite write boundary.
- **Verification** lint, type check, build, 20 HTTP and domain tests, and 18 Chromium journeys passed. The experience fixture follows system color changes, switches dashboard and canvas chrome to Brazilian Portuguese, exercises starter and feedback, and reopens a copy after withdrawal.
- **Next** design tokens and reusable components, followed by workspace libraries, fonts and media, and design memory. GitHub Projects access remains unavailable.

## 4 December 2026 · M3 core product acceptance

- **#4 / M3** covers the editor, revision sync and stream ownership, discussion threads and digests, prototype playback, stream history replay and revision-bound approval. The final COL-03 slice adds board pins with explicit spatial coordinates or design anchors. Threads remain readable after the target disappears.
- **Evidence** realtime and frame ownership landed in #96, threaded discussion in #98, prototypes and copy remapping in #99, digests in #100, and replay and batched approval in #101. The HTTP fixture checks canvas pins and verifies that guest HTML and event streams omit discussion content.
- **Next milestone** M4 #5 covers onboarding, product appearance and the design system. Agent replies to mentions and approval-triggered automation remain under AI-01 #41 and AUT-01/AUT-02 #52/#53. Live SMTP and hosting remain release gates under #8.

## 4 December 2026 · Frame replay and batched approvals

- **CAN-09 #28 and COL-05 #30** retain bounded stream checkpoints in saved frame history, provide a sandboxed step-by-step replay, and allow editors to approve or revoke up to 25 frames atomically. The handoff API rechecks that the exact requested revision is currently approved and settled. The external automation that consumes approvals remains under AUT-01 #52 and AUT-02 #53.
- **Verification** the HTTP fixture checks partial replay, out-of-range denials, rollback of a stale batch, a valid revision handoff and rejection after a content edit. Existing browser journeys cover frame review and restoration.

## 4 December 2026 · Comment activity digests

- **COL-04 #29** adds timestamped discussion activity and opt-in email digests via the configured relay. A SQLite queue groups unread replies and rechecks verified email, preference and durable access at delivery. Uncertain relay outcomes are logged without automatically sending duplicates.
- **Verification** the clock-controlled fixture groups multiple replies into one message and suppresses authors, viewers who read the canvas, opted-out accounts and revoked members. Live SMTP delivery remains a deployment check.

## 4 December 2026 · Prototype authoring and playback

- **PRT-01 #31, PRT-02 #32 and CAN-01 #18** add revision-checked page flow starts and hotspot authoring, authorized playback, overlays, Back and Escape, and live frame refresh. Canvas copies remap eligible frame and layer targets. Deleted or hidden targets appear as broken in authoring and do not fire in playback.
- **Verification** the Chromium fixture covers the configured start, view-role write denial, nested overlays, hidden delayed actions, live content changes, target deletion and independent copied links.

## 4 December 2026 · Pinned discussion threads

- **COL-03 #27** adds page, frame and element anchors, replies, collaborator mentions and resolve/reopen controls. Frame anchors follow transfers and inaccessible or removed design targets leave the conversation readable. Anonymous viewers cannot read discussions. Agent mentions require the AI-01 runner.
- **Verification** the HTTP design fixture covers replies across roles, thread moderation, cross-canvas denial, anchor transfer and access after target deletion.
- **Next** add queued activity digests under COL-04 #29 and continue prototype authoring and playback.

## 4 December 2026 · Realtime and frame streams

- **COL-02 #26 and CAN-04 #21** integrate revision snapshots, save receipts and viewport following with the production package. Frame streams use an expiring ownership lease. Partial source stays separate from the current revision until the owning editor completes it. Active streams reject competing edits, restore and approval.
- **Verification** the HTTP stream fixture covers competing ownership, wrong offsets, settled visibility and a retry of a completed save. The collaboration browser fixture waits for the owner’s updated canvas and published zoom before following.
- **Next** finish pinned threads (COL-03 #27), grouped notification delivery (COL-04 #29), history and approval (CAN-09 #28, COL-05 #30), and prototype authoring and playback (PRT-01 #31, PRT-02 #32). GitHub Projects access remains unavailable.

## 4 December 2026 · M3 paused with realtime work in review

- **Merged and verified** [PR #95](https://github.com/Akgithub2028/DesignDesk/pull/95) closed CAN-02 #19 and CAN-08 #25. [Main CI passed](https://github.com/Akgithub2028/DesignDesk/actions/runs/47244276196). M3 has seven of 16 feature issues closed. Nine feature issues and the [milestone epic](https://github.com/Akgithub2028/DesignDesk/issues/4) remain open.
- **COL-02 [#26](https://github.com/Akgithub2028/DesignDesk/issues/26)** is in progress on [`feat/26-realtime-revisions`](https://github.com/Akgithub2028/DesignDesk/tree/feat/26-realtime-revisions). The branch adds scoped revision snapshots, reconnect, a saved-request receipt for retried frame writes, transient editor presence and viewport following.
- **Snapshot verification** lint, type checking, build, all 17 Node tests and the focused Chromium collaboration journey passed. That journey saw a single commit after a dropped response, recovered a missed change after reconnect, followed the editor’s zoom and verified that a viewer could neither edit nor broadcast presence. The other Chromium journeys last passed on the merged undo slice.
- **Next when resumed** complete frame stream ownership for CAN-04 #21 and COL-02 #26, and verify fast page changes during reconnect and the full browser suite. Remaining M3 scope includes anchored threads, notification delivery, replay, approval handoff, prototype authoring and playback, and remapping prototype references on canvas copy. GitHub Projects board writes remain unavailable.

## 4 December 2026 · Free production architecture

- **#8 / OPS-01 #10, OPS-02 #49 and OPS-03 #74** select a single Linux host with persistent SQLite and Caddy HTTPS. Oracle Always Free is a candidate pending region, capacity and current terms verification. The release requires measured recovery from independent encrypted backups. A digest-pinned Docker Compose package now serves the Node backend and Caddy front end with a private persistent volume. The public host, DNS and relay are pending.
- **COL-02 #26** retains the HTTP and SSE revision design. Draft PR #96 already carries revision snapshots, receipts and presence. Keep that implementation on its existing branch and qualify the deployment transport against it before public release.
- **AI-01 #41 through AI-07 #45** adopt user-owned API credentials for free-tier hosted AI, with scoped tools and explicit bounded runs. The runner, credential storage and provider integration are planned. Paid entitlements (WSP-03 #71) and the subscription worker pilot (AI-06 #72) are deferred.
- **Verification** lint, type check, build, 18 Node tests and 15 Chromium journeys passed. The local Compose smoke verified trusted TLS with an isolated CA, secure sign-in, cross-origin rejection, authenticated SSE and clean shutdown with a stream open, volume persistence, and reopening a known canvas after restoring a backup. Public DNS, certificate issuance, off-host replacement recovery and capacity remain release checks.
- **Next** verify a free host and continue COL-02 on PR #96. GitHub Projects returned a permission error, so repository issues and tracker files carry the current evidence.

## 4 December 2026 · Revision-aware undo

- **M3 merges** typography and selection [PR #94](https://github.com/Akgithub2028/DesignDesk/pull/94), including [PR #93](https://github.com/Akgithub2028/DesignDesk/pull/93), reached `main` and passed the [main checks](https://github.com/Akgithub2028/DesignDesk/actions/runs/47243423182). CAN-06 #23 and CAN-07 #24 closed.
- **CAN-02 [#19](https://github.com/Akgithub2028/DesignDesk/issues/19) and CAN-08 [#25](https://github.com/Akgithub2028/DesignDesk/issues/25)** add reversible page metadata, page creation and deletion, standalone layers, guides and frame transfers. Reversal preserves independent collaborator changes and detects newer changes to its target. Undoing enclosure restores the original page graphics.
- **Verification** lint, type checking, build, 17 Node tests and 15 Chromium journeys passed. The HTTP fixture exercises same-target contention, independent page and guide changes, rollback of enclosing graphics, restored page and frame identities, and denial of archived content.
- **Next** implement COL-02 [#26](https://github.com/Akgithub2028/DesignDesk/issues/26) with revision synchronization, committed-save acknowledgments, reconnect, presence and frame stream ownership. GitHub Projects write access remains unavailable. M3 remains open.

## 4 December 2026 · Layer selection and clipboard

- **M3 merges** CAN-05 [PR #92](https://github.com/Akgithub2028/DesignDesk/pull/92) reached `main`, closed #22 and passed GitHub's [main verification](https://github.com/Akgithub2028/DesignDesk/actions/runs/47242100835). APP-01 #17 and CAN-03 #20 are also closed.
- **CAN-07 [#24](https://github.com/Akgithub2028/DesignDesk/issues/24)** adds layer search, range and area selection, stable reparenting, hide and lock controls, clipboard copies and element links. The lock rule also completes the shared validation for CAN-06 [#23](https://github.com/Akgithub2028/DesignDesk/issues/23), which began in [PR #93](https://github.com/Akgithub2028/DesignDesk/pull/93).
- **Verification** lint, type checking, build, 17 Node tests and 15 Chromium journeys passed. The initial browser run identified a form field that shadowed the submission URL. The corrected submission passed the focused fixture and the full suite.
- **Deployment** the GitHub Vercel integration created a preview for PR #93. Repository configuration now disables automatic Git deployments. Release and production deployment remain subject to approval.
- **Next** implement CAN-08 [#25](https://github.com/Akgithub2028/DesignDesk/issues/25) revision-aware page and guide undo, then verify COL-02 [#26](https://github.com/Akgithub2028/DesignDesk/issues/26) committed edits and reconnect. GitHub Projects write access remains unavailable. M3 remains open.

## 4 December 2026 · Typography and group layout

- **CAN-06 [#23](https://github.com/Akgithub2028/DesignDesk/issues/23)** adds layer geometry and appearance controls, range formatting across mixed text runs, alignment, lists, and HTTPS link destinations. Group layouts support rows, columns, alignment, padding, gap and wrapping. An edit to a layer removed in another session shows a revision conflict.
- **Verification** lint, type checking, build, 16 Node tests and 14 Chromium journeys passed. The first typography browser run exposed an overly strict field locator. The corrected locator passed with the entire suite.
- **Next** implement CAN-07 [#24](https://github.com/Akgithub2028/DesignDesk/issues/24) with nested selection, reparenting, locking and independent clipboard IDs. Close CAN-06 after lock validation passes. M3 remains open.

## 4 December 2026 · Structured graphics and layer grouping

- **M3 merges** [PR #90](https://github.com/Akgithub2028/DesignDesk/pull/90) and [PR #91](https://github.com/Akgithub2028/DesignDesk/pull/91) reached `main` after passing GitHub checks. CAN-03 #20 closed. CAN-04 #21 still needs stream-ownership coverage under COL-02 #26.
- **CAN-05 [#22](https://github.com/Akgithub2028/DesignDesk/issues/22)** adds persistent rectangle, ellipse, path and text layers on pages and inside frames in [PR #92](https://github.com/Akgithub2028/DesignDesk/pull/92). Editable paths keep their control points. Grouping, stacking, ungrouping and enclosing page graphics preserve layer data. Frame copies and page copies remap layer IDs. The isolated frame preview draws validated structured layers alongside existing source.
- **Verification** lint, type checking, build, 14 Node tests and 13 Chromium journeys passed. Tests covered clipped and cancelled path gestures, readback and closure, nested grouping, stale rejection, layer undo and redo, frame movement, private copies, and standalone graphics moved into a frame. See the tracker and test report.
- **Next** implement CAN-06 #23 typography and formatting across text runs, then CAN-07 #24 layer selection and clipboard. Page and frame graphic undo are available for the latest personal layer change. Broader operation history and undo across enclosure remain with CAN-08 #25. M3 remains open.

## 4 December 2026 · M3 frame gestures and content fitting

- **M3 remaining scope** GitHub lists 15 of 16 M3 feature issues open plus the milestone epic. APP-01 #17 is closed. Several open issues have verified subsets. Major remaining work includes structured layers and clipboard, collaborative revisions and presence, threaded feedback and notifications, and prototype authoring and playback.
- **CAN-04 [#21](https://github.com/Akgithub2028/DesignDesk/issues/21)** implements drawing, moving, resizing and rotating frames with cancellable local previews. Saves use existing authorization, locks and revision checks. Fit-to-content measures the saved frame revision in an opaque preview and sends dimensions only.
- **Verification** lint, type checking, compilation, 14 Node tests and 12 Chromium journeys passed locally. The gesture fixture verifies pointer geometry, no save during a preview, Escape cancellation, content fitting after reload and stale-write rejection. HTTP tests verify the measurement sandbox, nonce restriction and access boundary.
- **Next** start CAN-05 [#22](https://github.com/Akgithub2028/DesignDesk/issues/22) structured shapes and grouping with stable layer identities for CAN-07 [#24](https://github.com/Akgithub2028/DesignDesk/issues/24). Keep CAN-04 open for the stream-ownership case under COL-02 [#26](https://github.com/Akgithub2028/DesignDesk/issues/26). PR #90 has passing CI and remains open as the base of the frame work. M3 remains open. GitHub Projects is readable and connector writes remain unavailable.

## 4 December 2026 · CAN-03 ruler and measurement acceptance

- **CAN-03 [#20](https://github.com/Akgithub2028/DesignDesk/issues/20)** added coordinate rulers that follow the viewport, pointer and keyboard distance measurement, and guide placement by dragging either ruler. Escape discards the preview. Alt keeps fractional coordinates. Released guides use the existing revision-checked save and undo path.
- **Verification** lint, type checking, compile, 14 Node tests and 11 Chromium journeys passed. AC-CAN-03 covers pan and zoom anchoring, guide snapping and opt-out, a one-pixel frame at 400%, measurement, cancellation with no database write, saved fractional placement and undo.
- **GitHub** the implementation is in [PR #90](https://github.com/Akgithub2028/DesignDesk/pull/90). M3 still has open acceptance gates. The Projects board was readable with 90 cards. Updating #20 returned a GitHub integration permission error.
- **Next** CAN-04 [#21](https://github.com/Akgithub2028/DesignDesk/issues/21) pointer-driven frame geometry and fit-to-content, then structured objects and grouping for CAN-05 [#22](https://github.com/Akgithub2028/DesignDesk/issues/22).

## 4 December 2026 · Viewport and page guides

- **CAN-03 #20** adds local pan, keyboard navigation, zoom around the pointer or viewport center, touch pinch, and fitting the page or selected frame. View changes leave the saved design unchanged.
- **CAN-03 #20 / CAN-08 #25** add persisted page guides, opt-in frame origin snapping and undo of the latest personal guide addition. Removing the guide leaves the committed frame geometry intact. Rulers, measurement and guide drag cancellation remain.
- **Verification** lint, typecheck, build, 14 Node tests and ten Chromium journeys passed. The viewport fixture checks zoom anchoring, keyboard pan, snapping and guide undo.

## 4 December 2026 · Personal frame undo and redo

- **CAN-08 #25** can undo the current user's latest frame edit or restore and reapply that change. Reversal is revision-checked and preserves independently edited frames. Page, layer and guide history remain open.
- **Verification** lint, typecheck, build, 14 Node tests and ten Chromium journeys. The design fixtures cover another author's edit, stale expected revisions and an unrelated collaborator frame.
- **Next** CAN-03 #20 viewport navigation and guides, plus spatial editing and structured layers for CAN-04 through CAN-07. The [M3 roadmap](ROADMAP.md#m3-implementation-order) records the remaining dependency sequence.

## 4 December 2026 · Frame review and history

- **CAN-09 #28** records bounded immutable frame revisions with actor and time. An editor can preview and restore old content and geometry in a new revision while preserving the previously current design. Streaming replay remains.
- **COL-05 #30** ties approval to an exact revision and records the approving user. A move keeps approval, a design change marks the frame for review, and a stale client cannot approve. Batch review and handoff integrations remain.
- **Verification** lint, typecheck, build, 14 Node tests and ten Chromium journeys passed locally. The design fixtures cover stale approvals, authorization, preview isolation, historical source recovery, resize invalidation and placement preservation.

## 4 December 2026 · Durable frame editing

- **CAN-04 #21** adds persistent frame source and geometry, locking, hiding, and a sandboxed allowlisted preview. Stale frame changes fail with a revision conflict. Pointer gestures, fit-to-content and streaming arbitration remain open.
- **CAN-02 #19** can transfer frames without changing their identity and can atomically move a page's frames before deleting it. A transfer into a deleted page is rejected. Page undo remains tracked with CAN-08 #25.
- **CAN-01 #18** duplicates frame source and geometry with fresh identities. Prototype reference remapping is still required once prototype targets are implemented.
- **Verification** lint, typecheck, build, 14 Node tests and ten Chromium journeys cover frame source, geometry after reload, stale and locked writes, preview containment, independent copies and transfer. See the test report and acceptance matrix.

## 4 December 2026 · Canvas and page lifecycle

- **CAN-01 #18** adds copies for durable collaborators, owner-only confirmed deletion, and page-aware links that preserve an authorized return after sign-in. Copies receive fresh canvas and page IDs and remain independent after the source is deleted. Prototype reference remapping remains open.
- **CAN-02 #19** adds page creation, renaming, backgrounds, duplication, deletion and ordering with a revision check at each write. An unavailable page falls back to the closest available page. The last page cannot be deleted. Frame transfer and undo remain open.
- **Verification** lint, typecheck, build, HTTP tests for concurrent changes, access, source deletion and restart, and a Chromium page workflow passed.
- **Next** CAN-04 #21 adds durable frame source and geometry. That enables the frame transfer edge for CAN-02 and starts the canvas editor.

## 4 December 2026 · M3 canvas discovery

- **APP-01 #17** adds ownership and workspace filtering, recent/title sorting, and per-account grid/list preferences. An inaccessible or removed workspace resets to all accessible canvases and keeps the active search.
- **Verification** lint, typecheck, build, 13 Node tests and the targeted discovery and sharing Chromium journeys passed locally. The discovery fixture covers an invited result, private-result exclusion, workspace removal during an active search, empty result recovery and saved presentation settings.
- **Roadmap** M2 is closed. M3 starts with CAN-01 #18 and CAN-02 #19 canvas and page lifecycle, then durable frame and layer editing and revision checks before realtime collaboration. History, review, notifications and prototype authoring/playback follow the editor foundation.

## 4 December 2026 · M2 acceptance

- **ACC-02 #13** added browser approval and single-use exchange for native sign-in. Native sessions can read account identity and discover authorized canvases. The grant cannot be used as a browser session or for canvas edits, and password reset, email change or account deletion revokes it.
- **Verification** lint, type checking, build, 13 Node tests and seven Chromium journeys passed. The native fixtures prove instance binding, expiry, approval, replay denial and logout. Earlier M2 fixtures verify password recovery, signed OIDC identity claims, account lifecycle, canvas role isolation and workspace exposure policy.
- **Release checks** provider and SMTP delivery were verified with independent fixtures. Live identity providers and mail relay configuration still need deployment validation. Packaged desktop clients, gallery copying and library releases remain in their later feature issues.

## 4 December 2026 · Workspace publication policy

- **WSP-02 #16** disables active share links and removes existing gallery listings. Reenabling sharing leaves old links and listings inactive. Publication checks current workspace policy at the write, and moving into a restricted workspace removes previously exposed entries. Workspace responses expose the caller's current library publisher eligibility. Library release workflows remain LIB-03 #39.
- **Verification** lint, typecheck, build, 12 Node tests and six Chromium journeys passed. The HTTP fixture verifies listing removal and denial, moving a listed canvas into a restricted team, no automatic relisting, and owner/admin/member policy boundaries. The browser fixture verifies active guest disconnection.
- **Next** finish ACC-02 #13 browser-to-native authorization. Gallery previews and independent copies remain COL-06 #38.

## 4 December 2026 · Comment roles and live revocation

- **COL-01 #12** added canvas-level comments with separate comment and edit permissions. The live view rechecks persisted role and workspace policy and stops serving a revoked link. An invited editor connected through that link can continue via the direct authorized route.
- **WSP-02 #16** live policy changes now disconnect signed-out visitors. The gallery and library policy checks continue under this issue.
- **Verification** lint, type checking, 12 Node tests and six Chromium journeys passed. The live Chromium fixtures exercised simultaneous guest and editor sessions, commenter-only writes, private comment visibility, link revocation and workspace policy changes.

## 4 December 2026 · Account lifecycle

- **ACC-03 #14** added profile and PNG avatar settings, SMTP-backed confirmation of a replacement address, and password-confirmed account deletion. Email change revokes existing sessions and identity links. Deletion preserves team and shared canvases by transferring ownership and deletes exclusive personal canvases.
- **Acceptance** the independent HTTP fixture verified avatar isolation, email collisions, domain validation, proof replay, session revocation, shared and team ownership transfer and deletion rollback when there is no eligible editor. Lint, typecheck, build and local suites passed.
- **Next** finish the COL-01 #12 comment role and live access checks and WSP-02 #16 workspace policy. ACC-02 native handoff remains open after the browser OIDC merge in PR #79.

## 4 December 2026 · OIDC account linking

- **ACC-02 #13** added an opt-in OIDC provider for explicit identity linking and browser sign-in. An existing account must confirm its password, and the provider must supply its matching verified email. Issuer and subject identify the link.
- **Acceptance** independent HTTP tests use signed fixture tokens to verify the authorization-code and PKCE exchange, browser and session binding, expiry, replay, deep-link return, signature validation and rejection of unverified email. A live provider and native handoff remain open.
- **Next** continue ACC-03 #14 account lifecycle and the remaining COL-01 #12 and WSP-02 #16 acceptance checks. M2 remains open.

## 4 December 2026 · Password recovery

- **ACC-02 [#13](https://github.com/Akgithub2028/DesignDesk/issues/13)** added SMTP password recovery for verified accounts. Recovery requests return a neutral response. The expiring proof is stored as a digest, can be consumed once across concurrent requests, and revokes all of the account's sessions when the new password is saved.
- **Verification** `npm run lint`, `npm run typecheck`, `npm test` (10 tests), and `npm run test:browser` with system Chromium (6 journeys) passed. The fixtures exercised delivery, SQLite reopen, concurrent consumption, expiry, replay, Origin checks, short passwords, rejection of old credentials and revocation of an existing browser session. Production relay delivery remains unverified.
- **Milestones and board** [PR #77](https://github.com/Akgithub2028/DesignDesk/pull/77) merged with CI green. GitHub closed ACC-01 #11 and WSP-01 #15 and moved their cards to Done. Direct board writes for the M2 epic and ACC-02 still return `Resource not accessible by integration`. The M2 milestone and the rest of AC-ACC-02 remain open.
- **Next** implement eligible OIDC identity linking and test verified and unverified provider claims against existing password accounts. Continue ACC-03 #14 account lifecycle and the remaining COL-01 #12 and WSP-02 #16 acceptance work.

## 4 December 2026 · M2 identity and sharing increment

- **Delivery scope** PR #77 delivers the verified password flow (ACC-01 #11), canvas roles and HTTP sharing (COL-01 #12), team membership (WSP-01 #15), and HTTP workspace link policy (WSP-02 #16). M0 and M1 are closed. M2 remains open and its later gates include account recovery and linking (#13), account lifecycle (#14), and the remaining collaboration and workspace policy acceptance cases.
- **Acceptance** AC-ACC-01 passed against local HTTP, Chromium and loopback SMTP fixtures. AC-WSP-01 passed with case-insensitive invitation matching after verification and immediate membership revocation. Provider sign-in and billed-seat enforcement are tracked separately. COL-01 and WSP-02 remain open for comment/live revocation and gallery/library policy enforcement.
- **Verification** Fresh `npm ci`, `npm run lint`, `npm run typecheck`, `npm test` (9 tests), `npm run test:browser` (5 Chromium journeys), and `npm audit --audit-level=high` (zero reported vulnerabilities) passed on the reviewed M2 code.
- **Project** The repository-scoped board query returned 77 items. GitHub denied the Status mutation despite reporting update capability, so milestone issues and pull requests record progress.
- **Next** Implement the ACC-02 #13 password reset slice with a single-use proof, neutral request responses and session revocation. Keep provider linking open until independently verified.

## 4 December 2026 · M2 workspaces and link policy

- **WSP-01 [#15](https://github.com/Akgithub2028/DesignDesk/issues/15)** implemented workspace creation, Owner/Admin/Member roles, pending invitations matched after email verification, canvas creation and moves, membership revocation, and canvas preservation on workspace deletion. Billed seats remain in WSP-03. The owner shares signup instructions separately.
- **WSP-02 [#16](https://github.com/Akgithub2028/DesignDesk/issues/16)** implemented workspace-wide link policy and stored publisher restrictions. Disabling sharing or moving a canvas into a restricted workspace revokes the applicable links. Re-enabling sharing leaves revoked URLs unusable. Gallery, library enforcement and live revocation remain.
- **Actual checks** clean install, lint, type checking, build, nine Node tests and five Chromium journeys passed. The combined tests covered invitation deduplication and proof, role and canvas isolation, independent grants after revocation, deletion preserving data, and browser policy controls. See [test report](../TEST_REPORT.md).
- **Milestones and board** M0 and M1 are complete. M2 remains in [draft PR #77](https://github.com/Akgithub2028/DesignDesk/pull/77). The Projects board is readable. Its last observed counts were 71 Todo, one In Progress and five Done. Writes through the integration remain unavailable, so issue comments and this file hold the latest evidence.
- **Next task** implement the ACC-02 [#13](https://github.com/Akgithub2028/DesignDesk/issues/13) password-reset flow with a single-use expiring proof, neutral responses and session revocation. M2 also still needs ACC-03 account lifecycle and the outstanding collaboration acceptance checks.

## 4 December 2026 · M2 canvas share links

- **COL-01 [#12](https://github.com/Akgithub2028/DesignDesk/issues/12)** added owner-managed share link creation, replacement and revocation. Guests receive a view-only canvas. Signed-in visitors can use the link role wherever they have no direct grant. Link-only visitors do not gain access to canvas search, ordinary APIs or member management. Direct grants remain intact when a link is disabled.
- **Actual checks** lint, type checking and compilation passed. Eight Node tests and four Chromium journeys passed, including persistence across restart, direct-role precedence, origin checks, invalidation on replacement and authorized browser edits. See the [test report](../TEST_REPORT.md).
- **Tracking** M0 and M1 remain closed and merged. M2 is in [draft PR #77](https://github.com/Akgithub2028/DesignDesk/pull/77). The Projects board can be read and shows 71 Todo cards, one In Progress and five Done. The integration denied its last write and the separate credential is still absent.
- **Next task** implement team workspace creation and membership in WSP-01 [#15](https://github.com/Akgithub2028/DesignDesk/issues/15). Follow with workspace link overrides in WSP-02 [#16](https://github.com/Akgithub2028/DesignDesk/issues/16). Keep the full COL-01 gate open for live revocation and the required commenting workflow.

## 4 December 2026 · M2 direct canvas access

- **COL-01 [#12](https://github.com/Akgithub2028/DesignDesk/issues/12)** added owner-managed Viewer, Commenter and Editor grants for existing active accounts. Direct grants control canvas reads, shared search and title edits. The browser exposes member management to owners and revocation takes effect on the next request. Comment posting, share links, workspace policy and live revocation remain open.
- **Actual checks** lint, type checking, build, eight Node tests and three Chromium journeys passed. Tests covered allowed edits, denied role escalation and cross-canvas grants, persistence across restart and immediate HTTP revocation. The first browser run exposed an ambiguous role label, which was corrected and retested. See the [test report](../TEST_REPORT.md).
- **Merge status** M0 and M1 are closed and PR #76 is on `main`. [Main CI passed](https://github.com/Akgithub2028/DesignDesk/actions/runs/47186183168). M2 remains in [draft PR #77](https://github.com/Akgithub2028/DesignDesk/pull/77) until its scope passes acceptance. All eight roadmap issues have milestone assignments. GitHub Projects updates are blocked by the integration’s permission.
- **Next task** implement scoped, revocable canvas links for COL-01. Test anonymous view-only access, authenticated link roles and revocation that preserves direct grants. Coordinate workspace link overrides with WSP-02 [#16](https://github.com/Akgithub2028/DesignDesk/issues/16).

## 4 December 2026 · Verified registration

- **ACC-01 [#11](https://github.com/Akgithub2028/DesignDesk/issues/11)** added SMTP-backed proof for new password accounts, a durable hashed 30-minute challenge, password confirmation, a resend cooldown and safe private canvas return. The pending account survives mail failure. Local signup without mail remains available.
- **Actual checks** clean install, lint, type checking, build, six Node tests and two Chromium journeys passed. The loopback SMTP fixture checked the delivery envelope and proof link. Chromium verified the expiry, mail failure and retry, cooldown, password and origin checks, authorized return and replay behavior. npm audit reported zero known advisories.
- **Review and blockers** verified registration is on the M2 development branch in [PR #77](https://github.com/Akgithub2028/DesignDesk/pull/77). Live relay credentials and deployment remain unnecessary for local development. OIDC and provider account linking are follow-up work. GitHub Projects remains inaccessible to the connector.

## 4 December 2026 · M1 self-host recovery

- **OPS-01 [#10](https://github.com/Akgithub2028/DesignDesk/issues/10)** added live SQLite backup and validated restoration to a new private database file. Existing and corrupt destinations are rejected safely. Legacy snapshots migrate on restore and retain their data. The service exits before listening when startup migration fails.
- **Verification** clean install, lint, type checking and build passed. Six Node tests covered configuration, migrations, dependency readiness, live backup, legacy restore and private canvas persistence. The Chromium workflow passed. Follow the M0/M1 merge and GitHub checks in [PR #76](https://github.com/Akgithub2028/DesignDesk/pull/76).
- **Milestone gates** M0 and M1 passed their exit checks and merged into `main` in PR #76. Follow-up work includes registration and canvas permissions in M2, design content editing in M3, rendering in M5 and operational safeguards in M6. M2 changes are tracked in [PR #77](https://github.com/Akgithub2028/DesignDesk/pull/77).
- **GitHub Projects** repository and account project queries returned `FORBIDDEN` for the integration. Use [GitHub milestones](https://github.com/Akgithub2028/DesignDesk/milestones), issues and the implementation tracker for status.

## 4 December 2026 · Development foundation

- **Intake** completed the local review for [#1](https://github.com/Akgithub2028/DesignDesk/issues/1). All 12 handoff documents, 67 exact IDs, 67 acceptance checks and 16 workflows were reconciled. The [review](SPECIFICATION_REVIEW.md) records scope limits, priority differences, circular dependencies and release decisions.
- **GitHub** verified 67 new feature and scope issues (#9–#75), eight milestones and six tracking labels. The original eight roadmap epics remain open. The GitHub integration denied Projects board access. Use issues and the [implementation tracker](../IMPLEMENTATION_TRACKER.md) for work status.
- **M1** built the typed service, local SQLite migrations, storage probes, npm lockfile, CI and test harness for [#2](https://github.com/Akgithub2028/DesignDesk/issues/2). See the later self-host recovery entry for OPS-01 closure evidence.
- **M2** started ACC-01 [#11](https://github.com/Akgithub2028/DesignDesk/issues/11). The first workflow creates and signs into an account, opens an owned canvas or creates a private canvas with a starting page, renames it, then signs out and resumes an authorized link. It also covers initial paths for COL-01 [#12](https://github.com/Akgithub2028/DesignDesk/issues/12), APP-01 [#17](https://github.com/Akgithub2028/DesignDesk/issues/17) and CAN-01 [#18](https://github.com/Akgithub2028/DesignDesk/issues/18). Their exact issue links and remaining acceptance cases are in the tracker.
- **Actual checks** `npm ci`, lint, type checking and compile passed. `npm test` passed 4 tests. Chromium passed 1 browser test after correcting the form Origin failure. The compiled-service smoke check passed. The npm audit reported 0 known advisories. The first PR verification run passed on GitHub. The pinned CI rerun stalled while provisioning Chromium. The browser step now prefers the runner’s preinstalled Chrome, with a bounded fallback install. See [test report](../TEST_REPORT.md).
- **Remaining scope** five features have tested partial paths. Sixty features are pending. AI-06 [#72](https://github.com/Akgithub2028/DesignDesk/issues/72) needs supported provider terms and enrollment. IO-08 [#9](https://github.com/Akgithub2028/DesignDesk/issues/9) records the hosted-only exclusion. Production, recovery, full license and provider verification remain open.
- **Next task** finish ACC-01 verified registration. Add a durable one-use verification challenge, an opt-in mail delivery adapter and an independent expiry/resend browser fixture that preserves authorized return context. Then implement explicit roles and revocable grants for COL-01 before shared canvas discovery and realtime work.

The foundation changes and review history are recorded in [PR #76](https://github.com/Akgithub2028/DesignDesk/pull/76).
