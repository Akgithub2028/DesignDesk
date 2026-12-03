# User workflows

Each row names the initiating event, prerequisite and actor, sequence and decisions, state or output, failure recovery and exit check. Full feature criteria are indexed in ACCEPTANCE_CRITERIA.md.

| Journey and trigger | Actor and prerequisites | Operations and decisions | Output, recovery and exit check |
|---|---|---|---|
| WF-01 Account entry or recovery | Guest, eligible email or provider | Follow home/deep link → choose signup, sign-in or reset → verify/challenge as required → restore authorized context → open welcome/home | Authenticated session or actionable challenge/refusal. New credentials replace old ones as appropriate; expired proof restarts recovery. Check ACC-01 through ACC-04. |
| WF-02 Find and organize work | Signed-in designer or workspace member | Search/filter/sort → open or create → name and choose personal/team scope → rename, move or duplicate under permitted role | Selected canvas or explicit empty/error state. Retry fetch, clear filters, resolve seat or access conflict. Check APP-01, APP-02, CAN-01, WSP-01. |
| WF-03 Author a screen manually | Editable page | Choose page/tool → draw frame/layers → edit source/values/text → arrange/align/group, paste content and apply guides → confirm save → inspect/undo/redo | Committed revision and visible selection. Invalid gesture cancels, stale operation reconciles, locked objects remain protected. Check CAN-02 through CAN-09. |
| WF-04 Collaborate live | Two authorized sessions with one editor | Join active page → subscribe → make edit → inspect remote presence → follow collaborator → disconnect/reconnect and reconcile | Common committed state, independent viewports until following. If access is removed, stop updates. Check COL-01, COL-02. |
| WF-05 Share and review | Canvas manager, visitor or reviewer | Determine workspace policy → invite or publish link → visitor may sign in for richer access → navigate to target → comment/reply/resolve where permitted | Role-specific result, deep link preserved; unauthorized action denied. Explicit revoke and viewer refresh. Check COL-01, COL-03, COL-04 and WSP-02. |
| WF-06 Manage workspace and plans | Workspace manager, invitee, optional payment provider | Create workspace → configure rules → invite → accept or auto-match email → choose roles and seat count → reconcile checkout/revocation/deletion | Membership and entitlement updated; pending invites visible. Handle capacity and payment failures without losing existing design access. Check WSP-01 through WSP-03. |
| WF-07 Build and present prototype | Editor authors, authorized viewer plays | Define start and hotspots → choose trigger/action/target/overlay behavior → inspect broken targets → play and navigate → optionally comment | Live playable design and permitted feedback. Missing target flags or safe fallback. Check PRT-01, PRT-02. |
| WF-08 Reuse design system | Canvas editor and eligible library publisher | Add font/assets → create tokens/themes/guide → create reusable component and overrides → publish version → consumer previews and updates | Linked renders and independent detach. Conflict or incompatible updates display a report without destroying local work. Check LIB-01 through LIB-05. |
| WF-09 Bring external designs in | Canvas editor with applicable source rights | Pick file, web, capture, repo or Storybook → select scope → preflight → queue/capture → inspect imported designs and notes → repeat sync if supported | Renderable assets/designs and status. Skip unsupported entries or surface scope/fidelity/fetch error with retry. Check IO-01 through IO-06 and IO-09. IO-08 remains outside public-snapshot parity. |
| WF-10 Approve and deliver | Editor, then viewer/developer or permitted agent | Review latest revision → approve → query approved candidates → export or fetch current source → implement on downstream side | Auditable current sign-off and expected frame revision. Stale approvals conflict; design changes require new review. Check COL-05, CAN-09, IO-07, CLI-01. |
| WF-11 Publish gallery or derivative | Authorized owner/publisher | Review policy → publish eligible canvas or explicitly share output → guest or account opens eligible surface → unpublish/revoke where supported | Listing/copy or artifact URL. Effective access evaluated on reopen; disclose derivative policy and copy independence. Check COL-06, IO-07. |
| WF-12 Run a design agent | Eligible requester with runner or external client | Provide brief/scope/role/context → enqueue → pick authorized model → claim → stream edits/status → inspect, stop or give feedback → finish/retry | Persisted design and attributable terminal status. A failed provider, unavailable runner or lost permission yields actionable outcome. Check AI-01 through AI-08. |
| WF-13 Run workflow or receive provider delegation | Authorized owner, enabled configuration and source trigger | Validate event/schedule → dedupe → pull content or start design task → wait → report output and post optional handoff | Run history and design/provider links. A stale approval stops remaining steps. Check AUT-01, AUT-02 and INT-01 through INT-04. |
| WF-14 Subscribe to events | Account owner or valid canvas-scoped tool client | Choose permitted scope/events/destination → receive signing secret → test → verify delivered event → rotate or revoke | Signed deliveries with stable IDs and tracked retries. Revoked access suppresses future delivery. Check INT-05. |
| WF-15 Work outside the browser | Desktop, IDE, CLI, capture extension or mobile user | Select instance → authorize/handoff → choose canvas → edit, inspect, export, capture or monitor via supported subset | Same scoped canvas state; local cookies/grants isolated by instance. Resolve stale conditional push or reauthorize expired grant. Check CLI-01 through CLI-04 and MOB-01 through MOB-03. |
| WF-16 Operate and support | Verified admin or operator | Start/migrate and verify dependencies → observe health and issues → adjust allowed policies → optionally open auditable support session → restore/degrade/recover | Clear readiness, operational status and action audit. Failed migration or dependency is identifiable; support view cannot change data. Check ADM-01, ADM-02 and OPS-01 through OPS-03. |

```mermaid
flowchart LR
  A[Draft] --> B[Review settled revision]
  B --> C[Approved]
  B -->|Revision changed| A
  C --> D[Developer export or workflow]
  C -->|Design changed| E[Needs review]
  E --> B
  C -->|Approval removed| A
  D -->|Approval invalidated during workflow| F[Stop remaining steps]
```

```mermaid
flowchart LR
  A[Authorized brief] --> B[Queued]
  B --> C[Claimed by eligible runner]
  C --> D[Progress and draft edits]
  D --> E[Settled design and completion]
  B --> F[Waiting for eligible runner]
  C --> G[Failed or stopped]
  D --> G
  G -->|Explicit retry| B
  E -->|Scoped feedback| B
```
