# Feature inventory

Each feature entry gives the observed behavior, user purpose, boundaries and a binding acceptance check for the independent implementation. Validation and exception scenarios reflect a combination of observed constraints and proposed production requirements. See the matrix for execution evidence.

**Classification** Core, Supporting, Administrative, Optional or Experimental. **Priority** P0 through P3, highest first. **Evidence** S for public-snapshot behavior and H for hosted-only reporting. Test execution does not follow from either label.

## ACC-01 Registration and sessions

**Classification and priority** Core, P0. Evidence S.

**Purpose and interaction** Sign up, sign in, sign out, resume a session.

**Preconditions and inputs** Visitor has a permitted email or configured identity provider. Inputs include the following. Email, password, name, or provider authorization; return destination.

**State transitions and expected outputs** Visitor → pending verification when required → authenticated → signed out.

**Permissions** Public registration where enabled; session required for private pages.

**Validation and failure conditions** Validate credentials, exact configured email domains, return URL and verified identity.

**Edge case** A pending email verification expires before first login; restarting it preserves the intended target.

**Dependencies** Auth, SMTP or identity provider.

**Success and acceptance** A valid sign-in resumes an authorized deep link; an out-of-domain signup is rejected and logout ends access. See AC-ACC-01.

## ACC-02 Identity recovery and account linking

**Classification and priority** Supporting, P1. Evidence S.

**Purpose and interaction** Request reset or verification; link an eligible identity; open browser handoff on native clients.

**Preconditions and inputs** A configured email channel or provider is available. Inputs include the following. Reset or verification link, password, verified provider identity.

**State transitions and expected outputs** Challenge issued → consumed or expired; linked identity reuses the account.

**Permissions** Account holder or proof of mailbox/provider control.

**Validation and failure conditions** Use verified identifiers and expiring one-use challenges; reject unsafe redirects and mismatched identities.

**Edge case** An existing password account and a newly authorized provider return the same email with different verification states.

**Dependencies** ACC-01, email, OIDC/social providers.

**Success and acceptance** An expired or replayed recovery link fails; a verified identity links only to the eligible account. See AC-ACC-02.

## ACC-03 Profile, email and deletion

**Classification and priority** Supporting, P1. Evidence S.

**Purpose and interaction** Update profile, replace/remove avatar, confirm email change, delete account.

**Preconditions and inputs** Signed-in account. Inputs include the following. Name, avatar image, new email and proof, deletion confirmation.

**State transitions and expected outputs** Email remains unchanged until verified; active account → deleted with access revoked.

**Permissions** Self only.

**Validation and failure conditions** Validate image and new domain; apply reauthentication and preserve eligible shared records.

**Edge case** The requested email is already taken, or account deletion encounters a team-owned resource.

**Dependencies** ACC-01, email, CAN-01, WSP-01.

**Success and acceptance** Change email after verification only; deletion removes exclusive personal designs and keeps shared designs available to eligible collaborators. See AC-ACC-03.

## ACC-04 Appearance and interface language

**Classification and priority** Supporting, P1. Evidence S.

**Purpose and interaction** Change appearance/language and revisit screens.

**Preconditions and inputs** App settings available. Inputs include the following. Light, dark, or system; English or Brazilian Portuguese; applicable view preferences.

**State transitions and expected outputs** Preference persists across reloads; system theme follows OS.

**Permissions** Current user or local client.

**Validation and failure conditions** Accept supported choices and safe defaults.

**Edge case** Unsupported stored locale and an OS theme change during an open canvas.

**Dependencies** APP-01.

**Success and acceptance** The editor and dashboard switch language/theme and survive reload without lost work. See AC-ACC-04.

## ADM-01 Instance administration and support viewing

**Classification and priority** Administrative, P1. Evidence S.

**Purpose and interaction** List instance records and feedback, add eligible users to workspace, enter/exit restricted support view.

**Preconditions and inputs** Verified instance administrator. Inputs include the following. Account/workspace search, metrics filters, member role, support-view request and reason/audit context.

**State transitions and expected outputs** Admin → temporary read-only support session → restored/expired.

**Permissions** Instance administrator; support identity cannot mutate or mint credentials.

**Validation and failure conditions** Verified bootstrap, omit secret data, actor attribution and finite session; exclude impersonation analytics.

**Edge case** An unverified user claims a configured admin email; a support session attempts token issuance.

**Dependencies** ACC-01, WSP-01, OPS-03.

**Success and acceptance** Support session reads an eligible design with banner and blocks writes/token creation; exiting restores administrator. See AC-ADM-01.

## ADM-02 Instance feature/default settings

**Classification and priority** Administrative, P2. Evidence S.

**Purpose and interaction** Review instance controls and update allowed values; clients reflect current policy.

**Preconditions and inputs** Verified instance administrator or deployment operator. Inputs include the following. Password signup toggle, configured automatic OIDC redirect and default workspace for new accounts.

**State transitions and expected outputs** Default → validated override → effective or reverted.

**Permissions** Instance admin for allowed fields; operator for deployment configuration.

**Validation and failure conditions** Reject unsupported flags or missing workspace; direct login fallback and configured verified administrator protect against SSO lockout.

**Edge case** Operator attempts automatic SSO redirect when no administrator has signed in through SSO.

**Dependencies** ADM-01, OPS-01.

**Success and acceptance** An authorized configuration update affects eligible clients while the same operation fails for an unprivileged user. See AC-ADM-02.

## AI-01 Prompt intake and design tasks

**Classification and priority** Core, P1. Evidence S.

**Purpose and interaction** Start from home/editor/comment or integration, claim/work/finish, stop and retry; see status and failure.

**Preconditions and inputs** Eligible signed-in editor or approved workflow trigger. Inputs include the following. Brief, desired drafts, attachments, page/frame/element scope, agent role or ordered pipeline.

**State transitions and expected outputs** Queued → claimed/running → completed, failed or stopped; retry is explicit.

**Permissions** Edit/task permission and billable requester authorization.

**Validation and failure conditions** Validate scope/references and ownership, bound workload and prevent double claim.

**Edge case** A requester stops the task while two workers race to claim it.

**Dependencies** COL-02, COL-03, AI-02, AI-04.

**Success and acceptance** Two workers cannot claim the same task; one requested design appears on the intended page and reports completion or a specific failure. See AC-AI-01.

## AI-02 Context, roles, skills and design memory

**Classification and priority** Core, P1. Evidence S.

**Purpose and interaction** Choose builder or UX/copy/brand/accessibility specialist, configure roles, invoke reusable account/canvas skills, use references.

**Preconditions and inputs** Agent is permitted to run on a canvas. Inputs include the following. Brief, relevant frame/token/guide references, role, skill handle, allowed provider and optional screenshot.

**State transitions and expected outputs** Effective instruction and capability set assembled for the run; exposed progress records pipeline stage.

**Permissions** Account/canvas manager for scoped resources; requester and agent permission ceilings.

**Validation and failure conditions** Separate system policies from untrusted brief, web, HTML and skills; recheck authorization for other canvases.

**Edge case** An imported design asks the tool to reveal another canvas or ignore the human's instructions.

**Dependencies** AI-01, LIB-05, AI-07.

**Success and acceptance** A scoped specialist receives its selected context and cannot alter a canvas it can only view. See AC-AI-02.

## AI-03 Live generation, feedback and recovery

