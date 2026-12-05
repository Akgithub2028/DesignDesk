# DesignDesk test report

Run on 4 December 2026 in Codex Cloud using Node.js 24.22.3 and a disposable SQLite database. The browser suite used the provided headless Chromium with a 390 × 844 touch viewport and synthetic identity and design data.

| Check | Result |
|---|---|
| `npm ci` | Clean install passed |
| `npm run lint` | Passed |
| `npm run typecheck` | Passed |
| `npm run build` via `npm test` | Passed |
| `npm test` | 4 passed. Configuration, migration/reopen and unsupported schema, independent readiness, and private workspace integration |
| `CHROMIUM_PATH=/usr/bin/chromium npm run test:browser` | 1 passed. Signup, create, keyboard rename, no horizontal overflow, sign-out and authenticated deep-link return |
| `npm audit` | 0 known advisories reported for the installed dependency set |
| Compiled service smoke check | Storage readiness, sign-in HTML and stylesheet served successfully |

The first Chromium run timed out on registration. A no-referrer policy caused Chromium to send an opaque Origin on browser form submit. The application now uses a same-origin referrer policy. The browser journey passes, and the HTTP suite still rejects cross-origin requests.

The workspace integration covers out-of-domain signup, duplicate registration, metadata-safe error rendering, body limits, scoped search and read/write denial, safe redirect fallback, session expiry and revocation, and restart persistence. These checks cover parts of AC-ACC-01, AC-APP-01, AC-CAN-01, AC-COL-01 and AC-OPS-01.

Verified email proof, recovery, OIDC, collaboration roles, editing, renderer isolation, external providers, native clients, capacity and production checks remain unrun. No feature has passed its full acceptance gate. See the [tracker](IMPLEMENTATION_TRACKER.md) for the full mapping.


## Verified password registration

On 4 December 2026, the clean dependency install, lint, type checking and compilation passed. The Node suite passed six tests, including a loopback SMTP delivery that checked the envelope recipient and proof link and configuration checks for secure production signup. Two Chromium journeys passed. The verification journey covered no session before proof, expiry, failed relay delivery and recovery, resend cooldown, wrong password, cross-origin rejection, an authorized return after verification, sign-out and proof replay. The existing unverified local development journey still passed. npm audit reported zero known advisories.

The SMTP protocol test used a loopback mail catcher fixture. The browser journey injected a deterministic sender and clock. Deployment with a live relay, production TLS delivery and identity-provider flows remain unverified.

## Self-hosting recovery

The M1 suite passed six Node tests and one Chromium journey. The workspace suite verified a private canvas edit across restart. The storage CLI test captured committed canvas and page records from a live SQLite WAL, restored the original values after the source changed, rejected an overwrite and left a corrupt restore unpublished. A legacy snapshot kept its metadata and gained the current schema. A process test verified that a failed migration exits without listening. The readiness test confirmed that liveness stays available when the write probe fails.

## Canvas memberships

Eight Node tests and three Chromium journeys passed. The expanded HTTP workspace test covered owner-only management, denial of role elevation, shared title search, edit and read distinctions, cross-canvas denial, durable grants after restart and revoked access. The browser fixture used separate owner and collaborator sessions to prove grant, shared discovery, restricted controls and revoked reads. Browser label and combined-migration fixture failures identified during integration were corrected and rerun. Share tokens, comment posting and live revocation are still pending.

## Canvas share links

Eight Node tests and four Chromium journeys passed. The HTTP suite checked owner-only link management, role validation, hashed link records, guest-write rejection, direct-role precedence, origin enforcement, private API isolation, persistence after restart, replacement and revocation. The browser suite created an edit link, viewed it as a guest, signed in through the link, edited the title and verified that revocation blocked the old URL while direct membership still worked.

## Team workspaces and link policy

Nine Node tests and five Chromium journeys passed. The HTTP tests verified case-insensitive pending invitations, activation only after email proof, admin rank checks, workspace-scoped edits, member revocation with direct grants preserved, workspace deletion preserving canvases, and link invalidation when restrictions turn on or a canvas moves into a restricted workspace. Re-enabling sharing did not revive old URLs. Chromium verified workspace and canvas creation through the interface and guest-access denial after the owner disabled links. Gallery, library publishing, live subscriptions and billed seats remain outside the tested scope.

