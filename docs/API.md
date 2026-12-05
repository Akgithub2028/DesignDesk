# Implemented HTTP contract

Cookie-based browser sessions are obtained through `POST /register` and `POST /signin`. Browser account forms accept form-encoded bodies with email and password, plus name on signup. `POST /signout` ends the current session. Authentication may resume an authorized canvas route. The cookie has a seven-day maximum lifetime and is rotated on sign-in. HTTPS uses a Secure, host-only cookie. Requests that change state require the exact configured Origin.

| Method and path | Result |
|---|---|
| GET `/api/v1/session` | Account id, email and name |
| GET `/api/v1/canvas?q=...` | Up to 100 owned or directly shared canvases ordered by modification time, with optional title search |
| POST `/api/v1/canvas` | Creates a private canvas with a starting page. Accepts a JSON object with `title` and returns 201 plus the resource location |
| GET `/api/v1/canvas/:id` | Accessible canvas, effective role and ordered pages |
| POST `/api/v1/canvas/:id` | Renames a canvas as its owner or directly granted editor from a JSON `title` and returns its saved record |

Errors use `{ "error": { "code": "...", "message": "..." } }`. Missing sessions return 401. Inaccessible and nonexistent canvases return 404. A visible resource with insufficient write or management permissions returns 403. An origin mismatch returns 403. Invalid fields return 422, unsupported request media return 415 and bodies over 8 KiB return 413. Workspace policies, revision preconditions and external client grants remain tracked separately.

When verification is enabled, successful signup returns a pending email page. A valid password sign-in for a pending account can request a replacement link after the cooldown and still requires email proof. `GET /verify-email?proof=…` redirects to a query-free confirmation page with the proof in an HttpOnly cookie. `POST /verify-email` requires the proof cookie, correct password and application Origin. Successful confirmation consumes the proof and starts a session with the original safe return path. Expired, replaced and consumed proofs cannot verify an account.


With SMTP configured, `POST /forgot-password` accepts `email` and returns the same 202 confirmation for eligible, unknown, pending and delivery-failed requests. Request limits can return 429. `GET /reset-password?proof=…` transfers the proof to a separate HttpOnly cookie and redirects to a clean URL. `POST /reset-password` accepts the new `password` from the configured Origin. Success consumes the proof, revokes the account’s sessions and redirects to sign-in. Expired, replaced and consumed proofs return 422 on submission.

Canvas owners can use `GET /api/v1/canvas/:id/access` to list direct grants. `POST /api/v1/canvas/:id/access` accepts `{ "action": "grant", "email": "...", "role": "view" }` to create or update a grant, or `{ "action": "revoke", "member": "..." }` to remove the grant for that account ID from the current canvas. Valid grant roles are `view`, `comment` and `edit`. All three permit reading. Only `edit` permits title changes. Owners alone can list and manage collaborators. Comment posting is tracked independently. A revoked account loses access on its next HTTP request.

### Canvas share links

Owners manage the current share link through `GET /api/v1/canvas/:id/share` and `POST /api/v1/canvas/:id/share`. GET returns its role, with `null` when sharing is off. POST accepts `{ "action": "generate", "role": "edit" }` or `{ "action": "revoke" }`. Generating or replacing a link returns a new URL. Settings queries expose only the role, so copy the URL from the creation response.

`GET /share/:token` serves a reduced browser view. Guests can read the canvas title and starting page. Signed-in visitors use the link's role, subject to any existing direct grant. `POST /share/:token` changes the canvas title only if the visitor has a valid session and Editor access on that route, with the normal Origin check. Link credentials grant no ordinary API, member-management or search access. Replacing or disabling the link immediately blocks subsequent requests on the old URL. It does not remove direct grants.

### Workspaces

- `GET /api/v1/workspace` lists the caller’s workspaces. `POST` creates one from `{ "name": "Studio" }`.
- `GET /api/v1/workspace/:id` returns workspace metadata and its canvases. `POST /api/v1/workspace/:id/canvases` creates a team canvas from `{ "title": "Concept" }`.
- `GET /api/v1/workspace/:id/members` lists the roster and pending invitations for managers. `POST` accepts `{ "action": "invite", "email": "...", "role": "member" }` to grant or update access, or `{ "action": "remove", "email": "..." }` to remove access. Only the owner can manage Admin grants. A future account activates its pending invitations when it verifies the matching email. The current application records the invitation; the owner shares signup instructions separately.
- `POST /api/v1/workspace/:id/policy` accepts `{ "allowLinks": false, "libraryPublishers": "managers" }` from a workspace manager. Disabling links invalidates all active workspace URLs. Enabling links permits new URLs. The publisher choice is persisted for the future library feature.
- `POST /api/v1/canvas/:id/move` lets a canvas owner choose `{ "workspace": "<id>" }` for an accessible workspace, or `null` for personal ownership. Moving into a workspace that disables links invalidates the canvas's current URL atomically.
- `POST /api/v1/workspace/:id/delete` accepts `{ "confirm": true }` only from the owner. Canvases return to their owners, with their pages and direct grants preserved.

Workspace membership gives edit access to its canvases. Managers can administer direct canvas grants. Removing a workspace membership ends its derived access immediately while preserving any explicit grant. Local accounts without email verification can be added after they register. Pending email-based invitations require proof before they are consumed.

### Account settings

`GET /account` requires a session. `POST /account` accepts the `profile`, `email`, `remove-avatar` and `delete` form actions. Avatar upload uses a bounded multipart PNG at `POST /account/avatar` and the current user's avatar is served at `GET /account/avatar`. SMTP email changes need the current password and a 30-minute mailbox proof confirmed while signed in. A successful address change revokes all sessions and linked provider identities. Deletion requires the current password and literal confirmation. Workspace ownership transfers to an admin or member when available. Shared personal canvases require a direct editor to accept ownership. A missing eligible editor aborts deletion without partial transfers.

### Canvas discussion and live access

Authorized accounts can list recent comments at `GET /api/v1/canvas/:id/comments` or post a bounded `body` there with comment or edit access. The shared browser view supports the same action for signed-in link visitors with sufficient rights. Signed-out share views omit all discussion.