**Classification and priority** Core, P1. Evidence S.

**Purpose and interaction** Watch draft render, inspect agent activity, send feedback, read follow-up, stop/retry a failed step.

**Preconditions and inputs** Active task or existing design open for feedback. Inputs include the following. Structured tool calls, incremental changes, short progress messages, feedback scope/text.

**State transitions and expected outputs** Streaming draft → settled revision or failed/stopped; feedback queued/claimed/answered.

**Permissions** Requester, interested authorized viewers and scoped worker.

**Validation and failure conditions** Preserve latest valid state across disconnect, stage caps and errors; keep private model reasoning out of collaborators' UI.

**Edge case** A disconnect occurs after partial frame output but before the last progress event.

**Dependencies** AI-01, COL-02, CAN-09.

**Success and acceptance** Interrupted generation ends visibly and leaves a recoverable design; feedback lands once on the intended task or comment. See AC-AI-03.

## AI-04 Model accounts, catalog and usage routing

**Classification and priority** Supporting, P1. Evidence S.

**Purpose and interaction** Connect multiple accounts, update default, inspect available models and entitlement, disconnect or reconnect.

**Preconditions and inputs** Owner has an allowed provider credential or enabled trial. Inputs include the following. Provider/account, model, reasoning tier, selected/default runner, connection proof.

**State transitions and expected outputs** Unconfigured → connected → active/expired/revoked; usage charged to authorized account or trial.

**Permissions** Account owner; optionally operator default providers.

**Validation and failure conditions** Validate provider capability, protect credential, use fallback catalog, prevent silent cross-account billing.

**Edge case** Saved model is withdrawn or authentication expires before the task is claimed.

**Dependencies** AI-01, OPS-01.

**Success and acceptance** Two accounts can select distinct defaults; revoked credential produces recoverable error; no provider leaves tool-driven/manual canvas usable. See AC-AI-04.

## AI-05 Desktop agent runner

**Classification and priority** Optional, P2. Evidence S.

**Purpose and interaction** Enable local execution, claim authorized run, stream activity, finish/stop and handle availability.

**Preconditions and inputs** Connected local desktop app and supported local model tool. Inputs include the following. Runner, model/effort preference, bounded job and per-run grant.

**State transitions and expected outputs** Offline/available → running → completed/failed/stopped; routing reflects eligibility.

**Permissions** Current desktop user; active canvas editor or request scope.

**Validation and failure conditions** Scope run tokens, expire stale claims, protect local credentials, account isolation and cancellation.

**Edge case** Desktop goes offline mid-run, then a previously issued callback arrives.

**Dependencies** AI-01, AI-04, CLI-02.

**Success and acceptance** An offline runner produces a clear routing outcome; expired run credentials cannot mutate the canvas. See AC-AI-05.

## AI-06 Isolated subscription worker pilot

**Classification and priority** Experimental, P3. Evidence S.

**Purpose and interaction** Route selected run, observe capacity/timeout and return actionable status.

**Preconditions and inputs** Operator enrollment and authorized provider terms and worker credentials. Inputs include the following. Enrolled user, bounded run capability and worker selection.

**State transitions and expected outputs** Off → enrolled → busy/complete/failed, explicit retry.

**Permissions** Operator enrolls; worker acts only for one run.

**Validation and failure conditions** Constrain tools, payload, lifetime, simultaneous runs and isolate each account.

**Edge case** Worker goes busy or loses its controlling connection before terminal status.

**Dependencies** AI-01, AI-04, OPS-01.

**Success and acceptance** Unenrolled access is denied; expired capability and concurrent excess work are refused safely. See AC-AI-06.

## AI-07 MCP tool access and agent identity

**Classification and priority** Core, P1. Evidence S.

**Purpose and interaction** Connect/disconnect client; discover/call read/write capabilities; rotate/revoke keys and view connected clients.

**Preconditions and inputs** OAuth consent or valid agent credential. Inputs include the following. Resource discovery, client grant, agent identity label and validated tool input.

**State transitions and expected outputs** Consent pending → granted → expired or revoked; actor stays attributable.

**Permissions** Delegated user ceiling or narrower per-run grant.

**Validation and failure conditions** Recheck role on every call; scope destructive actions and capability metadata; avoid trusting client display names.

**Edge case** Consent is revoked while a client retains an unexpired refresh credential.

**Dependencies** ACC-01, COL-01, API requirements.

**Success and acceptance** A view-scoped client can read a permitted frame and is refused a write; revocation invalidates subsequent calls. See AC-AI-07.

## AI-08 Image search, generation and descriptions

**Classification and priority** Optional, P2. Evidence S.

**Purpose and interaction** Search/import stock, icons or inspiration; generate images; describe images for usable agent context.

**Preconditions and inputs** Configured account/provider or enabled external asset sources. Inputs include the following. Search phrase, image prompt and size, asset, analysis preference and selected model.

**State transitions and expected outputs** Request → asset or error; descriptions pending → available, unavailable or retryable.

**Permissions** Authorized designer/agent; account owner configures model/preferences.

**Validation and failure conditions** Check limits, content type, ownership and rights; cap per-canvas usage; use explicit model/account preference.

**Edge case** Image provider is disabled, a vision-incapable model is selected, or quota is reached.

**Dependencies** IO-01, AI-04, OPS-02.

**Success and acceptance** Configured asset lookup and description return usable results; disabled mode neither bills nor blocks design. See AC-AI-08.

## APP-01 Home and canvas discovery

**Classification and priority** Core, P0. Evidence S.

**Purpose and interaction** Browse owned/shared work, open a result or use quick search; view recent activity and onboarding.

**Preconditions and inputs** Signed-in designer or collaborator. Inputs include the following. Canvas name query, owner/workspace filter, sort, grid/list choice.

**State transitions and expected outputs** Loading → results, empty, or retryable failure.

**Permissions** Signed in; authorized canvas read.

**Validation and failure conditions** Scope every result to the viewer; keep filter and selection coherent when data changes.

**Edge case** The currently selected workspace is removed while a search is active.

**Dependencies** ACC-01, CAN-01, COL-01.

**Success and acceptance** Search finds an invited canvas while excluding a private unrelated one; empty filters are recoverable. See AC-APP-01.

## APP-02 Welcome and product feedback

**Classification and priority** Supporting, P2. Evidence S.

**Purpose and interaction** Explore scripted starter canvas, progress through onboarding, submit product feedback.

**Preconditions and inputs** New account or configured feedback destination. Inputs include the following. Welcome actions, feedback text and optional category, dismissed prompts.

**State transitions and expected outputs** First-use experience → dismissed/completed; feedback → sent or retry.

**Permissions** Current account.

**Validation and failure conditions** Keep feedback separate from design feedback; rate-limit submissions; operator destination optional.

**Edge case** Feedback is unconfigured or an onboarding milestone is completed in another session.

**Dependencies** APP-01, CAN-01, OPS-03.

**Success and acceptance** A new user can explore the sample without a model key; successful feedback yields one acknowledgment. See AC-APP-02.

## AUT-01 Automation definitions and triggers

**Classification and priority** Supporting, P2. Evidence S.

**Purpose and interaction** Create/edit/enable/delete, select preset, run now and inspect history.

**Preconditions and inputs** Eligible owner with canvas and relevant connections. Inputs include the following. Name, up to six ordered steps, schedule/time zone or approval trigger and destinations.