## M2 password recovery

On 4 December 2026, lint and type checking passed. The Node suite compiled the application and passed 10 tests. The loopback SMTP fixture checked the reset message and proof URL. The recovery challenge survived reopening SQLite, and only one of two concurrent requests could consume it. The Chromium suite passed six journeys. The recovery journey covered neutral responses for unknown, pending and verified addresses, resend throttling, expiry, wrong Origin, short passwords, replay, existing-session revocation and sign-in with the replacement password. The tests used synthetic accounts and local mail fixtures. Live SMTP and provider identity linking remain unverified.

## M2 acceptance verification

Lint, type checking, build, 13 Node tests and seven Chromium journeys passed. The M2 fixtures cover signed OpenID Connect claims, account and avatar isolation, proof expiry and replay, deletion rollback, verified address change, guest disconnection with durable editor access, workspace publication policy, and device approval from a browser. A second isolated instance rejects the first instance's native challenge and bearer token. Live mail and identity deployments and packaged native clients require release validation.

## M3 discovery, canvas, pages and frames

Independent Chromium journeys cover invited discovery, removed-workspace fallback, saved views, active page links, canvas duplication and frame editing. The HTTP design fixture verifies stale page and frame conflicts, access isolation, last-page policy, source size limits and preview isolation. It confirms frame transfer preserves identity, deletion preserves explicitly relocated frames, and a copy's pages and frame content survive source deletion and process restart. The local suite passed 14 Node tests and ten Chromium journeys.

Frame history tests verify authorization, missing revision handling, recovery of the previously current source, and preservation of placement on restore. Approval tests verify stale-write denial and status after moves or design changes. Local verification covered 14 Node tests and ten Chromium journeys.

Viewport verification adds a browser check for zoom anchoring, keyboard pan, saved guides, snapping and undo. The HTTP design fixture checks stale guide reversal and confirms snapping stops after the guide is removed.

## Rulers, measurement and guide placement

CAN-03 passed lint, type checking, compilation, 14 Node tests and 11 Chromium journeys. The extended HTTP design test verified that snapping can be disabled while a guide remains active. The added Chromium journey verified ruler drawing and a one-pixel frame at 400% zoom, pointer and keyboard distances in design units, Escape cancelling a guide drag without changing SQLite, fractional guide placement surviving reload, and personal undo. Existing browser evidence still covers zoom anchoring and keyboard pan.

## Pointer-driven frames

Lint, type checking, build, 14 Node tests and 12 Chromium journeys passed. The CAN-04 journey exercised drawing, moving, resizing, rotating, cancelling a local resize, fitting a fixed-size authored section and reloading. It verified that a newer saved revision rejects a stale gesture. API fixtures confirmed the measurement route retains canvas authorization, opaque sandboxing and a single nonce-bound script. Regular and historical previews remain script-free. Existing tests cover source limits and locking. Stream ownership still needs COL-02.

The first combined browser run exposed a layout shift when the measurement instruction wrapped beside the new frame tools. Moving the readout into the viewport overlay kept the coordinate origin stable. Both the ruler and frame journeys passed on the full rerun.

## CAN-05 structured graphics

The HTTP design fixture covers invalid points and stale layer edits, sibling grouping with stable order, path reopening and closure, personal undo and redo, independent layer IDs on canvas and page copies, page scope denial and atomic enclosure preserving absolute coordinates. The Chromium journey exercises a cancelled stroke, clipping at the frame edge, saved path edits and undo, movement with the owning frame, standalone page graphics, page undo and redo, and enclosing page artwork in a new frame. Lint, type checking, build, 14 Node tests and 13 Chromium journeys passed.

## CAN-06 typography and group layouts

The typography tests verify range formatting across bold and italic runs, escaping markup, HTTPS link validation and removal, grapheme boundaries, block alignment and editing text without losing surrounding styles. The layout tests exercise wrapping, padding and placement after ungrouping. Chromium verifies formatting in the isolated preview, persisting a layout through reload, undoing it, and rejecting stale writes after the selected layer is removed. Lint, type checking, build, 16 Node tests and 14 Chromium journeys passed. The CAN-07 fixtures verify ancestor locks.

