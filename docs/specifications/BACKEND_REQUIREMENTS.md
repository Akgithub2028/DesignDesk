# Backend requirements

## Functional responsibilities

- Apply session, tenant, direct membership, role, link and ownership rules consistently across HTTP, live updates, imported content, downloads and agent tools. Revalidate on writes and sensitive reads. Keep guest response shapes intentionally reduced.
- Use durable persistence for accounts, canvases, frames and history, permissions, components, tokens, assets, queued work and integration state. Presence, cursor and provisional drag signals are short-lived. Make edits, ordering, approvals and multi-item changes recoverable across restarts.
- Persist collaboration events or equivalent revision information sufficient for a resync. Avoid replaying intermediate drafts as accepted edits. Load the active page independently of large inactive pages and defer large frame bodies where practical. Bound indexes, lists, event buffers and working sets.
- Validate all external inputs including coordinates, markup size, media bytes/type, remote URLs, AI tool arguments, webhook requests and revision preconditions. Reject conflicts with recovery data when safe. Use explicit user-visible status rather than hiding errors or retrying ambiguous external side effects.
- Handle browser-based render/capture jobs independently from ordinary CRUD. Fonts, assets, viewport dimensions, selected frame/layer, scale, theme and version influence output. Use bounded capacity and revision/dependency-aware caching, short public freshness where supported, immutable asset delivery where eligible and safe renderer eviction.
- Run resumable background operations for task dispatch and terminal cleanup, email coalescing, image annotation, Storybook/import acquisition, providers' incoming jobs, scheduled and approval workflows, webhook retry and native status. Cap attempts/time/parallelism and log correlated milestones. Attribute provider costs to the authorized requester. Protect pending tasks and write completion on shutdown.
- Separate logical write privileges from job worker ability. A worker gets explicit resource, action, actor, run and expiry. Explicit cancellation stops new effects as soon as observed; already completed external effects stay visible.

## Observed bounds and operational semantics

| Requirement area | Observed behavior to preserve or evaluate |
|---|---|
| Automation | Daily, weekday and weekly schedules in selected time zones; up to six steps; one active run; group up to ten approval events, process each once. Agent step times out after an hour, and history is bounded. Match time-zone and ordering behavior. |
| Rendering and ingestion | PDF output caps at 40 frames. Frame document and CSS/capture work are bounded. Thumbnail freshness and render rate limits are separate from authenticated edit access. |
| Assets and library | Free and paid asset limits differ with billing enabled (5 MiB versus up to 100 MiB for image uploads in inspected plan logic). Free font library allows two families, subject to supported format/size; upload tickets can impose smaller independent caps. |
| Design system | Up to 500 tokens and 500 component definitions per canvas under inspected limits; bounded theme count, nesting and revisions. Storybook jobs bound selected components, variants and CSS work and report per-item limitations. |
| Email | No SMTP means mail-dependent production actions are unavailable or must use an operator-approved development substitute. Comment delivery coalesces missed activity. Disabling optional email should leave core design work usable. |
| Billing | Billing-off deployments allow shared workspaces without checkout. Active, trialing or payment-retrying workspaces can grow in the observed policy. Inactive workspaces retain access to existing work. Prevent seat changes below required occupancy; reconcile with provider truth. |
| Public derivatives | Reference supports unauthenticated rendering at an opaque frame-image address and public immutable asset delivery. Treat this as separate from editor sharing. Explicit publication or expiring grants are proposed privacy improvements. |

## Deployment surface

A local or self-hosted installation can run with embedded persistent storage plus local assets. A production deployment needs a durable shared database, persistent asset storage, trusted canonical TLS origin, job execution and browser-render capacity. Preserve long-lived sessions and realtime transport. For a frontend hosted on a request-scoped platform, place sustained realtime connections, long renders and work dispatch in infrastructure that supports those lifetimes, or choose approved managed equivalents. SMTP, social/OIDC, payment, stock/images, analytics, platform push and each external integration are conditional. Health probes distinguish process, write/storage and renderer state. The independent stack and service boundaries remain Phase II decisions.