`GET /canvas/:id/events` and `GET /share/:token/events` stream title and effective role over server-sent events. The stream periodically rechecks session and resource authorization. Revocation ends the stream and clears the browser canvas. An existing signed-in viewer with a durable grant can continue via the independent authorized canvas route.

### Gallery listings and policy

`GET /api/v1/gallery` lists canvas titles explicitly published by their owners. `POST /api/v1/canvas/:id/publication` accepts `publish` or `unpublish` as its action. Listing conveys no direct canvas access. Disabling links or moving a canvas into a restricted workspace withdraws its listing permanently until an authorized new publication. Workspace responses include `can_publish_library` computed from current membership and publisher policy. Component releases and gallery copies are tracked separately.

### Native browser sign-in

The native client starts at `POST /api/v1/native/challenges`. Show the returned `code` and open `verificationUri` on the same instance. The signed-in user enters the code and confirms their password there. Keep the returned `proof` in the native process. Poll `POST /api/v1/native/exchange` with `{ "proof": "…" }` at the returned interval while approval is pending. The challenge lasts five minutes and can be exchanged once.

The exchanged bearer token lasts one hour. A challenge accepts `scope: "browse" | "read" | "edit"` and defaults to `browse`. The browser must explicitly approve `read` or `edit`, and approval cannot expand the requested scope. The exchange and native session endpoints report the granted scope. Existing tokens keep browse access for canvas discovery, editor grants and task monitoring. Keep proofs and bearer tokens out of logs and browser cookies.

### Native design access

Use `GET /api/v1/native/canvases` with an approved native bearer to search by `q` and filter by `ownership` (`all`, `owned`, or `shared`). Native clients with `edit` scope can post `{ "action": "create", "title": "…" }` to create a private canvas. Post `rename` with `title` or `duplicate` to `/api/v1/native/canvases/:canvas`. Renames require the current canvas edit role. Duplication requires current durable canvas access and creates an independent private copy.

Use a native bearer with `read` or `edit` to list pages, frames and comments at `GET /api/v1/native/canvases/:canvas/pages`, `/frames` and `/comments`. Pass `page` to the frame list or append a frame ID to read the saved frame. Authorized design fields can contain authored markup.

With `edit` scope and the current canvas role, post `create`, `edit`, `undo` or `redo` to the native frame collection using the same fields and revision requirements as the browser API. Use a UUID `requestId` to recover a frame save after a network interruption. Post `add` or `reply` to the native comments collection with current comment rights. The normal frame and comment role checks still apply.

Post to `/api/v1/native/read-only` to downgrade an edit token immediately. Switching back to editing requires a new browser-approved challenge. A revoked canvas grant makes the resource unavailable on the next request.

Download a frame with `GET /api/v1/native/canvases/:canvas/frames/:frame/png` using `read` or `edit` scope. Pass `revision` to export a specific saved revision, or omit it for the current frame. The response includes the saved revision in `X-DesignDesk-Frame-Revision`. PNG requires the isolated renderer and supports whole-pixel dimensions up to 2048 × 2048. An expired session or revoked canvas grant prevents delivery even if the render already started.

Use `GET /api/v1/native/canvases/:canvas/tasks` for the signed-in requester's tasks. With `edit` scope and an editable canvas, `POST` to the same route with `action: "queue"`, `requestId` (UUID), `page`, `brief` and `drafts`. The standard design-task options and validation apply. Keep the submission UUID and payload through reconnects. An identical retry returns the original task and a changed payload with the same UUID returns 409.

### Desktop links and editor previews

- `GET /api/v1/native/canvases/:canvas` requires the native bearer token and current canvas access. Add `?frame=FRAME_ID` to resolve a frame on that canvas. The response has `canvas` and an absolute `destination` on the configured DesignDesk origin. The destination still requires normal browser authorization.
- `POST /api/v1/native/editor-grants` takes `{canvas, frame}` and the native bearer token. It returns `{grant, expiresIn}` for one saved frame revision. Pass the grant to the local editor over a protected channel and keep it out of URLs and logs.
- `POST /api/v1/native/editor-exchange` takes `{grant}` and returns `{canvas, frame, revision, document}`. A grant expires after 60 seconds, is exchanged at most once, and is invalidated by a server restart. The server rechecks the issuing session, canvas access and frame revision. If the revision changed, request a new grant. Display the sanitized document in a sandboxed view with scripting and network access disabled.

### Native task monitor

Use `/api/v1/native/canvases/:canvas/tasks/:task/monitor` with a current native bearer token. Send `POST {action:"start"}` to opt in, `GET` while monitoring, or `POST {action:"stop"}` to retire the monitor. Starting twice in the same session registers the task once. Only the task requester with current canvas access can monitor it. Responses contain the task ID, state, update time and whether the monitor is still active. End the local notification on a terminal result or a 401 or 404 response. A terminal result retires the registration even if the task was retried before the client's next poll. Signing out revokes registrations for that native session.

### Canvas discovery

`GET /api/v1/canvas` accepts `q` for title search, `ownership` of `all`, `owned` or `shared`, `workspace` of `all`, `personal` or an accessible workspace ID, and `sort` of `recent` or `title`. A removed or inaccessible workspace resets the scope to all authorized results while preserving the search. Browser users can save their sort and grid/list settings in their account.

### Canvas lifecycle and pages

`POST /api/v1/canvas/:id/duplicate` creates a new private canvas from a canvas accessible through durable permissions. It copies ordered page names and backgrounds with new identities. `POST /api/v1/canvas/:id/delete` requires canvas ownership and `confirm: true`. A canvas page link uses `?page=<id>` and falls back within that canvas if the target is unavailable.

`GET /api/v1/canvas/:id/pages` returns ordered pages and their revision. Posting to the same endpoint requires edit rights and the current `revision`. Operations are `add`, `rename`, `background`, `duplicate`, `move`, `order` and `delete`. Existing-page operations use `page`. Send a complete array of page IDs in `pages` with `order`. Delete requires confirmation and protects the last page. A stale revision returns 409 with `STALE_PAGES`.

### Editable frames

`GET /api/v1/canvas/:id/frames?page=<page-id>` lists frames on an authorized page. `GET /api/v1/canvas/:id/frames/:frame-id` loads one frame and its source. Create through `POST /api/v1/canvas/:id/frames` with `action: create`, a `page` and a `title`. Other operations use `frame` and its current `revision`. Supported actions are `edit`, `transfer`, `lock`, `unlock`, `hide`, `show` and confirmed `delete`. A transfer changes only the page membership and revision. Deleting a page with frames requires an eligible `destination` and fails while any of its frames are locked.