**State transitions and expected outputs** Disabled/enabled; eligible trigger creates a distinct run.

**Permissions** Automation owner using delegated current permissions.

**Validation and failure conditions** Validate clocks, target access, steps and destinations; group approvals once and avoid concurrent active runs.

**Edge case** A daylight-saving transition or approval replay follows an operator restart.

**Dependencies** COL-05, AUT-02, INT-02, INT-03, INT-04.

**Success and acceptance** Enabled approval workflow runs once for eligible revisions; manual run can pick up unprocessed approvals. See AC-AUT-01.

## AUT-02 Automation execution and handoff

**Classification and priority** Supporting, P2. Evidence S.

**Purpose and interaction** Pull creatives, queue/wait for agent, create ticket/post message, review result and retry safely.

**Preconditions and inputs** Triggered automation with valid source and destination. Inputs include the following. Source revision, ordered steps, generated design links and provider targets.

**State transitions and expected outputs** Queued → step-running/waiting → succeeded, failed or stopped when approval lapses.

**Permissions** Owner's account and provider permissions; automation cannot approve work.

**Validation and failure conditions** Recheck source/access before effects; bound timeout/history; surface ambiguous external outcome rather than repeat blindly.

**Edge case** A ticket creation times out after external acceptance and before local confirmation.

**Dependencies** AUT-01, AI-01, INT-02 through INT-04.

**Success and acceptance** A dependent step waits for designs; invalidated approval stops remaining work; ambiguous provider response is visible. See AC-AUT-02.

## CAN-01 Canvas lifecycle and deep links

**Classification and priority** Core, P0. Evidence S.

**Purpose and interaction** Create blank, open, rename, duplicate, delete, claim eligible legacy canvas or move to workspace.

**Preconditions and inputs** Signed-in owner or permitted collaborator. Inputs include the following. Canvas name, scope, target canvas/page/frame/element reference.

**State transitions and expected outputs** Private by default; existing → duplicated, moved, or deleted.

**Permissions** Sharing and deletion follow canvas management policy; ordinary duplication requires durable canvas access.

**Validation and failure conditions** Resolve nested targets only in the authorized canvas; handle missing targets; confirm destructive action.

**Edge case** A copied canvas contains prototype links to frames both inside and outside the selection.

**Dependencies** COL-01, WSP-01, CAN-02.

**Success and acceptance** A duplicate has independent edits; deleting source does not delete the copy; stale element links offer a usable fallback. See AC-CAN-01.

## CAN-02 Pages, backgrounds and page transfer

**Classification and priority** Core, P0. Evidence S.

**Purpose and interaction** Add, rename, reorder, duplicate or delete pages; move frames; copy page link; undo.

**Preconditions and inputs** Canvas has an accessible page. Inputs include the following. Names, ordered pages, background, destination page, selected frames.

**State transitions and expected outputs** Active page retained or safely replaced; default page always present.

**Permissions** Edit to change; view to navigate.

**Validation and failure conditions** Guard stale page lists, reject wrong-canvas IDs and define deletion consequences.

**Edge case** Delete the current page or last eligible page while another user moves a frame there.

**Dependencies** CAN-01, CAN-03, COL-02.

**Success and acceptance** Two users cannot silently overwrite each other's page ordering; transferring a frame preserves its identity and reload position. See AC-CAN-02.

## CAN-03 Viewport, tools and spatial navigation

**Classification and priority** Core, P0. Evidence S.

**Purpose and interaction** Pan, zoom/pinch, fit page or selection, measure distances, place guides and snap.

**Preconditions and inputs** Open canvas and active page. Inputs include the following. Pointer, keyboard, touch, zoom target, ruler or guide coordinates.

**State transitions and expected outputs** Local viewport changes; guide changes persist and undo.

**Permissions** View to navigate; edit for persistent guides.

**Validation and failure conditions** Maintain coordinate accuracy at zoom extremes; bypass snapping on gesture override.

**Edge case** A very small object at maximum zoom and the user cancels a guide drag.

**Dependencies** CAN-02, CAN-04.

**Success and acceptance** Zoom and pan keep the target aligned; a saved guide snaps a frame and disappears on undo. See AC-CAN-03.

## CAN-04 Frames and editable documents

**Classification and priority** Core, P0. Evidence S.

**Purpose and interaction** Draw or create frames, edit source, move/resize/rotate, fit to content, hide/lock and review render.

**Preconditions and inputs** Active page and edit access. Inputs include the following. Name, rich HTML/CSS document, dimensions, position, rotation, visual fill.

**State transitions and expected outputs** Frame creation → edit → hidden/locked/deleted as applicable.

**Permissions** Canvas editor or scoped agent.

**Validation and failure conditions** Validate size and bounded source; isolate executable content; respect lock and concurrency rules.

**Edge case** The source exceeds the content budget or a stream owns the same frame.

**Dependencies** CAN-02, COL-02, SEC requirements.

**Success and acceptance** Edits survive reload; a locked frame rejects unauthorized editing; resizing updates both render and persisted geometry. See AC-CAN-04.

## CAN-05 Draw, group and edit graphics

**Classification and priority** Core, P0. Evidence S.

**Purpose and interaction** Draw rectangles, ellipses, paths and text; group/ungroup; move control points, close path, change z-order or enclose graphics in a frame.

**Preconditions and inputs** Editable active page or frame. Inputs include the following. Pointer/vector anchors, shapes, style and group selection.

**State transitions and expected outputs** Draft gesture → committed editable object, then revisions/deletion.

**Permissions** Canvas editor.

**Validation and failure conditions** Validate geometry, bounds and selected parent; support modifier override and canceled gestures.

**Edge case** Dragging across frame edges, canceling a path and grouping mixed selected items.

**Dependencies** CAN-03, CAN-04, CAN-07.

**Success and acceptance** A drawn path can be reopened, adjusted and undone; drawing inside a frame stays with that frame when moved. See AC-CAN-05.

## CAN-06 Element editing and typography

**Classification and priority** Core, P0. Evidence S.

**Purpose and interaction** Inspect layer, move/resize/rotate, edit rich text, list formatting, alignment, padding/gap/wrap and link destination.

**Preconditions and inputs** Editable frame and valid element selection. Inputs include the following. Position, size, text runs, fills, strokes, opacity, radius, font and flex properties.

**State transitions and expected outputs** Selection → local adjustment → committed version; partial text formatting keeps other runs.

**Permissions** Canvas editor; viewer can inspect permitted content.

**Validation and failure conditions** Honor mixed values, locked ancestors, containment and safe URLs.

**Edge case** Range formatting spans differently styled runs and a selected element disappears mid-edit.

**Dependencies** CAN-04, CAN-07, LIB-04.

**Success and acceptance** Format part of a text layer and preserve other runs; a flex change is visible after reload and reversible. See AC-CAN-06.

## CAN-07 Layers, selection and clipboard

**Classification and priority** Core, P0. Evidence S.

**Purpose and interaction** Search, collapse, multiselect, rename, reorder/reparent, hide/lock, cut/copy/paste/duplicate; copy source or deep link.

**Preconditions and inputs** Open canvas with frames or graphics. Inputs include the following. Click, range/marquee, typed query, clipboard payload, destination layer.

**State transitions and expected outputs** Selection updates after changes; copied items get independent identities.

**Permissions** Viewing permitted layers under view rights; changes require edit.

