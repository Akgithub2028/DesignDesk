# Feature traceability matrix

Implementation and new-product tests are pending for every row. The reference evidence column identifies selected executed checks that cover some of the row. “Static” means repository evidence only. “Reported” means a capability is described without an inspectable public implementation. No product parity is claimed for the new implementation.

The [M6 release gate evidence](../../TEST_REPORT.md#m6-release-gate) covers the full regression and production package checks that supplement individual acceptance cases. First-party provenance approval and bundled license files are recorded in the [license audit](../../LICENSE_AUDIT.md).

The [M7 hosted MVP tracker](../MVP_LAUNCH_TRACKER.md) records local PostgreSQL evidence for OPS-01, ACC-01, and COL-02. MVP-06 verifies migration before startup, PostgreSQL readiness, default-closed registration, retention of a saved canvas and its session across process restart, and graceful closure of a live stream. Public Render and Neon acceptance remains pending. IO-07 PNG/PDF export is deferred for the first release.

For **MVP-03**, the disposable PostgreSQL HTTP fixture verifies WSP-01 invitation matching and membership revocation, WSP-02 policy writes, CAN-01 private copies and deep-link fallback, CAN-02 page revision conflicts and frame transfer, CAN-03 guide snapping, CAN-04 through CAN-07 editor writes through the shared layer engine, CAN-08 personal reversals, CAN-09 saved revision reads and restore, and IO-01 private ticketed media persistence. Live share-policy enforcement, stream replay and hosted browser acceptance follow in the [MVP tracker](../MVP_LAUNCH_TRACKER.md#postgresql-cutover-tasks).

The [MVP-04 PostgreSQL verification](../MVP_LAUNCH_TRACKER.md#postgresql-cutover-tasks) records local evidence for AC-COL-01 through AC-COL-06, AC-CAN-09, AC-WSP-02 and AC-OPS-03. The loopback reverse proxy covers scoped sharing and comments, save replay, editor presence, reconnect and link-only revocation. PostgreSQL also verifies revision-bound review and handoff, stream ownership and checkpoint replay, eligibility and grouping for comment digests, gallery withdrawal, and independent diagnostics for storage and renderer health. Public proxy acceptance and live delivery remain pending.

| Feature | Priority and evidence | Requirements | Journey | Acceptance | Reference evidence |
|---|---|---|---|---|---|
| [ACC-01](FEATURE_INVENTORY.md#acc-01-registration-and-sessions) | P0 / S | [Frontend](FRONTEND_REQUIREMENTS.md), [Security](SECURITY_REQUIREMENTS.md) | WF-01 | AC-ACC-01 | R1, M |
| [ACC-02](FEATURE_INVENTORY.md#acc-02-identity-recovery-and-account-linking) | P1 / S | [Frontend](FRONTEND_REQUIREMENTS.md), [Security](SECURITY_REQUIREMENTS.md) | WF-01 | AC-ACC-02 | R1, C10 (identity linking) |
| [ACC-03](FEATURE_INVENTORY.md#acc-03-profile-email-and-deletion) | P1 / S | [Frontend](FRONTEND_REQUIREMENTS.md), [Security](SECURITY_REQUIREMENTS.md) | WF-01 | AC-ACC-03 | Static |
| [ACC-04](FEATURE_INVENTORY.md#acc-04-appearance-and-interface-language) | P1 / S | [Frontend](FRONTEND_REQUIREMENTS.md), [Security](SECURITY_REQUIREMENTS.md) | WF-01, WF-15 | AC-ACC-04 | Static |
| [ADM-01](FEATURE_INVENTORY.md#adm-01-instance-administration-and-support-viewing) | P1 / S | [Security](SECURITY_REQUIREMENTS.md), [Backend](BACKEND_REQUIREMENTS.md) | WF-16 | AC-ADM-01 | C9; HTTP fixture covers verified bootstrap, member audit, one-canvas support, denied writes and token issuance, exit and expiry. |
| [ADM-02](FEATURE_INVENTORY.md#adm-02-instance-featuredefault-settings) | P2 / S | [Security](SECURITY_REQUIREMENTS.md), [Backend](BACKEND_REQUIREMENTS.md) | WF-16 | AC-ADM-02 | HTTP verifies authorized signup changes, reset, verified enrollment and support-session denial. Signed OIDC fixture verifies the administrator sign-in gate and manual recovery. Chromium exercised the settings form. |
| [AI-01](FEATURE_INVENTORY.md#ai-01-prompt-intake-and-design-tasks) | P1 / S | [Function](FUNCTIONAL_SPECIFICATION.md), [Security](SECURITY_REQUIREMENTS.md) | WF-12 | AC-AI-01 | Static |
| [AI-02](FEATURE_INVENTORY.md#ai-02-context-roles-skills-and-design-memory) | P1 / S | [Function](FUNCTIONAL_SPECIFICATION.md), [Security](SECURITY_REQUIREMENTS.md) | WF-12 | AC-AI-02 | Static |
| [AI-03](FEATURE_INVENTORY.md#ai-03-live-generation-feedback-and-recovery) | P1 / S | [Function](FUNCTIONAL_SPECIFICATION.md), [Security](SECURITY_REQUIREMENTS.md) | WF-12 | AC-AI-03 | Static |
| [AI-04](FEATURE_INVENTORY.md#ai-04-model-accounts-catalog-and-usage-routing) | P1 / S | [Function](FUNCTIONAL_SPECIFICATION.md), [Security](SECURITY_REQUIREMENTS.md) | WF-12 | AC-AI-04 | C15; DesignDesk hosted routing and catalog-refresh HTTP fixture |
| [AI-05](FEATURE_INVENTORY.md#ai-05-desktop-agent-runner) | P2 / S | [Function](FUNCTIONAL_SPECIFICATION.md), [Security](SECURITY_REQUIREMENTS.md) | WF-12 | AC-AI-05 | C15; M (local runner, heartbeat and expiring task lease) |
| [AI-06](FEATURE_INVENTORY.md#ai-06-isolated-subscription-worker-pilot) | P3 / S | [Function](FUNCTIONAL_SPECIFICATION.md), [Security](SECURITY_REQUIREMENTS.md) | WF-12 | AC-AI-06 | Static |
| [AI-07](FEATURE_INVENTORY.md#ai-07-mcp-tool-access-and-agent-identity) | P1 / S | [Function](FUNCTIONAL_SPECIFICATION.md), [Security](SECURITY_REQUIREMENTS.md) | WF-12 | AC-AI-07 | C15 (consent and connections) |
| [AI-08](FEATURE_INVENTORY.md#ai-08-image-search-generation-and-descriptions) | P2 / S | [Function](FUNCTIONAL_SPECIFICATION.md), [Security](SECURITY_REQUIREMENTS.md) | WF-12 | AC-AI-08 | M (image consent, quotas, scoped descriptions and credential revocation during transport) |
| [APP-01](FEATURE_INVENTORY.md#app-01-home-and-canvas-discovery) | P0 / S | [Frontend](FRONTEND_REQUIREMENTS.md) | WF-02 | AC-APP-01 | Static |
| [APP-02](FEATURE_INVENTORY.md#app-02-welcome-and-product-feedback) | P2 / S | [Frontend](FRONTEND_REQUIREMENTS.md) | WF-02 | AC-APP-02 | Static |
| [AUT-01](FEATURE_INVENTORY.md#aut-01-automation-definitions-and-triggers) | P2 / S | [Backend](BACKEND_REQUIREMENTS.md), [Api](API_REQUIREMENTS.md) | WF-13 | AC-AUT-01 | C5; M (approval deduplication and civil-day schedules) |
| [AUT-02](FEATURE_INVENTORY.md#aut-02-automation-execution-and-handoff) | P2 / S | [Backend](BACKEND_REQUIREMENTS.md), [Api](API_REQUIREMENTS.md) | WF-13 | AC-AUT-02 | C5; M (local handoffs, Slack posting, scheduled Meta imports, durable GitHub issue outcomes and saved revision links in fixtures) |
| [CAN-01](FEATURE_INVENTORY.md#can-01-canvas-lifecycle-and-deep-links) | P0 / S | [Frontend](FRONTEND_REQUIREMENTS.md), [Data](DATA_REQUIREMENTS.md) | WF-02 | AC-CAN-01 | M |
| [CAN-02](FEATURE_INVENTORY.md#can-02-pages-backgrounds-and-page-transfer) | P0 / S | [Frontend](FRONTEND_REQUIREMENTS.md), [Data](DATA_REQUIREMENTS.md) | WF-03 | AC-CAN-02 | R2 |
| [CAN-03](FEATURE_INVENTORY.md#can-03-viewport-tools-and-spatial-navigation) | P0 / S | [Frontend](FRONTEND_REQUIREMENTS.md), [Data](DATA_REQUIREMENTS.md) | WF-03 | AC-CAN-03 | R3 |
| [CAN-04](FEATURE_INVENTORY.md#can-04-frames-and-editable-documents) | P0 / S | [Frontend](FRONTEND_REQUIREMENTS.md), [Data](DATA_REQUIREMENTS.md) | WF-03 | AC-CAN-04 | C1 (approval-related edits), M |
| [CAN-05](FEATURE_INVENTORY.md#can-05-draw-group-and-edit-graphics) | P0 / S | [Frontend](FRONTEND_REQUIREMENTS.md), [Data](DATA_REQUIREMENTS.md) | WF-03 | AC-CAN-05 | Static |
| [CAN-06](FEATURE_INVENTORY.md#can-06-element-editing-and-typography) | P0 / S | [Frontend](FRONTEND_REQUIREMENTS.md), [Data](DATA_REQUIREMENTS.md) | WF-03 | AC-CAN-06 | R3 |
| [CAN-07](FEATURE_INVENTORY.md#can-07-layers-selection-and-clipboard) | P0 / S | [Frontend](FRONTEND_REQUIREMENTS.md), [Data](DATA_REQUIREMENTS.md) | WF-03 | AC-CAN-07 | R3 |
| [CAN-08](FEATURE_INVENTORY.md#can-08-undo-and-redo) | P0 / S | [Frontend](FRONTEND_REQUIREMENTS.md), [Data](DATA_REQUIREMENTS.md) | WF-03 | AC-CAN-08 | Static |
| [CAN-09](FEATURE_INVENTORY.md#can-09-frame-history-restore-and-replay) | P1 / S | [Frontend](FRONTEND_REQUIREMENTS.md), [Data](DATA_REQUIREMENTS.md) | WF-03, WF-10 | AC-CAN-09 | Static |
| [CLI-01](FEATURE_INVENTORY.md#cli-01-shell-client-and-conditional-file-synchronization) | P2 / S | [Api](API_REQUIREMENTS.md), [Frontend](FRONTEND_REQUIREMENTS.md) | WF-10, WF-15 | AC-CLI-01 | C7 (server contract only) |
| [CLI-02](FEATURE_INVENTORY.md#cli-02-desktop-shell-and-editor-connectors) | P2 / S | [Api](API_REQUIREMENTS.md), [Frontend](FRONTEND_REQUIREMENTS.md) | WF-15 | AC-CLI-02 | Native HTTP and CLI fixtures plus Linux Tk smoke for browser approval, authorized handoff, tab restore, static save and logout. `python3 test/desktop-release.py` covers signed Linux install and upgrade, pinned-key and tamper rejection, and rollback prevention. |
| [CLI-03](FEATURE_INVENTORY.md#cli-03-browser-capture-and-ai-client-packages) | P2 / S | [Api](API_REQUIREMENTS.md), [Frontend](FRONTEND_REQUIREMENTS.md) | WF-15 | AC-CLI-03 | M (tab permission and scoped MCP transport) |
| [CLI-04](FEATURE_INVENTORY.md#cli-04-embedded-agent-client-previews) | P2 / S | [Api](API_REQUIREMENTS.md), [Frontend](FRONTEND_REQUIREMENTS.md) | WF-15 | AC-CLI-04 | M (scoped MCP tools, editor link and PNG) |
| [COL-01](FEATURE_INVENTORY.md#col-01-canvas-access-invitations-and-link-roles) | P0 / S | [Function](FUNCTIONAL_SPECIFICATION.md), [Security](SECURITY_REQUIREMENTS.md) | WF-04, WF-05 | AC-COL-01 | C2, M |
| [COL-02](FEATURE_INVENTORY.md#col-02-realtime-editing-persistence-and-presence) | P0 / S | [Function](FUNCTIONAL_SPECIFICATION.md), [Security](SECURITY_REQUIREMENTS.md) | WF-04, WF-05 | AC-COL-02 | C2, R2 |
| [COL-03](FEATURE_INVENTORY.md#col-03-pinned-threaded-comments-and-mentions) | P0 / S | [Function](FUNCTIONAL_SPECIFICATION.md), [Security](SECURITY_REQUIREMENTS.md) | WF-04, WF-05 | AC-COL-03 | R4 |
| [COL-04](FEATURE_INVENTORY.md#col-04-activity-and-email-notifications) | P1 / S | [Function](FUNCTIONAL_SPECIFICATION.md), [Security](SECURITY_REQUIREMENTS.md) | WF-04, WF-05 | AC-COL-04 | Static |
| [COL-05](FEATURE_INVENTORY.md#col-05-development-approval) | P1 / S | [Function](FUNCTIONAL_SPECIFICATION.md), [Security](SECURITY_REQUIREMENTS.md) | WF-10 | AC-COL-05 | C1 |
| [COL-06](FEATURE_INVENTORY.md#col-06-community-gallery) | P2 / S | [Function](FUNCTIONAL_SPECIFICATION.md), [Security](SECURITY_REQUIREMENTS.md) | WF-11 | AC-COL-06 | Static |
| [INT-01](FEATURE_INVENTORY.md#int-01-connection-lifecycle-and-provider-appearance) | P2 / S | [Api](API_REQUIREMENTS.md), [Security](SECURITY_REQUIREMENTS.md) | WF-13 | AC-INT-01 | C13; M (GitHub and Linear consent lifecycle fixtures) |
| [INT-02](FEATURE_INVENTORY.md#int-02-linear-issue-context-and-delegation) | P2 / S | [Api](API_REQUIREMENTS.md), [Security](SECURITY_REQUIREMENTS.md) | WF-13 | AC-INT-02 | C13; M (signed delegation, concurrent deduplication and reply reconciliation fixtures) |
| [INT-03](FEATURE_INVENTORY.md#int-03-slack-design-delegation-and-posting) | P2 / S | [Api](API_REQUIREMENTS.md), [Security](SECURITY_REQUIREMENTS.md) | WF-13 | AC-INT-03 | C13; M (signed events, deduplication, scoped replies and handoff fixtures) |
| [INT-04](FEATURE_INVENTORY.md#int-04-meta-ad-creative-pull) | P2 / S | [Api](API_REQUIREMENTS.md), [Security](SECURITY_REQUIREMENTS.md) | WF-13 | AC-INT-04 | M (account isolation, empty and missing media, editable import and scheduled handoff fixtures) |
| [INT-05](FEATURE_INVENTORY.md#int-05-outbound-signed-event-subscriptions) | P2 / S | [Api](API_REQUIREMENTS.md), [Security](SECURITY_REQUIREMENTS.md) | WF-14 | AC-INT-05 | C6, C16; M (scoped subscriptions and signed retry fixture) |
| [IO-01](FEATURE_INVENTORY.md#io-01-asset-ingestion-and-exportable-media) | P1 / S | [Api](API_REQUIREMENTS.md), [Backend](BACKEND_REQUIREMENTS.md) | WF-09 | AC-IO-01 | Static |
| [IO-02](FEATURE_INVENTORY.md#io-02-file-import) | P1 / S | [Api](API_REQUIREMENTS.md), [Backend](BACKEND_REQUIREMENTS.md) | WF-09 | AC-IO-02 | Static |
| [IO-03](FEATURE_INVENTORY.md#io-03-website-capture-and-discovery) | P2 / S | [Api](API_REQUIREMENTS.md), [Backend](BACKEND_REQUIREMENTS.md) | WF-09 | AC-IO-03 | M (HTTP fixture and browser capture with offline renderer) |
| [IO-04](FEATURE_INVENTORY.md#io-04-live-app-design-sync) | P2 / S | [Api](API_REQUIREMENTS.md), [Backend](BACKEND_REQUIREMENTS.md) | WF-09 | AC-IO-04 | M (scoped capture, conflict preservation and prototype playback) |
| [IO-05](FEATURE_INVENTORY.md#io-05-repository-assisted-design-import) | P2 / S | [Api](API_REQUIREMENTS.md), [Backend](BACKEND_REQUIREMENTS.md) | WF-09 | AC-IO-05 | C13; M (scoped repository and pinned sketch fixtures) |
| [IO-06](FEATURE_INVENTORY.md#io-06-storybook-import-and-resynchronization) | P2 / S | [Api](API_REQUIREMENTS.md), [Backend](BACKEND_REQUIREMENTS.md) | WF-09 | AC-IO-06 | C12; M (local Storybook capture and conflict-safe resync) |
| [IO-07](FEATURE_INVENTORY.md#io-07-image-pdf-and-source-export) | P1 / S | [Api](API_REQUIREMENTS.md), [Backend](BACKEND_REQUIREMENTS.md) | WF-10, WF-11 | AC-IO-07 | C14, M |
| [IO-08](FEATURE_INVENTORY.md#io-08-hosted-specialist-design-file-bridges) | P3 / H | [Api](API_REQUIREMENTS.md), [Backend](BACKEND_REQUIREMENTS.md) | Outside scope | AC-IO-08 | Reported |
| [IO-09](FEATURE_INVENTORY.md#io-09-repository-working-cards-and-authorized-source-context) | P2 / S | [Api](API_REQUIREMENTS.md), [Backend](BACKEND_REQUIREMENTS.md) | WF-09 | AC-IO-09 | M (leased source, unavailable revision and result link fixtures) |
| [LIB-01](FEATURE_INVENTORY.md#lib-01-design-tokens-themes-and-style-guide) | P1 / S | [Data](DATA_REQUIREMENTS.md), [Frontend](FRONTEND_REQUIREMENTS.md) | WF-08 | AC-LIB-01 | C4 |
| [LIB-02](FEATURE_INVENTORY.md#lib-02-reusable-components-and-instances) | P1 / S | [Data](DATA_REQUIREMENTS.md), [Frontend](FRONTEND_REQUIREMENTS.md) | WF-08 | AC-LIB-02 | C4 |
| [LIB-03](FEATURE_INVENTORY.md#lib-03-published-workspace-libraries) | P2 / S | [Data](DATA_REQUIREMENTS.md), [Frontend](FRONTEND_REQUIREMENTS.md) | WF-08 | AC-LIB-03 | C12 |
| [LIB-04](FEATURE_INVENTORY.md#lib-04-fonts-and-media-in-designs) | P1 / S | [Data](DATA_REQUIREMENTS.md), [Frontend](FRONTEND_REQUIREMENTS.md) | WF-08 | AC-LIB-04 | Static |
| [LIB-05](FEATURE_INVENTORY.md#lib-05-design-memory-and-guidelines) | P2 / S | [Data](DATA_REQUIREMENTS.md), [Frontend](FRONTEND_REQUIREMENTS.md) | WF-08 | AC-LIB-05 | Static |
| [MOB-01](FEATURE_INVENTORY.md#mob-01-native-ios-library-and-design-editing) | P2 / S | [Frontend](FRONTEND_REQUIREMENTS.md), [Api](API_REQUIREMENTS.md) | WF-15 | AC-MOB-01 | DesignDesk native HTTP fixture covers edit, comment, read-only scope and idempotent task submission. iOS client deferred to the backlog. |
| [MOB-02](FEATURE_INVENTORY.md#mob-02-native-android-library-and-design-editing) | P2 / S | [Frontend](FRONTEND_REQUIREMENTS.md), [Api](API_REQUIREMENTS.md) | WF-15 | AC-MOB-02 | Native HTTP fixture covers canvas management scope, conditional save, Unicode comments and bounded PNG. An API 28 emulator drew, saved, edited and undid a frame, posted a comment and reply, and displayed canvas access revocation. |
| [MOB-03](FEATURE_INVENTORY.md#mob-03-native-background-task-status) | P2 / S | [Frontend](FRONTEND_REQUIREMENTS.md), [Api](API_REQUIREMENTS.md) | WF-15 | AC-MOB-03 | C8; native monitor HTTP fixture. API 28 emulator displayed a queued task notification and removed it when the task stopped. PR #154 verified Android 13 permission denial without registration and grant with one notification and terminal cleanup. |
| [OPS-01](FEATURE_INVENTORY.md#ops-01-self-host-lifecycle-and-runtime-configuration) | P0 / S | [Backend](BACKEND_REQUIREMENTS.md), [Non Functional](NON_FUNCTIONAL_REQUIREMENTS.md) | WF-16 | AC-OPS-01 | B1, M |
| [OPS-02](FEATURE_INVENTORY.md#ops-02-browser-rendering-and-object-storage) | P1 / S | [Backend](BACKEND_REQUIREMENTS.md), [Non Functional](NON_FUNCTIONAL_REQUIREMENTS.md) | WF-16 | AC-OPS-02 | M (offline capture and export, live preview refresh and durable local objects) |
| [OPS-03](FEATURE_INVENTORY.md#ops-03-operations-visibility-and-safeguards) | P1 / S | [Backend](BACKEND_REQUIREMENTS.md), [Non Functional](NON_FUNCTIONAL_REQUIREMENTS.md) | WF-16 | AC-OPS-03 | Operator HTTP fixture verified independent renderer and SQLite states, successful canvas edits during renderer degradation, access protection and redacted mail-failure correlation. |
| [PRT-01](FEATURE_INVENTORY.md#prt-01-prototype-authoring) | P1 / S | [Frontend](FRONTEND_REQUIREMENTS.md), [Function](FUNCTIONAL_SPECIFICATION.md) | WF-07 | AC-PRT-01 | C3, R5 |
| [PRT-02](FEATURE_INVENTORY.md#prt-02-prototype-player-and-review) | P1 / S | [Frontend](FRONTEND_REQUIREMENTS.md), [Function](FUNCTIONAL_SPECIFICATION.md) | WF-07 | AC-PRT-02 | C3, R5 |
| [WSP-01](FEATURE_INVENTORY.md#wsp-01-team-workspaces-and-membership) | P1 / S | [Function](FUNCTIONAL_SPECIFICATION.md), [Api](API_REQUIREMENTS.md) | WF-06 | AC-WSP-01 | C11 |
| [WSP-02](FEATURE_INVENTORY.md#wsp-02-workspace-policy) | P1 / S | [Function](FUNCTIONAL_SPECIFICATION.md), [Api](API_REQUIREMENTS.md) | WF-06 | AC-WSP-02 | C2 |
| [WSP-03](FEATURE_INVENTORY.md#wsp-03-plans-billing-and-entitlements) | P2 / S | [Function](FUNCTIONAL_SPECIFICATION.md), [Api](API_REQUIREMENTS.md) | WF-06 | AC-WSP-03 | C11; Stripe HTTP fixture verifies signed reconciliation, deduplication, an out-of-order event, seat enforcement and preserved read access. Hosted test-mode checkout remains pending. |

## Reference evidence keys

| Key | Selected execution scope |
|---|---|
| B1 | Production browser bundle and developer companion packages built. |
| C1 | Server approval tests. |
| C2 | Server guest access and workspace link policy tests. |
| C3 | Unit prototype tests. |
| C4 | Server design token and component revision tests. |
| C5 | Server automation tests. |
| C6 | Unit webhook delivery tests. |
| C7 | Server agent API tests. |
| C8 | Server native activity permission/registration tests. |
| C9 | Server administration tests. |
| C10 | OIDC account-linking server tests. |
| C11 | Workspace and payment server tests. |
| C12 | Storybook import and workspace library server tests. |
| C13 | Slack, Linear and GitHub app server tests with fixtures. |
| C14 | PDF export server tests. |
| C15 | Provider-key, local run state, MCP consent and connection tests. |
| C16 | Webhook route unit tests. |
| R1 | Browser authentication form tests. |
| R2 | Browser page/canvas tests. |
| R3 | Browser element inspector, clipboard, rich text and ruler tests. |
| R4 | Browser comment thread layout tests. |
| R5 | Browser prototype tests. |
| M | Running production-build HTTP smoke with local fixture account, canvas/frame save/read, signed-out denial and PNG export. |

Selection totals were 285 passing tests in 23 server/unit files, 15 passing tests in two additional unit files and 208 passing tests in eight Chromium files. The renderer smoke and browser tests used the environment-provided Chromium in a disposable command sandbox, with Chromium’s own sandbox disabled for these local fixtures after the default launch failed. External-provider deliveries, signed mobile/desktop apps, hosted-only features and full-suite results remain unverified.

## DesignDesk implementation evidence

MVP-07 Chromium coverage includes the responsive public landing and sample entry (APP-01), hosted sign-in (ACC-01), and dragging a handle to resize a selected frame with persisted geometry (CAN-03 and CAN-04). PostgreSQL startup coverage verifies the separate landing and sample routes and the self-hosted font response.

MVP-07 passed a Chromium smoke test against normal PostgreSQL startup covering invitation signup (ACC-01), dashboard and canvas discovery (APP-01), canvas creation and reopening (CAN-01), new pages (CAN-02), public zoom and a mobile editor viewport (CAN-03), frame save and preview (CAN-04), guest links (COL-01), comments (COL-03), and frame approval (COL-05). The PostgreSQL fixture also verifies that guest frame previews stop serving after link revocation. See [PR #163](https://github.com/Akgithub2028/DesignDesk/pull/163).

Use the [implementation tracker](../../IMPLEMENTATION_TRACKER.md) for the current issue, roadmap phase, implementation state and independent DesignDesk test result for every ID. See the [test report](../../TEST_REPORT.md) for actual commands, conditions and remaining coverage.

The M2 HTTP and browser checks cover direct and link-only canvas access, verified workspace invitation matching, and link invalidation on policy changes or canvas moves. Review COL-01, WSP-01 and WSP-02 in the tracker for the remaining live, billing, gallery and library acceptance cases.

PR #77 verified AC-ACC-01 (password path) and AC-WSP-01 with independent HTTP and Chromium fixtures. The [test report](../../TEST_REPORT.md) records the workspace policy and link-role coverage for the partial AC-COL-01 and AC-WSP-02 implementations.

AC-ACC-02 password recovery has independent SMTP, database and Chromium evidence in the [test report](../../TEST_REPORT.md). Provider identity linking and the conflicting verification-state case remain open under [#13](https://github.com/Akgithub2028/DesignDesk/issues/13).

The browser linking portion of AC-ACC-02 now has a signed-provider HTTP fixture in `test/oidc.test.ts`. The fixture rejects unverified claims for an existing password account and accepts a matching verified identity after explicit linking.

AC-ACC-03 has independent HTTP acceptance coverage in `test/profile.test.ts` for confirmed email replacement, collisions, account deletion and preservation of team and shared canvases.

AC-COL-01 has browser acceptance coverage in `test/browser.test.ts` for guest write denial, commenter-only access and concurrent live link revocation. AC-WSP-02 now also has browser evidence for revoking a connected guest through workspace policy.

AC-WSP-02 passed in the team HTTP and workspace Chromium fixtures covering connected guest revocation, publication denial, removal of active listings, and moves into a restricted workspace.

AC-ACC-02 passed its independent recovery and signed-provider fixtures. Native handoff has HTTP and Chromium coverage for browser approval, instance binding, expiration, one-use exchange and scoped sessions. Packaged client integration is tracked separately.

AC-APP-01 passed in the independent browser discovery fixture. It covers invited and private results, an unavailable workspace during search, recoverable empty results and saved view preferences.

CAN-01 and CAN-02 now have independent HTTP and Chromium evidence for source/copy isolation, nested page fallback, persisted page backgrounds and stale page-order denial. Full acceptance also needs frame transfer, undo and prototype reference remapping.

CAN-02 stale page ordering and identity-preserving frame transfer passed the HTTP design fixture. CAN-04 source and geometry persistence, lock enforcement, source budget and preview containment have HTTP and Chromium evidence. Streaming arbitration remains open.

CAN-09 saved-frame history and COL-05 revision-bound approval have HTTP and Chromium evidence for restoring prior source without losing the newer revision, stale approval rejection, and approval transitions after design changes. Stream replay and handoff remain open.

The frame portion of CAN-08 has HTTP and Chromium evidence for personal undo and redo, stale and cross-author denial, and independence of another collaborator frame. Page, layer and guide reversal remain open.

AC-CAN-03 has independent HTTP and Chromium evidence for local zoom and pan, optional snapping, ruler and measurement coordinates at 400%, discarded guide drags, persisted fractional guides and personal guide undo. See the implementation tracker and test report.

AC-CAN-04 now has independent Chromium evidence for drawing, moving, resizing, rotating, cancelling, fitting a saved design and rejecting stale gesture writes. HTTP fixtures verify that the separate measuring document allows only its nonce-bound script within an opaque sandbox and that ordinary previews remain script-free. Stream ownership is still tracked with COL-02.

AC-CAN-05 has independent HTTP and Chromium evidence for clipped and cancelled pointer drawing, frame-local paths reopened and edited, undo, mixed grouping, and preserving or remapping content through movement and copies. Standalone page graphics also support reversible edits and enclosure into a frame.

AC-CAN-06 has independent Node and Chromium evidence for formatting across mixed runs, grapheme-safe text edits, HTTPS links, group layout across reload and undo, and stale rejection after deleting a selected layer. CAN-07 tracks the shared ancestor-lock validation.

AC-CAN-07 has independent Node and Chromium evidence for area selection and layer search, protected descendants, document order after reparenting, cycle and stale destination rejection, copy independence and element links. The shared lock check applies to typography and layout edits under CAN-06.

AC-CAN-08 has independent HTTP evidence for revision-checked undo of page metadata, guides, layer enclosure, page archive, page duplication and frame transfers. Another editor’s unrelated changes stay visible, and a competing write to the same target produces a conflict. CAN-02 page deletion and undo preserve the same transferred frame identity.

AC-COL-02 has focused Chromium evidence for two authorized sessions seeing the same commit, retry after a lost acknowledgment, reconnect after an offline edit, editor viewport following and viewer write denial. Fast page switching during reconnect and frame stream ownership remain open in [#26](https://github.com/Akgithub2028/DesignDesk/issues/26).

The [free production decisions](../../ARCHITECTURE.md) map OPS-01 through OPS-03 to single-host persistence and recovery, COL-02 to revision-checked HTTP and SSE, and AI-01 through AI-07 to scoped BYOK runs. Design decisions do not supply independent acceptance evidence.

OPS-01 adds local evidence from the production Compose stack. A committed canvas remained available after container restart and after SQLite restore into a new database file. The authenticated SSE response completed on shutdown and the HTTPS session retained secure cookie flags. Public deployment and off-host replacement recovery remain unverified.

COL-02 and CAN-04 add an HTTP fixture for expiring frame stream ownership, draft isolation, competing edit rejection and idempotent stream completion. The realtime browser fixture covers peer updates, offline reconnect and viewport following.

COL-03 HTTP evidence covers role-scoped pinned threads, replies, moderation and a frame anchor carried across pages. A deleted target leaves its discussion accessible. Agent mentions await AI-01.

PRT-01, PRT-02 and CAN-01 have Chromium evidence for configured starts, nested overlay navigation, hidden delayed actions, live content refresh, missing destinations and remapped copied links.

COL-04 uses a clock-controlled digest fixture to verify one message for multiple missed replies and suppression for self, read, revoked and opted-out recipients.

CAN-09 and COL-05 HTTP evidence covers authorized stream checkpoint replay, atomic rejection of a stale approval batch, successful handoff for an approved revision, and handoff denial after a content change.

COL-03 includes a spatial-pin fixture that verifies authorized board markup and omission of discussion content from guest HTML and event streams.

M4 adds Chromium acceptance for ACC-04, APP-02 and COL-06, covering persisted appearance, editable onboarding without AI, deduplicated feedback, protected design previews and gallery copy independence after withdrawal.

LIB-01 through LIB-03 HTTP evidence covers stable token aliases and theme bindings, component override propagation with nested archival and detach, and scoped workspace releases with retained consumer overrides.

LIB-04 and LIB-05 Chromium evidence covers authenticated WOFF2 and cropped PNG rendering after reload, private self-contained frame export, and current guidance after review with a stale exemplar. Design-system HTTP coverage also verifies that nested component artwork survives release linkage.

AC-IO-01 has HTTP evidence in `asset tickets bind file size, canvas and editor; one concurrent upload commits`. The fixture verifies that two uploads sharing a ticket produce one asset and one rejection. A malformed image and a declared file-size mismatch leave the canvas unchanged. Expired tickets, use by another editor or on another canvas, and private download access after membership revocation are rejected. The design-task fixture verifies that an attachment is available only to the worker with its active task lease. The vector and URL fixture verifies ticketed SVG normalization, active-content rejection, allowlisted versus denied origins, and cancellation of ingestion after membership revocation. The real HTTPS downloader matched the committed PNG fixture through an approved proxy.

AC-AI-07 has HTTP evidence in `canvas agent credentials enforce scope, current membership, rotation and revocation`. A view key discovers and reads permitted frames and cannot write. An edit key must supply the current revision, and saved history identifies the issuing account and connection. Another canvas, a removed membership, rotated or revoked keys, and an expired key are denied. The OAuth fixture `registered MCP clients exchange PKCE consent and lose refresh access after revocation` adds exact callback and PKCE checks, one-time consent and code exchange, explicit canvas selection, rotation replay handling and denial after consent is revoked while the client still has a refresh token.

AC-AI-01 has local-worker evidence in `design task workers cannot double-claim or commit drafts after the requester stops a run`. Competing workers obtain at most one lease. Only the matching lease can create drafts on the requested page. Stopping a task during a claim race prevents later completion, and an expired lease cannot write. An invalid two-draft submission rolls back both changes. Model routing and other intake channels are tracked under #41 and #44.

AC-AI-02 has local HTTP evidence for returning a selected specialist and opted-in guide context with the claim. Unreviewed proposals are omitted and a task-only key cannot call ordinary frame tools. Reusable skills, ordered pipelines and automated memory distillation remain under #42.

AC-CLI-01 has child-process evidence in `frame CLI preserves both sides of a rename conflict and reports auth and timeout separately`. It verifies conditional source writes, implicit project-link revision tracking, separate authorization and timeout exits, device-code approval and native session revocation. A Docker smoke run verified PNG output from the isolated worker and protected an existing output file.

IO-07 and OPS-02 have private PNG evidence in `PNG and PDF exports preserve selected revisions, isolate layers and recheck live image grants`. The fixture verifies revision snapshotting, cache expiry and refresh, saturation, denial after access is revoked, and continued frame metadata access after a renderer failure. `storage CLI backs up live committed edits and restores a verified private copy` verifies asset bytes across backup and restore, cross-canvas ID isolation and final-reference cleanup. A legacy SQLite backup containing images and fonts was restored with the new migration and the original scoped asset IDs, MIME types and bytes.

IO-07 adds private multi-frame PDF verification with the offline worker. The HTTP fixture verifies selection order in the worker input. The Docker smoke confirms two actual pages follow that order, preserve distinct saved sizes, and render historical content even after a newer design was saved. Selected layers are exported as transparent PNGs. Owner-issued live image links expire and can be revoked, and the fixture checks authorization again for pending exports and cached image bytes.

AC-IO-03 is exercised by `website capture imports only selected static pages and commits the batch atomically`. The HTTP fixture verifies discovery without fetching each link, rejects an unapproved host and an unlisted selection, rolls back when the second selected page fails, and checks that imported HTML omits active and remote content. The Chromium smoke supplies fixture HTML and uses the network-disabled renderer to produce a real screenshot before importing only the selected page.

AC-IO-04 is exercised by `live screen sync scopes keys, refreshes stable routes and preserves manual changes`. It verifies replay on the same frame, a clean update and a subsequent refusal to overwrite an editor's change, current capture-key permissions, navigation preservation and batch rollback. Chromium verifies the key management form and generated prototype navigation.

AC-INT-05 is exercised by `signed webhook retries keep event identity and recheck scope, target and secret rotation`. It verifies link-only denial, rejection of a private host, stable event and delivery IDs across a failed attempt, signature rotation, current egress policy and revoked agent subscriptions with a controlled receiver.

AC-IO-02 has HTTP evidence in `file import places editable SVG and ordered PDF pages and rolls back a failed batch`. The fixture edits validated SVG source, rejects unsupported resource references and excess pages, rolls back a batch after a damaged PNG, and verifies access at commit. A real two-page PDF imported through the network-disabled Docker worker in selected order with distinct aspect ratios and alpha channels. Out-of-range pages and corrupt PDF input yielded no additional frames.

AC-AI-03 has HTTP evidence in `design task workers cannot double-claim or commit drafts after the requester stops a run`. The fixture verifies durable staged snapshots, idempotent sequence retries, controlled preview visibility, cancellation and lease expiry, single recovery of a draft, and feedback isolated to the intended task and active lease.

AC-AI-02 adds HTTP verification for scoped personal and canvas skills, revision-pinned frame context, opt-in tokens, ordered and idempotent stage handoffs, and guidance suggestions that require human review. The fixture supplies untrusted instructions in frame source and verifies that a task-only connection cannot read unrelated canvases. An editor demoted to viewer cannot queue work or use the existing task key.

AC-AI-04 has fixture evidence in `hosted model accounts isolate encrypted credentials, route explicit usage, and fail safely on withdrawal or revocation`. Two accounts select different models and receive separately attributed usage. A withdrawn model fails before generation, revocation cancels in-flight generation and the requester can reroute to a local worker. The fixture also verifies expired-key rejection before dispatch, persisted catalog refresh, transient fallback, and rejection of an in-flight refresh after reconnect. The [M5 provider acceptance record](../STATUS.md#5-december-2026--m5-provider-implementation-acceptance) also lists the fixture evidence for AC-AI-08, AC-AUT-02 and AC-INT-02–04 and the outstanding live checks for all six features.

AC-AI-01 adds HTTP evidence for comment-linked briefs and scoped integration intake. A reply resolves to its original thread and frame. Concurrent identical submissions yield one task, and altered replays and foreign comment or page IDs fail. A worker claims the integration task and commits one draft to the declared page.
