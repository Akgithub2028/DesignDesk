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


Canvas owners can use `GET /api/v1/canvas/:id/access` to list direct grants. `POST /api/v1/canvas/:id/access` accepts `{ "action": "grant", "email": "...", "role": "view" }` to create or update a grant, or `{ "action": "revoke", "member": "..." }` to remove the grant for that account ID from the current canvas. Valid grant roles are `view`, `comment` and `edit`. All three permit reading. Only `edit` permits title changes. Owners alone can list and manage collaborators. Comment posting is tracked independently. A revoked account loses access on its next HTTP request.

### Canvas share links

Owners manage the current share link through `GET /api/v1/canvas/:id/share` and `POST /api/v1/canvas/:id/share`. GET returns its role, with `null` when sharing is off. POST accepts `{ "action": "generate", "role": "edit" }` or `{ "action": "revoke" }`. Generating or replacing a link returns a new URL. Settings queries expose only the role, so copy the URL from the creation response.

`GET /share/:token` serves a reduced browser view. Guests can read the canvas title and starting page. Signed-in visitors use the link's role, subject to any existing direct grant. `POST /share/:token` changes the canvas title only if the visitor has a valid session and Editor access on that route, with the normal Origin check. Link credentials grant no ordinary API, member-management or search access. Replacing or disabling the link immediately blocks subsequent requests on the old URL. It does not remove direct grants.