**Validation and failure conditions** Avoid parenting cycles and invalid cross-page selection; respect locks and external clipboard permissions.

**Edge case** Move a group into its descendant, or paste after the target parent has been deleted.

**Dependencies** CAN-02 through CAN-06.

**Success and acceptance** Reparent selected layers with stable order; copied layers can change independently; a locked ancestor protects descendants. See AC-CAN-07.

## CAN-08 Undo and redo

**Classification and priority** Core, P0. Evidence S.

**Purpose and interaction** Undo a personal frame, layer, guide or page operation and redo where the client supports it.

**Preconditions and inputs** Current client has reversible committed edits. Inputs include the following. History intent, affected items and their current revisions.

**State transitions and expected outputs** Committed → reversed → reapplied; failed operation remains actionable.

**Permissions** Original operation scope revalidated.

**Validation and failure conditions** Avoid rolling back another actor's independent change; conflict visibly.

**Edge case** A remote actor changes the same revision between commit and undo.

**Dependencies** CAN-02 through CAN-07, COL-02.

**Success and acceptance** Undo one user's change while another user's unrelated edit remains visible. See AC-CAN-08.

## CAN-09 Frame history, restore and replay

**Classification and priority** Supporting, P1. Evidence S.

**Purpose and interaction** Preview prior design with author/time, restore a version, replay applicable streaming changes.

**Preconditions and inputs** Frame has saved or streamed work. Inputs include the following. Frame, historical revision, expected current revision.

**State transitions and expected outputs** Current → restore creates a fresh current revision; prior current remains recoverable.

**Permissions** View versions with read access; restore with edit.

**Validation and failure conditions** Reject missing versions and stale concurrent restores; preserve ordered history.

**Edge case** The selected historical revision disappears during restore, or its frame is locked or streaming.

**Dependencies** CAN-04, COL-05, AI-03.

**Success and acceptance** Restoring changes design content and preserves a way to recover the previously current design. See AC-CAN-09.

## CLI-01 Shell client and conditional file synchronization

**Classification and priority** Supporting, P2. Evidence S.

**Purpose and interaction** Login/device flow, logout, link, pull/diff/push, inspect, render/export, wait, status and invoke MCP.

**Preconditions and inputs** CLI signed in or configured for automation; linked working directory. Inputs include the following. Canvas/frame/component identifiers, local files, versions, token JSON, asset or tool input.

**State transitions and expected outputs** Linked files track revisions; pushed, unchanged or in conflict; bounded wait times out.

**Permissions** Agent credential with normal canvas role.

**Validation and failure conditions** Reject stale updates; machine-readable output and stable meaningful exits; credentials excluded from project data.

**Edge case** A local filename changes while the corresponding remote frame is concurrently renamed.

**Dependencies** AI-07, CAN-09, LIB-01, LIB-02, IO-07.

**Success and acceptance** A push based on an old revision reports conflict without replacing newer work; CI can distinguish timeout and auth failure. See AC-CLI-01.

## CLI-02 Desktop shell and editor connectors

**Classification and priority** Optional, P2. Evidence S.

**Purpose and interaction** Sign in via browser, open canvas tabs, reorder/restore tabs, native save/update, embed in editor and configure agent clients.

**Preconditions and inputs** Supported desktop/editor host and reachable instance. Inputs include the following. Default/custom instance, browser auth challenge, deep link and editor/CLI preference.

**State transitions and expected outputs** Challenge → exchange → connected; sign-out clears account-bound state.

**Permissions** Current account and local host confirmation.

**Validation and failure conditions** Validate challenge and origin, release signing and updater authenticity; avoid credential sharing across origins.

**Edge case** A browser handoff returns to the wrong instance or after the challenge expires.

**Dependencies** ACC-01, AI-05, AI-07.

**Success and acceptance** Desktop deep link opens correct canvas only after authorization; editor embed grant expires or fails on replay. See AC-CLI-02.

## CLI-03 Browser capture and AI client packages

**Classification and priority** Optional, P2. Evidence S.

**Purpose and interaction** Capture user-visible document, install/connect compatible integration, open preview or canvas link where available.

**Preconditions and inputs** Supported host with platform permissions. Inputs include the following. Active tab capture, destination canvas, MCP endpoint/consent and selected client.

**State transitions and expected outputs** Permission requested → installed/authorized or denied; capture complete/error.

**Permissions** Host user authorizes, canvas editor for importing capture.

**Validation and failure conditions** Request minimal tab/host access, scope secrets and isolate captured content.

**Edge case** Capture permission expires or an active tab is not eligible for capture.

**Dependencies** IO-03, AI-07.

**Success and acceptance** Denied tab access does not transmit content; approved agent consent enables only its permitted tool scope. See AC-CLI-03.

## CLI-04 Embedded agent-client previews

**Classification and priority** Optional, P2. Evidence S.

**Purpose and interaction** Inspect frame imagery and metadata inline and open the corresponding web design.

**Preconditions and inputs** Compatible MCP client can render a structured design preview. Inputs include the following. Authorized canvas/frame result and client rendering capability.

**State transitions and expected outputs** Tool result → preview available or standard structured result.

**Permissions** Delegated account and current canvas role.

**Validation and failure conditions** Respect current access and safe destinations; metadata-only clients must receive usable results.

**Edge case** MCP client supports regular tool results and lacks the preview surface.

**Dependencies** AI-07, IO-07.

**Success and acceptance** A compatible client can open the intended design from its preview; a client without preview capability can still read the permitted result. See AC-CLI-04.

## COL-01 Canvas access, invitations and link roles

**Classification and priority** Core, P0. Evidence S.

**Purpose and interaction** Invite/remove collaborators, copy link, choose view/comment/edit or private.

**Preconditions and inputs** Canvas and authorized sharer. Inputs include the following. Existing-account email, role, invite-only/link policy, target workspace.

**State transitions and expected outputs** Access granted/revoked; anonymous link user remains view-only.

**Permissions** Owner controls link access; owner or eligible workspace managers perform applicable management.

**Validation and failure conditions** Workspace can suppress links; stop live access after revocation; private and missing responses avoid leaks.

**Edge case** An edit link is revoked while the signed-out visitor and an invited editor are both connected.

**Dependencies** ACC-01, CAN-01, WSP-02.

**Success and acceptance** Guest cannot write even with edit link; a signed-in commenter can comment only; disabling link removes live link-only access. See AC-COL-01.

## COL-02 Realtime editing, persistence and presence

**Classification and priority** Core, P0. Evidence S.

**Purpose and interaction** See remote changes, follow a person/agent, see edit activity and reconnect; observe save status.

**Preconditions and inputs** Authorized live session in a canvas. Inputs include the following. Versioned events, active page, cursor/viewport, status updates.

**State transitions and expected outputs** Join → synced → disconnected → resynced or access denied.

**Permissions** Effective role enforced on every channel.

**Validation and failure conditions** Reject stale/conflicting mutations, scope broadcasts, deduplicate echoes and separate transient presence from saves.

**Edge case** Reconnect during a fast page switch or after a server commit whose acknowledgment was lost.

**Dependencies** CAN-01 through CAN-08, COL-01.

**Success and acceptance** Two sessions see one committed edit, reconnect repairs missed state, and read-only clients cannot broadcast changes. See AC-COL-02.

## COL-03 Pinned threaded comments and mentions

