# DesignDesk architecture

## Decision 1 · Web and storage foundation

Use Node.js 24, TypeScript, standards-based HTML/CSS and SQLite in a single self-hosted service. Browser forms and JSON share application services. Initial server rendering minimizes client overhead and supports keyboard navigation. The spatial editor will use a typed client store for selection, viewport, unsaved intent and durable state, with focused rendering so large canvases can load one page at a time. Use system fonts and original styling. Evaluate specialized libraries before their first boundary requires them.

SQLite in WAL mode is the local and single-instance adapter. Use strict tables, foreign keys, transactions and ordered migrations. For multi-instance production, add a tested PostgreSQL adapter and shared object storage. Keep tier-specific behavior under the same service contracts. Revisit SQLite contention and per-page payload size against defined workloads before scaling.

## Domain model

- Accounts own identity and session records. Store password hashes and token digests. Add verified identities and one-time challenges as separate records. Workspace memberships and invitations carry explicit ranks and verified eligibility.
- Canvases have owners and optional workspace scope. Pages belong to canvases. Frames have stable IDs, geometry, immutable design revisions and separate presentation metadata. Layers preserve stable anchor IDs. Current approval points to the reviewed revision.
- Replies belong to scoped threads. Design tokens have stable identities and typed theme overrides. Components and libraries publish immutable revisions so deletes and republishing preserve usable instances. Assets and derivatives record owner, access grant, content hash and input revision.
- Queue rows carry actor, operation, scope, attempt, lease and terminal disposition. Commit deduplication receipts and durable events alongside domain changes. Use in-process presence initially, with expiring shared presence for multiple instances.

## Transport and authorization

Version new JSON routes under `/api/v1`. Use stable error codes, bounded input, cursor pagination, revision preconditions and idempotency for retried mutations. Bind every child lookup to its canvas and check effective role in the transaction for mutations. Plain view, comment, edit and manage permissions are distinct. Anonymous links get reduced snapshots with current policy applied. Browser forms use the same services and exact origin checks.

Use HTTP writes and authorized server-sent updates for change notifications. Reconnect reads a known revision and recovers a snapshot after missing events or expired cursors. Keep pending edit intent visible on conflicts. Separate ephemeral cursor/viewport traffic from durable updates. Isolate authored markup on a dedicated origin or opaque sandbox with strict CSP and no ambient credentials. Renderer workers get time-limited scoped read inputs and restrictive egress. Keep untrusted markup out of trusted HTML.

## Integrations and deployment

Use explicit provider adapters, opt-in operator configuration, encrypted grant storage, lease-based queue claims and an outbox for side effects. Recheck requester authorization at claim and before dispatch. Provider-dependent actions must report unavailable, retryable or uncertain outcomes. Handle verified signatures, bounded retries, SSRF controls, rotation and duplicate delivery. Share services across browser, native and MCP, with transport-specific authorization.

Run SQLite on persistent local storage for self-hosting. Vercel can serve the browser tier after its static/client build is separated from API, realtime and worker processes. Host those sustained processes alongside PostgreSQL and object storage when multi-instance use is needed. See [deployment](DEPLOYMENT.md) for current limits and planned gates.

## Independent verification

Use the Node runner for unit tests and loopback API/database integration. Test real migrations, server authorization, revision races and recoverable failures. Browser tests run independently against a disposable local instance. Add cross-browser, assistive technology, renderer, mobile, provider and load environments with feature-specific acceptance gates. Fixture success gives deterministic coverage, with separate evidence for real providers and supported distributions.