Frame previews allow inert markup and CSS in a sandbox with no network access or script execution. They require an authorized canvas session. The source budget is 24 KiB per frame.

### Frame review and saved versions

`GET /api/v1/canvas/:id/frames/:frame-id/history` returns retained revisions with actor, time, and operation. Use `revision=<version>` on the authorized preview URL to view a past design. An editor can submit `action: restore` with the current `revision` and a historical `version`. A restore creates a fresh revision without changing the frame's placement or page. Retention is bounded to 50 recent revisions plus the pinned review revision.

Use `action: approve` or `action: revoke-approval` with the frame's current revision. Moving or renaming a frame preserves approval. Source, fill, dimension, or rotation changes mark it for review. Use `approved=1` on the frame collection to list currently approved frames.

Use `action: undo` or `action: redo` with the frame's current revision to reverse or reapply the caller's latest eligible frame edit. These operations create new revisions. A different actor's current frame revision, an expired history entry or a stale expected revision returns 409.

Page guides use `add-guide`, `delete-guide`, or `undo-guide` on the revision-checked page endpoint. Supply the current `page` and `revision`. To add, choose axis `x` or `y` and a numeric `position`. To delete, supply the guide ID in `guide`. A frame edit with `snap: true` aligns supplied position coordinates to the nearest guide within eight design units.

The editor rulers and measurement tool use the same design coordinates as the page and frame APIs. Drag the top ruler for a vertical guide or the left ruler for a horizontal guide. Hold Alt for fractional positions. Release inside the viewport to submit the current page revision, or press Escape to cancel. The Guides form remains available for keyboard entry. Measurement and ruler rendering are local viewport state.

The viewport uses the existing frame create and edit API for draw and transform gestures. A dropped edit submits the selected revision. Escape discards the local preview. Alt disables optional guide snapping during a move. Fit-to-content reads the saved design at the selected revision in a dedicated sandboxed measurement view. It keeps the current width as the layout basis, expands for horizontal overflow, and fits the height of the measured content. The ordinary preview route remains script-free. The editor saves fitted dimensions using the same revision-checked edit API.

### Structured graphic layers

Frame writes accept `action: "layer"` with the frame revision. Page writes accept the same action with the canvas page revision. The supported `operation` values are `add`, `edit`, `group`, `ungroup`, `delete`, `raise` and `lower`. Creating a layer accepts `kind` of `rect`, `ellipse`, `path` or `text`, plus the appropriate finite geometry, bounded path points or plain text. Grouping accepts an array of sibling layer IDs. Edits preserve IDs. Copies allocate independent IDs recursively.

Use `GET /api/v1/canvas/:id/pages?page=:pageId` to read the active page’s `layerDocument`. Page graphic edits can be reversed using `undo-layer` or `redo-layer` at the current revision. `enclose-layers` atomically moves selected top-level page layers into a new frame and returns its ID. Frame layer edits are recorded in frame history and use the existing frame undo/redo operations.

Text layers accept typeface, alignment, list and size on `edit`. Apply inline styling with `operation: "format"`, the layer ID, and a half-open range in UTF-16 offsets at grapheme boundaries. Specify only changed attributes from `bold`, `italic`, `underline`, `runFill`, and `link`. Three-state formatting controls preserve mixed styles outside and inside the range for attributes omitted from the request. Link destinations require absolute HTTPS URLs. The inspector opens links explicitly while the isolated artwork shows their styled text.

Group edits accept free, row or column direction, gap, padding, cross-axis alignment and a wrap distance. Zero wrap keeps all children on one line. Free position uses each child’s saved coordinates. Ungrouping retains their rendered placement.

Layer actions also include `lock`, `unlock`, `hide`, and `show` for a single ID, and `reparent`, `duplicate`, and `cut` for multiple layer IDs. Reparenting preserves document order and accepts an optional destination group. A locked ancestor protects its descendants. Paste accepts a bounded `payload` containing the versioned DesignDesk clipboard JSON and an optional destination group. Paste validates every layer and assigns fresh IDs. Element links are scoped to the authorized frame or page and fall back to that scope when the target disappears.

Use `undo-page` and `redo-page`, `undo-layer` and `redo-layer`, or `undo-guide` and `redo-guide` on the page endpoint with its current canvas page revision. Any newer edit to the reversible target returns a conflict. Independent changes persist. Deleted or undone pages stay unavailable until restored, and archived pages expire when their entries leave the bounded undo history. A frame transfer can be reversed using the frame endpoint if the previous page remains eligible.

## Collaboration and review

Frame mutations accept a UUID `requestId` for safe retries. The `stream-begin` action returns a lease identifier and offset. Send `stream-chunk` with that identifier and the last acknowledged UTF-16 offset, then `stream-end` to commit or `stream-cancel` to release. Chunks are bounded to 64 steps and 24 KiB total. Only the lease owner can append or complete a stream. Completed streams become eligible for history replay at `/canvas/:id/frames/:frame/replay?revision=:revision`.

Post an `approve` or `revoke-approval` action with a `frames` array of up to 25 `{frame, revision}` entries to `/api/v1/canvas/:id/approvals`. The batch is atomic. The handoff route `GET /api/v1/canvas/:id/frames/:frame/handoff?revision=:revision` requires canvas access and serves the exact approved snapshot only while the frame is settled and the approval is current.

The prototype API at `/api/v1/canvas/:id/prototype` returns a scoped flow. Editors submit the expected graph `revision` and an `operation` of `start`, `hotspot`, or `remove`. The browser player and authoring interface use `/canvas/:id/prototype`.

Post `add`, `reply`, `resolve`, or `reopen` to `/api/v1/canvas/:id/comments`. New threads may include a scoped `page`, `frame`, or `layer`. Replies and status changes take the root `thread` ID. A collaborator mention accepts an eligible account email in `mention`; responses carry display names.

## Design system and canvas media