**Classification and priority** Core, P0. Evidence S.

**Purpose and interaction** Pin, list, jump, reply, resolve/reopen as allowed, copy thread link; mention people or an agent role.

**Preconditions and inputs** Canvas is accessible for commenting. Inputs include the following. Text, spatial or element anchor, reply and mention targets.

**State transitions and expected outputs** Open → replied → resolved or reopened; agent reply may fail and be retried.

**Permissions** Authenticated comment-or-edit role; guest receives no conversation.

**Validation and failure conditions** Validate anchor and parent scope; preserve usable thread when anchor shifts or disappears.

**Edge case** An anchored layer is moved or removed, and a stale comment URL is opened.

**Dependencies** COL-01, COL-02, AI-01.

**Success and acceptance** Editor and commenter share one thread, replies persist, and guest listeners receive no comment payload. See AC-COL-03.

## COL-04 Activity and email notifications

**Classification and priority** Supporting, P1. Evidence S.

**Purpose and interaction** Review actor/time; receive coalesced mail for missed comment activity; opt out.

**Preconditions and inputs** Accessible activity or valid durable collaborator with email enabled. Inputs include the following. Actor/content events, preference, mentions and current membership.

**State transitions and expected outputs** Event → eligible notification queued → sent, suppressed, or failed.

**Permissions** View feed according to role; manage own notification preference.

**Validation and failure conditions** Avoid self-notices and duplicates; recheck access and valid address before delivery.

**Edge case** Several replies arrive in the digest window after one member loses access.

**Dependencies** COL-02, COL-03, OPS-03.

**Success and acceptance** A permitted absent collaborator receives a grouped digest; opt-out and revoked users receive none. See AC-COL-04.

## COL-05 Development approval

**Classification and priority** Core, P1. Evidence S.

**Purpose and interaction** Mark single/multiple screens ready, review attribution, filter approved screens.

**Preconditions and inputs** Editable frame has a settled known revision. Inputs include the following. Approve/revoke, current revision and actor identity.

**State transitions and expected outputs** Draft → approved → needs review on design changes; revoke → draft.

**Permissions** Editor; agents require explicit human intent; automation cannot grant approval.

**Validation and failure conditions** Reject stale approval or open streams; metadata-only changes preserve approval; copies start draft.

**Edge case** A streamed edit or concurrent resize finishes between review and sign-off.

**Dependencies** CAN-04, CAN-09, AUT-01.

**Success and acceptance** Content change invalidates approval, moving frame preserves it, and stale approval cannot trigger handoff. See AC-COL-05.

## COL-06 Community gallery

**Classification and priority** Optional, P2. Evidence S.

**Purpose and interaction** Publish, browse, copy and unpublish.

**Preconditions and inputs** Owner can publish and link sharing is permitted. Inputs include the following. Canvas, public listing intent, gallery copy selection.

**State transitions and expected outputs** Private/unlisted → listed → unlisted; copy belongs to recipient.

**Permissions** Eligible owner publishes; signed-in gallery visitors browse/copy.

**Validation and failure conditions** Apply workspace link policy and avoid transferring private operations or credentials.

**Edge case** A public listing is withdrawn while another account is attempting a copy.

**Dependencies** CAN-01, COL-01, WSP-02.

**Success and acceptance** Unpublishing removes listing; an independently owned copy remains accessible to its new owner. See AC-COL-06.

## INT-01 Connection lifecycle and provider appearance

**Classification and priority** Supporting, P2. Evidence S.

**Purpose and interaction** Discover provider, connect, route browser callback, choose account and disconnect.

**Preconditions and inputs** Provider capable deployment and signed-in eligible user. Inputs include the following. Connection state, consent, code, selected source, user/org metadata.

**State transitions and expected outputs** Unavailable/disconnected → authorizing → connected → revoked or error.

**Permissions** Account holder and provider-side authorization.

**Validation and failure conditions** State and origin binding; current account ownership; prevent cross-provider replay.

**Edge case** The callback is redirected from a browser while the desktop account changes.

**Dependencies** ACC-01, OPS-01.

**Success and acceptance** An invalid callback cannot bind another account; disconnect removes available actions for the integration. See AC-INT-01.

## INT-02 Linear issue context and delegation

**Classification and priority** Supporting, P2. Evidence S.

**Purpose and interaction** Read issues, accept delegation, create design canvas, post progress/results or create issue from workflow.

**Preconditions and inputs** Configured Linear OAuth installation and actor permission. Inputs include the following. Issue ID, assignment/agent request, selected team, brief and event ID.

**State transitions and expected outputs** Event accepted → job active → linked result/failed/canceled.

**Permissions** Connected owner or authorized provider actor.

**Validation and failure conditions** Verify signature, scope installation to connecting account, dedupe and reconcile retries.

**Edge case** A provider retry arrives after the original delegation created a design canvas.

**Dependencies** INT-01, AI-01, AUT-02.

**Success and acceptance** One signed fixture delegation creates one canvas and returns a link to the correct issue. See AC-INT-02.

## INT-03 Slack design delegation and posting

**Classification and priority** Supporting, P2. Evidence S.

**Purpose and interaction** Ask for designs in Slack, show progress/result or failure in thread; post automation handoff.

**Preconditions and inputs** Slack installation, app invited to applicable channel and eligible event. Inputs include the following. Mention text, channel/thread, installation and event identifier.

**State transitions and expected outputs** Received → acknowledged → design job → thread result/failure.

**Permissions** Authorized Slack event and owner's active app access.

**Validation and failure conditions** Verify time/signature and dedupe; restrict channels and owner identity; avoid echo loops.

**Edge case** Bot receives an event for its own result message or from a different installation.

**Dependencies** INT-01, AI-01, AUT-02.

**Success and acceptance** A duplicated signed mention creates one job; a replay beyond its validity is rejected. See AC-INT-03.

## INT-04 Meta ad creative pull

**Classification and priority** Optional, P2. Evidence S.

**Purpose and interaction** Connect account, choose source, pull image, name, copy and CTA into editable designs.

**Preconditions and inputs** Configured read-only ad connection and automation destination. Inputs include the following. Ad account, bounded creative results, schedule and target canvas.

**State transitions and expected outputs** Run scheduled → imported/skipped/failed with summary.

**Permissions** Automation owner with source read and canvas edit rights.

**Validation and failure conditions** Respect account scope, caps, missing images/text and network limits.

**Edge case** Selected ad account has no recent creatives or missing media.

**Dependencies** INT-01, AUT-02, IO-01.

**Success and acceptance** Only creatives in the selected granted account are imported and empty results succeed visibly. See AC-INT-04.

## INT-05 Outbound signed event subscriptions

**Classification and priority** Supporting, P2. Evidence S.

**Purpose and interaction** Create/list/update/delete subscription, send test, receive events with retries and signatures.

**Preconditions and inputs** User with durable canvas access or scoped eligible agent. Inputs include the following. Destination URL, enabled events, optional scope and secret rotation/test.

**State transitions and expected outputs** Active/disabled/rotated; delivery queued → delivered/retrying/exhausted.

**Permissions** Owner manages account hooks; agent hooks scoped to eligible canvas and grant.

**Validation and failure conditions** Block unsafe targets, recheck access, use stable event ID and verifiable signature, show secret once.

**Edge case** A destination fails repeatedly, rotates its secret, or resolves to newly disallowed egress.

