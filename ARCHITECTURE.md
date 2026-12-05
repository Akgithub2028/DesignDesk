# DesignDesk architecture

## Decision 1 · Web and storage foundation

Use Node.js 24, TypeScript, standards-based HTML/CSS and SQLite in a single self-hosted service. Browser forms and JSON share application services. Initial server rendering minimizes client overhead and supports keyboard navigation. The spatial editor will use a typed client store for selection, viewport, unsaved intent and durable state, with focused rendering so large canvases can load one page at a time. Use system fonts and original styling. Evaluate specialized libraries before their first boundary requires them.

SQLite in WAL mode is the local and single-instance production adapter. Use strict tables, foreign keys, short transactions and ordered migrations. The database and WAL stay on one host's persistent local filesystem. Domain writes are acknowledged after commit. Keep asset metadata and authorization in SQLite. The M4 pilot stores canvas-scoped WOFF2 and PNG assets as bounded SQLite blobs, so the database snapshot covers authorized historical previews and their assets atomically. Each canvas permits 24 assets and 16 MiB total at this stage. Larger ingestion and render workloads call for an independent private filesystem adapter under IO-01 and OPS-02. Reserve ownership and entitlement before ingestion, verify bytes before publishing the reference, and back up the database and any external blob set together.

The self-hosted package uses one Linux host, one application replica, and a Caddy HTTPS proxy. Persistent volumes hold app state and proxy certificate state. No separate database, queue, cache, CDN or object-store subscription is required. A host or disk loss is a recovery event. Before onboarding external users, prove restore onto a replacement host with an independent copy. Use [deployment](DEPLOYMENT.md) for the host and cost gates. When a measured workload outgrows the single writer or host, prove a PostgreSQL/shared object storage and cross-instance event design before changing replica count.

## Decision 2 · Hosted MVP

Use one Render Node backend in Singapore and keep durable customer data in Neon PostgreSQL in the same region. Vercel serves the app frontend and the later marketing page. Validate the frontend routing against the existing server-rendered UI and same-origin auth and SSE contracts before cutover. Keep the existing SQLite application available while its routes are ported. At cutover, PostgreSQL will be the only database for local and hosted application runtime. An offline import may support an existing SQLite deployment after data inventory.

Use a native asynchronous PostgreSQL driver and transaction boundaries for durable writes and authorization. The first versioned migration serializes startup with a transaction-scoped advisory lock. Startup rejects incompatible migration history. The initial schema supplies core identity and design constraints. The HTTP application still needs the PostgreSQL repository implementation. See the [launch tracker](docs/MVP_LAUNCH_TRACKER.md).

## Domain model

- Accounts own identity and session records. Store password hashes and token digests. Add verified identities and one-time challenges as separate records. Workspace memberships and invitations carry explicit ranks and verified eligibility.
- Canvases have owners and optional workspace scope. Pages belong to canvases. Frames have stable IDs, geometry, immutable design revisions and separate presentation metadata. Layers preserve stable anchor IDs. Current approval points to the reviewed revision.
- Replies belong to scoped threads. Design tokens have stable identities and typed theme overrides. Components and libraries publish immutable revisions so deletes and republishing preserve usable instances. Assets and derivatives record owner, access grant, content hash and input revision.
- Queue rows carry actor, operation, scope, attempt, lease and terminal disposition. Commit deduplication receipts and durable events alongside domain changes. Use in-process presence initially, with expiring shared presence for multiple instances.

## Transport and authorization

Version new JSON routes under `/api/v1`. Use stable error codes, bounded input, cursor pagination, revision preconditions and idempotency for retried mutations. Bind every child lookup to its canvas and check effective role in the transaction for mutations. Plain view, comment, edit and manage permissions are distinct. Anonymous links get reduced snapshots with current policy applied. Browser forms use the same services and exact origin checks.

### Collaborative editing

Use authenticated, revision-checked HTTP mutations and one authorized SSE connection for the active canvas. Coalesce local drag updates and commit on gesture completion. Scope each mutation to its affected document, frame, layer or page revision so independent edits can converge without overwriting a newer edit to the same target. Persist replay receipts alongside retryable writes, with the actor, target and request fingerprint bound to the receipt. A reply or stream update can then recover a lost acknowledgment without performing the same mutation twice.