Use `GET /api/v1/canvas/:id/design-system` for tokens, themes, and bindings. Writes take the previously read `revision` and an `operation` such as `token`, `override`, `activate`, or `bind`. Color bindings target a frame or a graphic layer and commit ordinary frame revisions. The export route under `/design-system/export` accepts CSS, JSON, Tailwind JSON, or Markdown.

The `/design-system/components` resource manages definitions and linked instances. Use `/api/v1/workspace/:id/library` to publish or withdraw a component snapshot, then apply a specific release with `/api/v1/canvas/:id/design-system/library`. Release writes carry the expected source or destination catalog revision. An unpublished release leaves the last applied design intact.

The authenticated `/api/v1/canvas/:id/media` resource accepts multipart uploads with `kind`, `name`, and `file`. The `apply` operation accepts a frame revision, optional font and image IDs, and crop bounds in percentages. A frame preview with `export=1` returns a self-contained HTML attachment with scoped media.

For a single-use upload, post JSON `{kind, size}` to `/api/v1/canvas/:id/media/tickets` as a canvas editor. Set `kind` to `image` for PNG or `font` for WOFF2, and give the exact file size in bytes. The response contains a `ticket` and its `expiresAt` timestamp in milliseconds. Include the ticket in the multipart upload to the same canvas while signed in as the account that requested it. It expires after five minutes. A successful upload consumes the ticket and returns an asset `id`. Account and canvas mismatches, replay and expiry return 409. A size or kind mismatch returns 422. An invalid upload does not consume the ticket. The ordinary editor upload form can still submit directly with its signed-in session.

Use `GET /api/v1/canvas/:id/media/:assetId` to download the stored asset. The request requires a signed-in account with current access to that canvas. The attachment uses the validated media type and private, noncacheable delivery.

Canvas editors can upload PNG images, static SVG geometry or WOFF2 fonts. SVG uploads must declare `image/svg+xml` and provide dimensions or a viewBox. The server normalizes permitted shapes and geometry and rejects scripts, HTML, styles and external references. The asset download returns the stored SVG rather than the original upload. SVG images can be applied to frames and attached to design tasks.

When the operator configures approved image hosts, post `{operation:"import-url", name, url}` to `/api/v1/canvas/:id/media`. The URL must be HTTPS and return PNG or SVG directly. The server checks the bytes and current editor access before saving and returns the asset ID. Limits are 5 MiB per PNG, 256 KiB per SVG, 512 KiB per WOFF2 font and 16 MiB total per canvas across at most 24 assets, including up to two fonts.

Use `POST /api/v1/canvas/:id/import` with multipart fields `page` and `file` to place frames on an existing page. For PDFs, also pass `pages`, a comma-separated list of one to four distinct one-based page numbers, in placement order. The isolated renderer accepts unencrypted PDFs up to 5 MiB and 100 pages. It places a static image for each selected page and preserves its aspect ratio. Small static SVGs become editable frame source. Supported SVGs over the frame source limit are placed as media. The whole import commits together and returns `{frames}` with IDs, titles, dimensions and revisions. A failed import creates no frames or assets.

Editors can `POST /api/v1/canvas/:id/website-capture` with a destination `page`, an approved HTTPS starting `url`, and an `operation`. Use `discover` to get the starting page and its same-origin links without fetching those links. Use `preview` with a discovered `target` to get a base64 `png`, dimensions, title and capture notes. Use `import` with `urls` containing one to four distinct discovered URLs in placement order. Discovery is checked again before capture. A failed import creates no frames or assets. Preview and import accept optional viewport `width` and `height`, from 320 × 240 to 1600 × 1200 whole pixels. The default is 1280 × 720. Captures omit scripts, forms and remote resources. A normal MCP edit connection can call `inspect_website` with `{url}` for a screenshot at the default viewport and notes without importing it.

### Live app screen sync

A canvas owner can issue a key from **App capture keys** or `POST /api/v1/canvas/:id/capture-connections` with `{action:"issue", label, page}`. Keep the returned token in the capture client or app backend. The management endpoint lists active keys without tokens and accepts `{action:"revoke", id}`. Each key expires after 30 days, authorizes a single active canvas page, and allows up to 12 requests per minute. Replace a key by issuing another for the same page and revoking the old one. Route mappings survive replacement.

Send JSON to `POST /api/v1/capture-sync` with `Authorization: Bearer <capture key>` from an app backend or trusted client. Include `screens`, an array of one to four `{route, title, source, width, height, image?}` objects. `route` is a path without a query or fragment. `source` is static HTML under 24 KiB. Use an empty `source` with an optional canvas image asset ID to submit an image-only screen. Dimensions use positive whole pixels up to 1600. DesignDesk strips active markup and previews the captured screen without remote resources. Only submit screens, media and route names you can share with the destination canvas.

Optional `links` supplies the full set of up to 20 capture-managed `{from, to, label}` prototype links for the destination page. Use canonical route paths that have been captured on that page. Omit `links` to leave the graph as-is. The result reports `created`, `updated`, `unchanged` or `skipped` per route. A local edit, moved or removed frame, or active editing can skip an update. Edited or removed generated hotspots are preserved as user choices. A batch with invalid inputs leaves the designs unchanged.

Use `GET /api/v1/canvas/:id/frames/:frameId/png?revision=:revision` for a PNG of an accessible saved frame. Omitting the revision captures the current design when the request begins. The response includes `X-DesignDesk-Frame-Revision`. The PNG is private and noncacheable, and frame access is verified again before serving it. This route needs the optional isolated worker and accepts whole-pixel frame dimensions up to 2048 × 2048. A disabled, full or failed renderer returns 503 with a distinct error code.

Add `layer=<layerId>` to export a single visible layer or group from the same frame revision. The PNG has a transparent background and keeps the frame viewport and layer position so it can be composited with the full-frame export. Standalone page layers use `GET /api/v1/canvas/:id/pages/:pageId/layer/:layerId.png?revision=:pageRevision`, with the visible layer's layout bounds as the viewport. A stale page revision returns 409.

Canvas owners can post `{action:"create"}` to `/api/v1/canvas/:id/frames/:frameId/image-link` to share the latest visible frame as a live PNG. The response shows the capability URL once. Anyone with it can view that image for up to seven days. Creating a link replaces the previous URL. Post `{action:"revoke"}` to cancel access. If a frame becomes hidden or workspace links are disabled, the image becomes unavailable. Each request verifies access, including cache hits and renders already in progress. If the frame changes during a public render, the request returns 409 so it can be retried for the latest revision. Public image URLs do not grant canvas, edit or history access.