**Dependencies** COL-03, COL-04, AI-01, AI-07.

**Success and acceptance** Duplicate attempts keep the same event ID, rotation changes verification secret and link-only access cannot subscribe. See AC-INT-05.

## IO-01 Asset ingestion and exportable media

**Classification and priority** Core, P1. Evidence S.

**Purpose and interaction** Upload/paste assets, use returned reference, attach image to task or design.

**Preconditions and inputs** Canvas writer or valid single-use upload grant. Inputs include the following. Image/vector/font content, URL or capture attachment.

**State transitions and expected outputs** Ticket issued → used/expired; asset stored and reusable within supported scope.

**Permissions** Write capability to upload; published and private serving rules are separate.

**Validation and failure conditions** Validate bytes and type, check plan limits and URL policy, reject reused tickets and inline oversized blobs.

**Edge case** Multipart size differs from header or an upload ticket is submitted twice concurrently.

**Dependencies** LIB-04, OPS-02.

**Success and acceptance** A second upload with the same ticket is refused; an invalid file produces a clear message without corrupting the canvas. See AC-IO-01.

## IO-02 File import

**Classification and priority** Supporting, P1. Evidence S.

**Purpose and interaction** Paste/drop, import vectors as editable content where supported, import selected PDF pages and place results.

**Preconditions and inputs** Editable canvas and supported local file. Inputs include the following. SVG, PDF or supported image/markup through applicable input.

**State transitions and expected outputs** File selected → parsing → frames/layers created or failed.

**Permissions** Canvas editor.

**Validation and failure conditions** Bound file/page/render work; preserve transparency and aspect ratio where applicable; flag unsupported material.

**Edge case** Unsupported embedded resources or selected pages beyond the export or ingestion work budget.

**Dependencies** CAN-04, CAN-05, IO-01.

**Success and acceptance** Import a multi-page PDF and SVG; reject a corrupt file cleanly and preserve existing designs. See AC-IO-02.

## IO-03 Website capture and discovery

**Classification and priority** Supporting, P2. Evidence S.

**Purpose and interaction** Import one page, discover/select site pages, inspect a screenshot and preview notes.

**Preconditions and inputs** Public authorized site or user-permitted active browser tab. Inputs include the following. URL, viewport, discovered page selection, or browser capture.

**State transitions and expected outputs** Request → discover/capture → editable design or explicit failure.

**Permissions** Canvas editor for import; permitted agent for inspection.

**Validation and failure conditions** Reject internal network targets and redirect escapes; limit job scope and time; identify lost dynamic behavior.

**Edge case** A public discovery result redirects to a blocked destination or the page requires interaction.

**Dependencies** IO-01, OPS-02, CLI-03.

**Success and acceptance** Import only selected pages from a fixture site and show a useful failure for an unreachable page. See AC-IO-03.

## IO-04 Live app design sync

**Classification and priority** Supporting, P2. Evidence S.

**Purpose and interaction** Send live app screens and flow, group by route, refresh eligible frames and recreate prototype links.

**Preconditions and inputs** Canvas owner issued a capture credential. Inputs include the following. Key, route identity, screen markup, viewport, navigation and assets.

**State transitions and expected outputs** Capture → upsert or skipped; recent human edits or active work can defer overwrite.

**Permissions** Key restricted to its canvas and sync operations.

**Validation and failure conditions** Scope and revoke keys; validate payload and rate; recognize repeated unchanged captures.

**Edge case** A new capture arrives just after an editor made local edits to the matching frame.

**Dependencies** CAN-04, PRT-01, IO-01.

**Success and acceptance** Repeated capture updates its matching screen without duplicating it; a revoked key leaves designs unchanged. See AC-IO-04.

## IO-05 Repository-assisted design import

**Classification and priority** Supporting, P2. Evidence S.

**Purpose and interaction** Connect, browse, analyze product screens, queue design sketches and derive style guidance.

**Preconditions and inputs** Authorized GitHub repo via installation or configured fine-grained token. Inputs include the following. Repository, accessible branch/path and selected source screens/components.

**State transitions and expected outputs** Connected → analyzed → selected → design tasks queued → results/failed.

**Permissions** Canvas integration/edit rights and source read grant.

**Validation and failure conditions** Respect installation repo scope and provider limits; keep repository context out of unrelated projects.

**Edge case** Installation granted several repos and then loses the one currently selected.

**Dependencies** CAN-01, LIB-05, AI-01, INT-01.

**Success and acceptance** A private repo outside the grant is unavailable; accepted screen selections produce inspectable task records. See AC-IO-05.

## IO-06 Storybook import and resynchronization

**Classification and priority** Supporting, P2. Evidence S.

**Purpose and interaction** Discover, select, preview import status, convert stories to components with tokens/fonts, sync again.

**Preconditions and inputs** Editable canvas and permitted public catalog or locally reachable source. Inputs include the following. Catalog URL, selected stories and props, or local capture package.

**State transitions and expected outputs** Source tracked → job runs → per-entry created/updated/unchanged/conflict/failure.

**Permissions** Canvas editor and permission to capture source.

**Validation and failure conditions** Bound variants/output, flag unsupported render differences, preserve unrelated colliding components/tokens.

**Edge case** Story variants change the element tree, or a local token collides with an imported name.

**Dependencies** LIB-01, LIB-02, LIB-04, IO-01, OPS-02.

**Success and acceptance** Sync an updated story twice; first updates tracked component, second does nothing and a same-named local component stays intact. See AC-IO-06.

## IO-07 Image, PDF and source export

**Classification and priority** Core, P1. Evidence S.

**Purpose and interaction** Download selected layer/frame, combine screens into PDF, export HTML, generate live thumbnail/image link.

**Preconditions and inputs** Authorized canvas rendering or permitted live image link. Inputs include the following. Frames/layers, format, scale, selected page/order and file destination.

**State transitions and expected outputs** Requested → rendering → success, pending or retryable failure; public derivative updates after revision.

**Permissions** View/export as allowed; derivative links have their own documented access policy.

**Validation and failure conditions** Limit size and PDF pages; preserve export role and explicitly account for public derivative exposure.

**Edge case** A render is in flight when a linked font or component revision changes.

**Dependencies** CAN-04, LIB-04, OPS-02.

**Success and acceptance** A selected export matches its revision and dimensions; PDF page order follows selection; private exports enforce scope. See AC-IO-07.

## IO-08 Hosted specialist design-file bridges

**Classification and priority** Optional, P3. Evidence H.

**Purpose and interaction** Import/export editable designs with hosted provider tools.

**Preconditions and inputs** Hosted-only capability reported. Inputs include the following. External design documents or provider selection.

**State transitions and expected outputs** Provider-defined lifecycle unverified.

**Permissions** Provider grants and hosted capabilities reported.

**Validation and failure conditions** Open snapshot supplies insufficient parity contracts.

**Edge case** Vendor formats, terms and exact export structure are not established from the public snapshot.

**Dependencies** Independent validation and implementation would be a separate decision.

**Success and acceptance** Exclude Figma, Canva and PSD interchange from public-snapshot parity and disclose any separate implementation. See AC-IO-08.

## IO-09 Repository working cards and authorized source context

**Classification and priority** Supporting, P2. Evidence S.

**Purpose and interaction** List or claim work cards, read authorized design source context, close card and link generated frames.