## CAN-07 selection and clipboard

The layer fixture verifies document-order reparenting, cycle and cross-page rejection, locked descendants, hide and show, clipboard validation and new copy identities. Chromium covers search, marquee selection, reparenting, browser clipboard access, independent paste, authenticated element links, stale paste into a removed group, and lock enforcement over HTTP. Lint, type checking, build, 17 Node tests and 15 Chromium journeys passed.

## CAN-02 and CAN-08 page and guide reversal

The HTTP fixture verifies preservation of another editor’s page background and guide when undoing, conflicts after same-target changes, guide deletion recovery, identity-preserving frame transfers and reversal of page deletion, duplication and graphics enclosure. Access checks hide archived pages and their frames. Lint, type checking, build, 17 Node tests and 15 Chromium journeys passed.

## COL-02 realtime snapshot

The paused realtime branch passed lint, type checking, build, 17 Node tests and the focused Chromium test `collaborators see committed revisions and reconnect without duplicating a lost acknowledgment`. The test aborted an HTTP response after the server committed, confirmed a single stored frame after retry, and verified missed-state recovery and viewport following in an authorized second session. The viewer could not post a design change or publish editor presence. Full browser regression and fast page-switch reconnect remain open.

## Single-host production package

Local verification for #8 and OPS-01 passed lint, type checking, build, 18 Node tests and 15 Chromium journeys. The added Node fixture holds an authorized event stream open during shutdown and confirms clean stream completion and refusal of new streams. In Docker Compose, Caddy served trusted HTTPS with a test CA, redirected HTTP, protected the secure sign-in cookie and rejected a cross-origin write. A committed canvas was still readable after an application restart and after switching to a backup restored into a different database file. Public DNS, ACME, off-host recovery and production capacity were outside this test.

## M4 product experience and design system

Ran lint, type checking, TypeScript build, 21 Node fixtures and 19 Chromium journeys. The M4 fixtures cover persistence and OS appearance, localized dashboard and editor chrome, starter and deduplicated feedback, gallery copy and withdrawal, typed token aliases and per-frame theme isolation, nested component propagation and detachment, workspace release scope and overrides, custom font and pasted transparent PNG rendering across reload, restricted HTML export, and accepted design guidance with a removed exemplar. The font and image fixtures contain original synthetic artwork. General asset ingestion, automated memory distillation, full accessibility auditing and production verification follow later milestones.

## M6 release gate

The 5 December 2026 review for [#7](https://github.com/Akgithub2028/DesignDesk/issues/7) builds on OPS-03 #74, ADM-01 #73 and ADM-02 #75.

| Check | Observed result |
| --- | --- |
| `npm ci`, `npm run lint`, `npm run typecheck`, and `npm test` | Passed with 50 Node tests. Cases include tenant isolation, permission revocation, signed provider events, read-only support and safe SSO fallback. |
| `CHROMIUM_PATH=/usr/bin/chromium node --test dist/test/browser.test.js` | Passed all 19 tests with synthetic accounts and designs. |
| `npm audit` and `npm audit --omit=dev` | Both reported zero known advisories for the locked dependency set. |
| Runtime notice check | A clean production-only install generated six original package notices. Modifying a copied notice in a disposable install caused verification to fail. |
| Local production Compose package | The rebuilt app became ready and retained first-party, npm and Node.js license files. Anonymous canvas access returned 401, admin and operator diagnostics returned 404, and signup returned 403. Caddy validated the configuration. The Cloud build used the existing optional CA secret to preserve npm TLS verification. |
| Isolated renderer | The network-disabled worker published its heartbeat, produced a 200 × 150 PNG, and retained the first-party license and Debian Chromium and Poppler copyright files. |
| Signed native packages | The desktop fixture accepted a legacy signed install and upgraded it to a package with byte-for-byte license files. The Android debug APK build verified its signature and contained matching license and notice assets. |
| Source and artifact licensing | The owner approved first-party Apache-2.0 after reviewing private provenance. The [license audit](LICENSE_AUDIT.md) records the source and artifact boundaries. |

Public TLS on the launch host, replacement-host recovery, and public artifact release remain in M7.