Editors can `POST /api/v1/canvas/:id/storybook` with `{operation:"preview", package}` to see the status of each story in a local capture package. Use `{operation:"sync", package, stories:[...]}` to import the selected story IDs. The package uses `version:1`, `source` and `stories` entries containing `id`, `title`, `source` and optional `fill`. It can include typed `{name, kind, value}` `tokens` and base64 WOFF2 `{name, bytes}` `fonts`. Refer to the [Storybook capture instructions](../integrations/README.md#storybook-capture). Unchanged stories keep their current component revision. Local component edits and token name collisions are preserved. Sync reports the result of each selected story and resource.

Use `GET /api/v1/canvas/:id/exports/pdf` with one to 40 repeated `frame=<frameId>:<revision>` query parameters. The PDF follows the parameter order and uses each saved frame's dimensions as its page size. Every selected frame must belong to the canvas and remain accessible through completion. The PDF uses the same isolated worker and dimension bounds as PNG export.

Use `/api/v1/canvas/:id/guidance` for the active guide, pinned examples, and reviewed memory. Editors can propose and review suggestions with the current guide revision. Markdown export with `?format=markdown` includes accepted guidance.

## Outbound signed webhooks

When an operator enables outbound delivery, a canvas owner can use **Webhooks** or `GET` and `POST /api/v1/canvas/:id/webhooks`. A normal canvas-scoped MCP edit connection can call `manage_webhooks` for its own subscriptions. Link-only visitors and read-only agent connections cannot subscribe. Owners and agents manage subscriptions separately with live scope checks before delivery.

Create with `{action:"create", target, events}`. The response contains the subscription `id` and signing `secret` once. Use `update` with `id` and optional `target`, `events` and `enabled`. Use `rotate` to receive a new secret, `test` to queue a test event and `delete` to cancel the subscription. MCP also supports `list`. Delivery targets are operator-approved HTTPS endpoints without URL credentials, query strings or fragments.

Supported events are `comment.created`, `comment.replied`, `comment.resolved`, `frame.created`, `task.completed` and `task.failed`. Task events go only to subscriptions owned by the task requester. Payloads contain `id`, `type`, `canvas`, `resource` and `occurredAt` in Unix milliseconds. Test events use `webhook.test`. The `X-DesignDesk-Event-Id` and `X-DesignDesk-Delivery-Id` headers stay stable across retries. Other headers are `X-DesignDesk-Timestamp` in Unix seconds and `X-DesignDesk-Signature` in the form `sha256=<hex HMAC>`. Verify the HMAC over the exact bytes of `timestamp + "." + rawBody`, using the issued secret as UTF-8 text. Check timestamp freshness and deduplicate by delivery ID before applying side effects.

The worker treats 2xx as delivered and makes up to four attempts. Rotation signs a later attempt with the current secret. A revoked key, paused subscription or disallowed destination suppresses pending delivery. Each subscription holds up to 64 pending events and reports how many additional events exceeded capacity.

## Canvas automations

Owners can `GET /api/v1/canvas/:id/automations` for definitions and recent runs, or `POST` with `action` set to `create`, `update`, `toggle`, `run`, `stop` or `delete`. Create and update accept a `name`, `enabled` boolean and `trigger` of `manual`, `approval` or `schedule`. Updates and toggles require the current `revision`. Approval workflows group up to ten current approved frame revisions. Running an approval workflow manually selects only revisions it has not already recorded.

Use the `record` preset to save an approval handoff or `design-handoff` to queue a local design task, wait for it, then record generated frame links. For explicit workflows use up to six `steps` from `queue`, `wait` and `record`. Every queue step requires a wait before another queue or handoff. A design step needs a destination `page` and a `brief`. Canvas access and approval are rechecked before each step. The engine stops dependent work when approval is stale and limits each run to one hour.

An owner with a Slack grant for the canvas can use the `slack-handoff` preset or put `slack` last, immediately after `record`. The run waits for posting to the configured channel. It stops if approval or access lapses and records an unconfirmed outcome when Slack may have accepted the post. To explicitly share an already completed run, send `{action:"slack-handoff", run}` to the same endpoint. A posted handoff contains a DesignDesk link. Existing canvas permissions still control access to the linked content.

Use the `ticket-handoff` preset or put `ticket` last, immediately after `record`, to create a GitHub issue. Provide the `ticketGrant` ID of an existing repository connection owned by the canvas owner on that canvas. Its fine-grained token needs **Issues: Read and write** for the selected repository. An issue contains links to the canvas, saved approved revisions and generated frames, plus a run ID. Signing in through a saved revision link returns to that same preview. Linked designs still require DesignDesk access. Choose the destination with the visibility of those links in mind.

A confirmed issue appears as `handoff.ticket` in run history. If GitHub may have accepted a request without confirming it, the run records `unconfirmed` and pauses further runs for that automation. Check the repository for the displayed run ID. Then submit `{action:"review-ticket", id, run}` to acknowledge the outcome and resume future runs. A recorded attempt is never automatically repeated.

Schedules accept an IANA `zone`, local `time` in `HH:mm`, and `frequency` of `daily`, `weekdays` or `weekly`. Weekly schedules also require `weekday` from `Mon` through `Sun`. An occurrence is keyed by the local date. When a clock moves forward past the selected time, that day's run becomes due at the next available time. When a clock moves back, the repeated local hour cannot create a second run. The scheduler resumes from persisted state and evaluates the current local day after restart.

On the configured Meta canvas, `meta-handoff` imports recent creatives and records a handoff. Choose a destination `page`. An explicit `meta` step must run first. A following design task can use imported frames as same-canvas references. The workflow checks its owner, state and current approvals again before it saves incoming frames.

## Local runner availability

Task-worker connections can call `set_runner_presence` with `{online:true}` before polling and while working, then clear the status with `{online:false}`. A heartbeat expires after 30 seconds. The design tasks endpoint includes `localRunners` for the current account and canvas. `check_design_lease` accepts `{task, lease}` on the same task-worker connection and returns `{active:true}` only while that lease and its current permissions remain valid. See the [local runner protocol](../integrations/README.md#local-design-runner).

## Scoped agent connections

Use **Agent connections** on a canvas, or authenticate with a browser session and post `{action: "issue", label, scope}` to `/api/v1/canvas/:id/agent-connections`. A `view` key reads visible frames. An `edit` key can also replace markup if its issuing user still has edit access. The response shows the secret once. Keys expire after 24 hours. The management endpoint lists current connections without secrets and accepts `{action: "rotate", id}` and `{action: "revoke", id}`.

Configure an MCP client that supports a custom bearer token to send JSON-RPC by HTTP POST to `/api/v1/mcp`. Send `Authorization: Bearer <key>`. The endpoint responds with JSON and supports `initialize`, `ping`, `tools/list` and `tools/call`. Discover the connection's tools with `tools/list`. `read_frame` takes a `frame` ID. `replace_frame_source` takes `frame`, `revision`, and `source`. Stale revisions fail without changing the design. History records the issuing account and the connection label. Revocation and rotation invalidate the old key immediately.

`preview_frame` takes a `frame` ID and an optional `includeImage` boolean. The result includes the saved frame's title, revision, dimensions and page, plus a link to open that frame with a normal DesignDesk web session. The metadata and link are available in both text and structured content. Clients sending `MCP-Protocol-Version: 2025-06-18` or `2025-11-25` also receive an **Open in DesignDesk** resource link. Set `includeImage` to `true` to request a standard MCP PNG image block. The isolated worker renders the saved frame, and DesignDesk rechecks the connection and frame before delivery. Images are capped at 2 MiB. If rendering is unavailable, fails or the frame changes during rendering, the result includes the accessible metadata and an `imageStatus` reason. Task-only and intake-only connections cannot call this tool.

An operator can enable OAuth for registered public clients by setting `AGENT_OAUTH_CLIENTS` to a JSON array of `{id, label, redirectUri}` entries. Each callback must be an exact HTTPS or literal loopback URL. Register the client with those exact settings before use. Discover the resource through the MCP endpoint's `WWW-Authenticate` challenge or `/.well-known/oauth-protected-resource/api/v1/mcp`. The authorization server metadata is at `/.well-known/oauth-authorization-server`. Clients request `view` or `edit` with the authorization-code grant and S256 PKCE. The signed-in user chooses the canvas and confirms the grant. The token endpoint uses form encoding. Access expires after at most one hour, and refresh rotates credentials within the 24-hour consent window. Reusing a rotated refresh token ends the connection. Users can revoke OAuth consent in **Agent connections** even when the current access token has expired.

## Design task queue

Signed-in editors can queue a page-scoped brief with `{action: "queue", page, brief, drafts}` at `/api/v1/canvas/:id/design-tasks`. A task requests one to three drafts. The endpoint lists the requesting account's tasks and accepts `{action: "stop" | "retry", task}`. After completion, the task includes the frame IDs on the destination page.

Set `attachments` on a new task to an array of up to three PNG or SVG asset IDs from that canvas. The images must total at most 3 MiB. The claim returns the attached IDs. `read_task_attachment` takes `{task, lease, asset}` and returns image content only to the active worker for that task. Removing an image used by a queued or running task returns a conflict. Restarting a stopped or failed task requires its original attachments to still exist.

To give a local worker access, issue an edit key with `allowTasks: true`. This limits the key to its issuing user's task tools on its assigned canvas. It cannot use ordinary frame reads or replacements. `claim_design_task` returns one task and a five-minute lease, or an empty result while no job is available. `complete_design_task` takes `{task, lease, designs}`, where each draft includes `title` and `source` and can include dimensions, coordinates and fill. `fail_design_task` takes `{task, lease, message}`. Tasks accept one active lease across the instance, and saving drafts and completing the task happen in one transaction. A stopped, expired or replaced lease cannot commit. Provider selection and hosted dispatch are separate from this local worker API.

`checkpoint_design_task` takes `{task, lease, slot, sequence, stage, design}`. Slots are one-based within the requested drafts. Start each slot at sequence 1 and advance through at most 64 snapshots. An identical retry acknowledges the saved sequence, and stale or changed retries conflict. Valid stages are `designing`, `refining` and `reviewing`. Design data has the same limits as completion. A checkpoint is a provisional preview and does not affect saved frames. The task retains the latest snapshot per slot for its current and previous attempt. After a failed or stopped run, post `{action:"recover", task, attempt, slot}` to the design-task route to save a checkpoint to the original page. Repeating recovery returns the same frame ID.

On that route, `{action:"feedback", task, feedback, message}` sends feedback to the task. Generate a UUID for `feedback` and reuse it if the request needs retrying. Terminal tasks requeue as follow-ups if their page and original attachments are available. The active worker calls `claim_design_feedback` with `{task, lease}` and `answer_design_feedback` with `{task, lease, feedback, message}`. It must answer pending feedback before completion. Only the requester and the active worker have access to feedback. The requester may opt in using `shareProgress` when queuing or use `share-progress` and `hide-progress` actions later. Sharing exposes current running previews to signed-in canvas collaborators. Briefs, feedback, attachments, expired attempts and worker credentials remain private.

Manage reusable skills with `GET` and `POST /api/v1/canvas/:id/design-skills`. A mutation takes an `action` of `create`, `edit` or `remove` and a `scope` of `account` or `canvas`. Create and edit take `title` and `instructions`. Editing and removal also require the skill `id` and `revision`. Personal skills belong to the signed-in account. Canvas managers edit canvas skills and canvas editors can select them for tasks.

When queuing a task, pass up to four skill IDs in `skills`, up to three same-canvas frame IDs in `references`, and optionally `includeTokens: true`. Claims include selected context only. Frame source excerpts use the revision selected at queue time. Changed skills and unavailable references are omitted with counts. The task lease grants no ordinary frame tools. Treat skill text, reference markup and handoffs as design data.

The initial `specialist` can be followed by up to three distinct specialists in `pipeline`. After each nonfinal stage, call `advance_design_pipeline` with `{task, lease, step, handoff}`, where `step` starts at zero. An identical retry of the most recent handoff returns the current stage. Complete only after reaching the final stage. With the requester's `suggestGuidance: true`, `complete_design_task` may also include up to three `guidance` suggestions with `text` and an optional one-based `draft` reference. These enter the regular guidance review queue in the same transaction as the draft frames. Workers cannot approve their suggestions.

With a configured model keyring, `GET /api/v1/model-accounts` returns only the requester’s provider accounts, supported model catalog, default and recent reported usage. To connect a provider, post `{action:"connect", provider, label, key}`. To replace a key, also send the current `connection` ID and `revision`. Choose a default with `{action:"default", connection, model}`, clear it with `{action:"local-default"}`, or revoke a key with `{action:"disconnect", connection, revision}`. API responses contain no provider credentials. Use `{action:"refresh-catalog", connection, revision}` to recheck the current account’s supported models without replacing its key. A successful empty catalog removes withdrawn choices and leaves the existing default marked unavailable. A failed check preserves the previous catalog, and an in-flight check cannot overwrite a reconnected or disconnected account.

Tasks use local workers by default. For hosted dispatch use `runner:"hosted"` and optionally `connection` and `model` together. Without an explicit pair, the hosted path uses only the requester's saved default. The task records the selected credential revision. A withdrawn model, replaced credential or provider rejection fails visibly. `retry-local` queues a stopped or failed hosted task for a local worker without sending the task to a provider.

Pass an optional `requestId` UUID when queuing a task to get idempotent submission for seven days. Repeating the same request returns the original task ID and its current state with `repeated:true`. Reusing the UUID for different inputs returns 409. A comment-derived task may include the same-canvas `comment` ID in addition to the confirmed brief and destination page. DesignDesk records the original thread.

An edit key explicitly issued with `allowIntake:true` can call `queue_design_task` with `{requestId, page, brief, drafts}` on its own canvas. Intake keys cannot claim tasks, access frame markup or route a run through a hosted provider. Integrations verify their own inbound events before submitting and reuse the same submission UUID when retrying delivery.

Set `specialist` to `general`, `ux`, `copy`, `brand` or `accessibility`. Set `includeGuidance: true` to include the current guide, its revision and up to ten accepted proposals from the destination canvas in the claim. Workers receive reference material as design data. The worker's access remains limited to the queued task and its attached images regardless of the brief or guidance text.

## Frame CLI

After building, run `node dist/src/cli.js` or `npm run --silent cli --`. Set `DESIGNDESK_URL` to the instance origin and `DESIGNDESK_AGENT_KEY` to a scoped frame credential through your shell or CI secret settings. Use HTTPS for remote instances. HTTP is available on loopback for local development.

For interactive discovery, run `login`, open the verification URL and enter the displayed code in the signed-in browser. The CLI stores the resulting read-only native session in private, instance-specific user configuration under `$XDG_CONFIG_HOME/designdesk` or `~/.config/designdesk`. Run `logout` to revoke it and remove the local session. Frame and MCP operations still use the separately issued agent credential.

| Command arguments | Result |
| --- | --- |
| `link --canvas CANVAS_ID` | Confirm canvas access with the native session and create `.designdesk.json` in the current directory. |
| `resolve-link --url CANVAS_URL` | Verify the selected instance and current access, then return the canonical browser destination. Supports an optional `frame` query parameter. |
| `editor-preview --canvas CANVAS_ID --frame FRAME_ID --file preview.html` | Exchange a one-time grant and save a static preview for the local editor. The command protects existing files. |
| `link --canvas CANVAS_ID --frame FRAME_ID --file design.html` | Verify a frame with the scoped agent key and track a local source file. Pull first to record its base revision. |
| `status --frame FRAME_ID` | Show the saved frame revision and metadata. |
| `inspect --frame FRAME_ID` | Print the frame metadata and editor URL. |
| `pull --frame FRAME_ID --file design.html` | Save the current source in a new file and print its revision. |
| `diff --frame FRAME_ID --file design.html` | Compare local and saved source hashes. |
| `push --frame FRAME_ID --file design.html --revision 3` | Replace the source only if revision 3 is still current. |
| `wait --frame FRAME_ID --revision 3` | Wait for a saved revision of 3 or later, within the command timeout. |
| `render --frame FRAME_ID --file design.png` | Save a PNG using the optional isolated renderer. |
| `export --frame FRAME_ID --format source --file design.html` | Export the raw editable source. Use `--format png` for the same PNG as `render`. |
| `mcp --tool TOOL_NAME --arguments '{"frame":"FRAME_ID"}'` | Return the scoped MCP tool result as JSON. |

The project link contains identifiers, the source path and the last successful linked pull or push revision. It contains no credentials. With a linked frame and file, `pull`, `diff` and `push` can infer the frame and file. A linked push can also infer its base revision. Keep `DESIGNDESK_URL` set explicitly so a project file cannot choose where the CLI sends credentials. The CLI protects existing output files. If the command returns `linkUpdated: false`, the remote operation succeeded but the local revision could not be recorded. Check the result revision before the next push.

The CLI writes a JSON result on stdout or a JSON error on stderr. Device login prints the verification URL and user code to stderr while waiting. Exit codes distinguish invalid input or a file error (2), authorization (3), unavailable frame (4), revision or lock conflict (5), timeout (6), service unavailability (7) and other service errors (8). `--timeout` takes milliseconds and defaults to 10000, or 300000 for device login. After a timeout, check the saved revision before retrying a write.

## Account integration connections

`GET /api/v1/integrations` lists configured providers, connected account metadata and currently available actions. `POST` with `{action:"connect", provider:"github"}` or `provider:"linear"` returns the browser consent destination. Complete consent using the same signed-in browser session. The callback is single-use and expires after five minutes.

`GET /api/v1/integrations/:provider/profile` verifies and returns the current provider profile. `POST /api/v1/integrations` with `{action:"disconnect", provider}` deletes the local credential and disables provider actions for that account. Callback codes and access tokens are not returned by the API.

## Meta creative imports

Configure `META_AD_ACCOUNT_ID`, `META_GRAPH_VERSION`, `META_READ_TOKEN`, `META_DESIGNDESK_OWNER_ID`, `META_DESIGNDESK_CANVAS_ID` and `META_MEDIA_HOSTS` together. Use a protected Marketing API access token authorized for `ads_read` in the selected ad account and exact, operator-approved HTTPS hostnames for the creative images. The instance owner binding uses the DesignDesk account UUID. The connector sends the bearer token only to the configured version of `graph.facebook.com`.

The designated owner can open **Import Meta creatives** from **Fonts and media**. `GET /api/v1/canvas/:id/meta-creatives` returns the designated ad account and recent import receipts. `POST` accepts `page` and a `requestId` UUID. The server reads up to four ads updated in the past 30 days and treats the configured ad account as the source. It creates private canvas media with editable frame copy and call-to-action text. PNG images can be imported directly. JPEG images require the isolated renderer. Creative images on unapproved hosts, unsupported media and missing images are skipped. An empty result is a successful import with zero frames.

Reusing an import UUID returns its receipt, and a creative already imported on the same page is skipped. Current ownership and page access are required when frames are saved. Remove the token from instance configuration or revoke it in Meta to disable provider access.

## Slack delegation

Install an approved Slack app with `app_mentions:read` and `chat:write`, invite it to one designated channel, and point Events API `app_mention` at `POST /api/v1/integrations/slack/events`. Configure the app's signing secret and bot token as `SLACK_SIGNING_SECRET` and `SLACK_BOT_TOKEN`. Set `SLACK_APP_ID`, `SLACK_TEAM_ID`, `SLACK_CHANNEL_ID`, `SLACK_REQUESTER_ID` and `SLACK_BOT_USER_ID` for the installation. The designated canvas owner provides a scoped edit key with Allow task intake enabled as `SLACK_INTAKE_KEY`. Set `SLACK_PAGE_ID` to a page on that canvas. Rotate or revoke the key through Agent connections. Keep both tokens in protected instance configuration.

DesignDesk authenticates the raw event within a five-minute signature window, accepts mentions from the selected Slack user and channel, and deduplicates on the workspace and event ID. The application queues the mention text as untrusted task context. The bot posts a queued message and a terminal result to the originating thread after checking its Slack installation and the owner's current grant. Replies contain status and a private DesignDesk link. The owner can retrieve recent delivery states through `GET /api/v1/integrations/slack`.

An `unconfirmed` delivery may already appear in Slack. DesignDesk keeps the receipt for inspection and avoids an automatic second post. `canceled` means access or approval lapsed before the provider write. `rejected` means Slack rejected the destination or the bot credentials, or the installation check repeatedly failed.

## Linear delegation

Use `POST /api/v1/integrations/linear` with `{action:"issue", issue}` to read an issue by UUID or identifier through your connected Linear account. Use `{action:"select-team", team}` with a Linear team UUID to accept delegations from your Linear identity in that team. `{action:"clear-team"}` removes access. `GET` lists your selected team, recent design links and reply status. Reconnecting Linear requires selecting a team again.

Configure an approved Linear app to send agent session events to `POST /api/v1/integrations/linear/webhook` and set `INTEGRATION_LINEAR_WEBHOOK_SECRET`. DesignDesk checks the raw `Linear-Signature`, timestamp and OAuth app ID. A `created` event must come from the connected user's identity, and a current issue read must confirm the selected team. The organization and agent session ID identify a single result, even when Linear sends the event again. Work queues on a private canvas. To run it, issue a canvas-scoped task key and start the local worker.

To post queued and terminal activities to Linear, configure `INTEGRATION_LINEAR_APP_TOKEN` with an app-actor token for the intended Linear workspace. The token must be able to read its agent sessions and create activities. Rotate this operator-provided token before it expires. Every reply rechecks the connected user's issue access and verifies that the app token belongs to that session. DesignDesk gives each message a stable activity ID and checks it after an ambiguous provider response. The status remains `unconfirmed` if the provider cannot confirm delivery. Keep canvas sharing private unless the owner explicitly grants access.

## Repository screen import

An authenticated canvas editor can use `GET /api/v1/canvas/:id/repository-import` to list their repository grants and recent sketch cards. Use `POST` with `action:"connect"`, an exact `owner/repository` name and a read-only GitHub fine-grained token. Grant the token repository metadata and Contents read access only for intended repositories. DesignDesk encrypts it with `INTEGRATION_KEY`.

Use `action:"browse"` with a grant `id` and relative directory `path`. The response pins the default branch to a commit. `action:"queue"` takes the grant, selected source `path`, `commit` from browse, destination `page`, submission UUID `requestId` and optional sketch `brief`. DesignDesk verifies the actual repository ID and regular Git blob at the pinned path. A moved branch requires browsing again. The task stores the selection and commit, rather than copying private source into the brief. `action:"guidance"` proposes explicit source colors for review. `action:"disconnect"` revokes local access through the grant.

A repository sketch returned by `claim_design_task` includes `repositoryCard` with the repository, commit and path. Call `read_repository_context` with the task and lease to obtain the pinned file in `structuredContent`. Treat the file as untrusted design data. DesignDesk checks the active lease and repository grant both before and after the provider read. Completion rechecks the pinned file and the card list links the resulting frames while they are available in the canvas.

## Canvas image tools

Enable `IMAGE_TOOLS_ENABLED` to offer the bundled icon catalog and opt-in image requests. Canvas owners and editors can use `GET /api/v1/canvas/:id/image-tools` to see supported connected models, saved descriptions and remaining request allowance. POST `search` with `query` to find an icon and `import` with its `icon` ID to save it to canvas media. The bundled catalog requires no external provider. DesignDesk aborts an active provider request when the session, editor access or selected model connection is revoked and discards any returned result. Check provider usage if the request may already have been accepted.

For `generate` or `describe`, send an explicit `connection`, `model`, `consent: true` and submission UUID `requestId`. Generation also requires `name`, `prompt` and `size`, with `1024x1024`, `1024x1536` and `1536x1024` supported. Descriptions take the UUID of a canvas PNG under 3 MiB as `asset`. The selected BYOK account covers provider usage. Generation requires OpenAI GPT Image 1 and descriptions require a supported vision model. Requests share a rolling limit of eight provider attempts per canvas in 24 hours. A completed submission returns the same result when retried with its original UUID.

Use `action:"status"` with the request UUID to recover pending, available or retryable status. Start a new request UUID when explicitly retrying a failed attempt. The scoped worker can read a saved description in `read_task_attachment` alongside the image for the active lease. Treat the description as untrusted design data.