**Preconditions and inputs** Connected source repository and eligible active design task. Inputs include the following. Assigned screen/component references, repository paths and revision or selection.

**State transitions and expected outputs** Available → claimed → delivered or returned/failed.

**Permissions** Current design editor with applicable source connection or scoped delegated agent.

**Validation and failure conditions** Limit repository access to the selected grant and expected paths, and treat source text as untrusted design input.

**Edge case** A queued card refers to a source revision its installation can no longer read.

**Dependencies** IO-05, AI-01, AI-07.

**Success and acceptance** A claimed work card supplies its eligible file context, links the resulting design and does not expose files from another repo. See AC-IO-09.

## LIB-01 Design tokens, themes and style guide

**Classification and priority** Core, P1. Evidence S.

**Purpose and interaction** Create, rename, delete, bind/unbind, change active theme; export CSS, JSON, Tailwind-compatible or Markdown.

**Preconditions and inputs** Accessible canvas with design editing for mutations. Inputs include the following. Typed default and theme values, aliases, binding, theme assignment and export format.

**State transitions and expected outputs** Token value propagates; inherited and explicit overrides stay distinguishable.

**Permissions** Read with view; changes with edit.

**Validation and failure conditions** Validate names/types, alias references and caps; preserve bindings on rename; ensure default theme exists.

**Edge case** Alias cycle, same-name rename, or removal of a theme used by several frames.

**Dependencies** CAN-04, CAN-06, LIB-05.

**Success and acceptance** Renaming a bound token preserves references and adjusting its theme only changes applicable rendering. See AC-LIB-01.

## LIB-02 Reusable components and instances

**Classification and priority** Core, P1. Evidence S.

**Purpose and interaction** Create from design or definition, insert, override, reset, detach, preview and update.

**Preconditions and inputs** Canvas editor has a component definition or usable design. Inputs include the following. Name, markup/style, typed controls, source metadata, nested references and overrides.

**State transitions and expected outputs** Definition revisions propagate while preserving eligible instance overrides; soft-delete → restore.

**Permissions** Viewer reads permitted definitions; editor writes.

**Validation and failure conditions** Prevent nesting cycles, lost bindings, unsafe content or destructive restore collisions.

**Edge case** A nested component was soft-deleted while downstream instances still hold overrides.

**Dependencies** CAN-04, CAN-06, LIB-01.

**Success and acceptance** Changing a definition updates linked instances, preserves overrides and leaves detached designs independent. See AC-LIB-02.

## LIB-03 Published workspace libraries

**Classification and priority** Supporting, P2. Evidence S.

**Purpose and interaction** Publish/unpublish, browse/import/link designs, preview changes, update all eligible copies.

**Preconditions and inputs** Eligible source canvas and workspace publisher. Inputs include the following. Component/collection revision, publish policy, source and destination.

**State transitions and expected outputs** Working source → released revision → downstream updates pending/applied.

**Permissions** Policy-approved publishers; destination edit access to apply updates.

**Validation and failure conditions** Honor workspace scope, deleted source snapshots, nested dependencies and revision conflicts.

**Edge case** A consumer lacks access to one nested source, or the publisher unpublishes mid-update.

**Dependencies** WSP-01, WSP-02, LIB-02.

**Success and acceptance** A consumer sees a new release, can apply it with overrides intact, and cannot access a different team's library. See AC-LIB-03.

## LIB-04 Fonts and media in designs

**Classification and priority** Supporting, P1. Evidence S.

**Purpose and interaction** Upload or reuse fonts, choose web/system fonts, paste an image, crop/resize or set image fill.

**Preconditions and inputs** Canvas/account library available. Inputs include the following. Font faces or family, image file/URL, image frame or crop rectangle.

**State transitions and expected outputs** Asset verifies → hosted → used or removed; loading fallback resolves when available.

**Permissions** Own library or canvas edit to upload; authorized reads.

**Validation and failure conditions** Validate MIME, font format, size/quota and crop bounds; preserve resource references.

**Edge case** Font loads late, image has transparency, or the last allowed free family already exists.

**Dependencies** CAN-06, IO-01, WSP-03.

**Success and acceptance** A custom face and cropped image render after reload and in an authorized export. See AC-LIB-04.

## LIB-05 Design memory and guidelines

**Classification and priority** Supporting, P2. Evidence S.

**Purpose and interaction** Pin/unpin, inspect/edit guide, review and accept/reject memory suggestions; export style guidance.

**Preconditions and inputs** Canvas with context or exemplar frames. Inputs include the following. Guideline name/text, history, pinned references, decisions and generated proposals.

**State transitions and expected outputs** Proposal pending → accepted/rejected; guide revision visible.

**Permissions** Read with visibility; edit/review with canvas edit.

**Validation and failure conditions** Validate references and attribution; distillation disabled if unconfigured.

**Edge case** An exemplar frame disappears after a proposal is generated but before review.

**Dependencies** CAN-04, AI-02, LIB-01.

**Success and acceptance** An accepted proposal appears in subsequent design guidance; rejected text is omitted. See AC-LIB-05.

## MOB-01 Native iOS library and design editing

**Classification and priority** Optional, P2. Evidence S.

**Purpose and interaction** Browse/search, pan/zoom, edit supported properties, undo, comment/reply, send prompts, follow work and open settings links.

**Preconditions and inputs** Supported signed iOS client and reachable instance. Inputs include the following. Server origin, authentication, canvas/page, text/frame edits, gestures and anchored feedback.

**State transitions and expected outputs** Session/connectivity restored; readonly device mode disables editing controls; saves survive reconnect.

**Permissions** Account and canvas role.

**Validation and failure conditions** Respect per-server isolation and backend roles; offer native feature limits and web fallback.

**Edge case** Device rotates or reconnects during a pending move, with edit mode disabled.

**Dependencies** ACC-01, COL-02, AI-01.

**Success and acceptance** Local fixture round-trips a native edit/comment, and device read-only mode suppresses edits. See AC-MOB-01.

## MOB-02 Native Android library and design editing

**Classification and priority** Optional, P2. Evidence S.

**Purpose and interaction** Search/filter/create/manage canvases, navigate pages, edit frames, inspect, prompt, copy/paste, undo and export.

**Preconditions and inputs** Supported ARM64 client and reachable instance. Inputs include the following. Server origin, auth, browser challenge, canvas selection, edits, comments and exports.

**State transitions and expected outputs** Signed in → live session → reconnect or explicit error; pending edits reconcile.

**Permissions** Account and canvas role.

**Validation and failure conditions** Partition encrypted credentials by server; verify challenge; guard export size and Unicode fidelity.

**Edge case** An unsupported server/client version is selected, or a high-resolution export exceeds bounds.

**Dependencies** ACC-01, COL-02, AI-01, IO-07.

**Success and acceptance** Round-trip draw/edit/undo and comment on an emulator fixture, with visible error after access revocation. See AC-MOB-02.

## MOB-03 Native background task status

**Classification and priority** Optional, P2. Evidence S.

**Purpose and interaction** Observe iOS Live Activities or Android ongoing notification; stop monitoring/sign out.

**Preconditions and inputs** Opted-in device and eligible current membership. Inputs include the following. Task state, device registration/push token or foreground monitor preference.

**State transitions and expected outputs** Pending/active → finished/stale/retired; reconnect updates.

**Permissions** Durable authorized members; no link-only background monitoring.