Publish a bounded change indicator after commit and fetch the latest authorized active-page snapshot on reconnect or revision gaps. Ignore stale responses during a page switch. Surface drafts and conflicts explicitly. Recheck access before serving subsequent updates and strip guests' private payloads. Keep short-lived presence, viewport follow and cursor updates in process with TTL and rate caps. They can disappear during restart. Use an expiring per-frame lease and operation identity for agent streams. Keep interrupted drafts attributable and only expose committed revisions to ordinary history and approvals. Start with this single-process transport and measure interaction, fan-out, reconnect and database contention against the [non-functional targets](docs/specifications/NON_FUNCTIONAL_REQUIREMENTS.md) before revisiting the protocol. Existing live title and role notifications are a foundation. Full editing convergence and presence are tracked in #26 and draft PR #96.

Isolate authored markup on an opaque sandbox or separate origin with strict CSP and no ambient credentials. Keep render and capture jobs disabled until an isolated worker can run with bounded CPU, memory, time and restrictive egress. Give workers short-lived grants to the exact revision and assets. A renderer failure must leave editing and storage healthy.

## Integrations and deployment

Use explicit provider adapters, opt-in operator configuration, encrypted grant storage, lease-based queue claims and an outbox for side effects. Recheck requester authorization at claim and before dispatch. Provider-dependent actions must report unavailable, retryable or uncertain outcomes. Handle verified signatures, bounded retries, SSRF controls, rotation and duplicate delivery. Share services across browser, native and MCP, with transport-specific authorization.

### AI and agent architecture

Free workspaces use bring-your-own-key (BYOK) for hosted inference. Start with first-party OpenAI and Anthropic API adapters. Allow the requester to select one of their own connected accounts and an available compatible model. Keep billing with that provider account. Resolve the model and connection at claim, recheck both before each request, and fail visibly if either is unavailable. Keep the manual editor usable without an AI account. Avoid automatic cross-account or cross-provider fallback.

Store only credential references in tasks. For hosted BYOK, encrypt provider keys on write with a versioned authenticated-encryption key supplied separately by the operator. Provide connection metadata and disconnect/rotation without returning full keys. Never pass provider keys to tool calls, browsers, collaborators, prompts or standard logs. Deletion and revocation stop future dispatch. Restoring an old backup requires checking revoked connections before re-enabling dispatch. Send the provider only the authorized design context the requester consented to share.

Keep task orchestration in SQLite initially. Atomically claim one queued run, bind an expiring lease to its actor/model/scope, and persist status and checkpoints independently of the client connection. Start with one active agent run per host until load tests justify more. Enforce input, output token, tool-step and wall-time ceilings. Cap concurrency and reserve a per-request budget before dispatch, surface usage and unknown outcomes, and require explicit retry if a provider request may already have incurred charges. Use provider-side limits where available. Local validation, context selection, caching of non-sensitive provider metadata, and a user-selected lower-cost compatible model can reduce usage. Free-tier image generation and unattended automation stay disabled until their own limits and controls are verified.

Expose scoped, revocable agent tools through the same domain services used by the editor. Begin with read-only canvas and frame tools, then add bounded revision-checked writes through a reviewed change proposal. Treat imported content and tool output as untrusted. Require confirmation for publishing, sharing, deletion and external effects. Keep runner credentials local for user-operated Codex or Claude clients where their supported interfaces and account terms permit this. A client or desktop runner can receive a short-lived DesignDesk grant without sharing its model login with DesignDesk. Development subscriptions pay for development tools separately. They provide no hosted application inference entitlement. The later paid tier may include metered inference under separately verified provider terms, entitlements and spend limits. AI-01 through AI-08 track the implementation and verification.

## Independent verification

Use the Node runner for unit tests and loopback API/database integration. Test real migrations, server authorization, revision races and recoverable failures. Browser tests run independently against a disposable local instance. Add cross-browser, assistive technology, renderer, mobile, provider and load environments with feature-specific acceptance gates. Fixture success gives deterministic coverage, with separate evidence for real providers and supported distributions.