**Validation and failure conditions** Version/config gating, dedupe, revoke registrations on sign-out or access loss.

**Edge case** A duplicate push-to-start and local start arrive for the same task.

**Dependencies** MOB-01, MOB-02, AI-03.

**Success and acceptance** A stopped task ends status, and revoking access or signing out prevents further design status delivery. See AC-MOB-03.

## OPS-01 Self-host lifecycle and runtime configuration

**Classification and priority** Administrative, P0. Evidence S.

**Purpose and interaction** Start, migrate, check service readiness, back up/restore, configure optional providers and shut down gracefully.

**Preconditions and inputs** Deployment owner with persistent storage and valid origin. Inputs include the following. Service/database settings, integration credentials/flags, trusted proxies and encryption configuration.

**State transitions and expected outputs** Cold start → migrates → ready or reports failure; optional integrations degrade independently.

**Permissions** Infrastructure operator.

**Validation and failure conditions** Require production secrets, durable writes, tested backups and separate process/storage health.

**Edge case** A startup migration encounters previously persisted data or a required storage change fails.

**Dependencies** OPS-02, OPS-03.

**Success and acceptance** Fresh install edits without external SaaS credentials; restart keeps committed changes; failed migration blocks readiness. See AC-OPS-01.

## OPS-02 Browser rendering and object storage

**Classification and priority** Administrative, P1. Evidence S.

**Purpose and interaction** Render previews/export and capture supported pages; store local or compatible object-backed resources.

**Preconditions and inputs** Storage/renderer available for selected operation. Inputs include the following. Authorized render input, revision, format/quality, assets and fonts.

**State transitions and expected outputs** Queued → rendered/cached, timed out or failed; invalidated on dependencies change.

**Permissions** Operator configures; applications enforce resource role.

**Validation and failure conditions** Bound concurrency, asset bytes and time; isolate render network; constrain public derivatives.

**Edge case** Render queue is saturated or referenced fonts are temporarily unreachable.

**Dependencies** CAN-04, IO-01, IO-03, IO-07.

**Success and acceptance** Renderer failure yields actionable error while canvas metadata remains available; changed design refreshes preview. See AC-OPS-02.

## OPS-03 Operations visibility and safeguards

**Classification and priority** Administrative, P1. Evidence S.

**Purpose and interaction** Monitor application, storage and renderer separately; alert on stuck jobs, mail or provider failures; disable optional analytics.

**Preconditions and inputs** Deployment running with operator access. Inputs include the following. Health probes, diagnostics, opt-in analytics and mail settings.

**State transitions and expected outputs** Healthy/degraded/failed; analytics/mail optional states exposed; shutdown drains committed writes.

**Permissions** Operator only for sensitive telemetry.

**Validation and failure conditions** Redact secrets, protect operational endpoints and avoid capturing private content unnecessarily.

**Edge case** The renderer is degraded while write storage and standard canvas editing remain healthy.

**Dependencies** OPS-01, OPS-02.

**Success and acceptance** Health checks distinguish renderer failure from storage failure; logs retain actionable correlation without secret values. See AC-OPS-03.

## PRT-01 Prototype authoring

**Classification and priority** Core, P1. Evidence S.

**Purpose and interaction** Set/drag a hotspot connection, edit actions, select a flow start and inspect broken targets.

**Preconditions and inputs** Canvas editing and candidate target frames. Inputs include the following. Trigger, action, target, transition, page start, overlay placement and dismissal options.

**State transitions and expected outputs** Unwired → configured → updated, invalid target, or removed.

**Permissions** Editor/authorized design agent.

**Validation and failure conditions** Validate keys, delays, local targets, safe links and hidden elements.

**Edge case** A delayed trigger is attached to a conditionally hidden element or a deleted frame.

**Dependencies** CAN-02, CAN-04.

**Success and acceptance** Deleting a destination yields a flagged broken link; hidden hotspots never fire. See AC-PRT-01.

## PRT-02 Prototype player and review

**Classification and priority** Core, P1. Evidence S.

**Purpose and interaction** Play, navigate/back, jump/step, overlay swap/close, scroll, external link, hide controls and comment if allowed.

**Preconditions and inputs** Authenticated viewer has canvas access. Inputs include the following. Page/start frame, input gestures, keyboard, history and review text.

**State transitions and expected outputs** Frame and overlay stack updates; remote revisions refresh presentation.

**Permissions** View to play; comment role to post.

**Validation and failure conditions** Use safe fallback for missing frames; clean up timers; preserve canvas permissions.

**Edge case** Back and Escape while a layered overlay is open, or navigation to a frame deleted live.

**Dependencies** PRT-01, COL-02, COL-03.

**Success and acceptance** Flow opens at page start, handles overlay and Back correctly, and live frame change appears without widening access. See AC-PRT-02.

## WSP-01 Team workspaces and membership

**Classification and priority** Core, P1. Evidence S.

**Purpose and interaction** Create workspace, list canvases, invite existing or future accounts, change role, remove members, delete workspace.

**Preconditions and inputs** Signed-in workspace creator, owner/admin, or invitee. Inputs include the following. Workspace name, email, role, invitation and optional canvas move.

**State transitions and expected outputs** Invite pending → joined/revoked; membership active → removed; deletion returns canvases to owners.

**Permissions** Owner/admin manage according to rank; member accesses workspace designs.

**Validation and failure conditions** Enforce role hierarchy, seats, unique membership and owner continuity.

**Edge case** An unregistered invite arrives for a previously invited email with different capitalization.

**Dependencies** ACC-01, CAN-01, COL-01, WSP-03.

**Success and acceptance** A matched new signup obtains workspace access; removal revokes access derived from that membership. See AC-WSP-01.

## WSP-02 Workspace policy

**Classification and priority** Administrative, P1. Evidence S.

**Purpose and interaction** View and update settings; inspect implications for canvas access and library.

**Preconditions and inputs** Workspace owner or administrator. Inputs include the following. Allow link sharing; eligible component publisher policy.

**State transitions and expected outputs** Policy changes effective immediately; disabling clears link exposure.

**Permissions** Workspace owner/admin for policy; permitted publisher for library changes.

**Validation and failure conditions** Do not reopen previous links automatically; recheck permissions during move and publish.

**Edge case** Move a linked canvas into a workspace whose link sharing is disabled.

**Dependencies** COL-01, COL-06, WSP-01, LIB-03.

**Success and acceptance** Switching off links closes link-only sessions and blocks further public listings. See AC-WSP-02.

## WSP-03 Plans, billing and entitlements

**Classification and priority** Administrative, P2. Evidence S.

**Purpose and interaction** View plan, buy seats, adjust quantity, open billing portal; reconcile provider state.

**Preconditions and inputs** Subscription integration enabled or self-host default active. Inputs include the following. Plan, cadence, seat count, checkout/session and payment event.

**State transitions and expected outputs** Pending checkout → active, delinquent or canceled; policy limits growth while preserving access.

**Permissions** Workspace billing actor; verified provider event.

**Validation and failure conditions** Verify signed events, dedupe and enforce purchased seats and resource limits.

**Edge case** Receive duplicate or out-of-order payment status while a seat count change is pending.

**Dependencies** WSP-01, WSP-02, Stripe.

**Success and acceptance** An inactive paid workspace cannot grow, existing members retain read access, and repeated payment events do not add seats twice. See AC-WSP-03.
