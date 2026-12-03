# Data requirements

These entities describe information and relationships. The implementation can choose its own physical tables, event storage and libraries.

| Domain entity | Required information and cardinality | Ownership, lifecycle and integrity |
|---|---|---|
| Account and identity | Person, verified email status, profile, one or more linked identities, sessions, preferences and optional admin/support attribution | Unique eligible identities, revoke on deletion/sign-out where applicable, proof before email/email-derived privilege changes |
| Workspace and membership | Workspace, owning/admin roles, member links, pending normalized email invitations, link/library policy, subscription and seats | One eligible role per member, no uncontrolled loss of owner, invitations consume at most once, workspace deletion safely releases member designs |
| Canvas and share access | Owning user, optional workspace, memberships, link policy, listing status and source/reuse lineage as needed | Private initial state, role computed at request time, filtered by scope, copy gets independent IDs and excludes scoped credentials |
| Page, guide and flow entry | Ordered pages, optional background, page-specific guides and optional start frame | Every frame belongs to an eligible page of its canvas; handle removal and legacy unmapped data; start references valid in scope |
| Frame and layer | Frame page, geometry, ordering, content, name, visibility/lock, stable anchor identity or equivalent, revision | Scoped uniqueness; validated typed geometry; frame and layer operations preserve consistent ordering/relationships and reject stale write |
| Revision and approval | Frame revision, content/geometry sufficient to restore and attribute; current approval state and actor/cause | Restore creates a new current revision; design edits and approval transition together; approval points to the exact reviewed content |
| Comment thread | Canvas/page/frame/element or spatial anchor, author, ordered replies, mentions, resolution, linked agent work where applicable | Parent/reply/anchor scope validated; preserve thread when layer moves or disappears; update delivery recipients from current permission |
| Design system and guide | Tokens/themes/aliases, definitions/revisions, typed overrides, component instances, shared releases, fonts, pinned designs, decisions and proposal state | Validate cycles and dependencies; renames preserve references; released snapshots and active references remain usable after upstream deletion; edited provenance retained |
| Asset and derivative | Typed size-bounded blob or URL, entitlement/context, immutable identity, render input revision/variant and dependency identities | Access policy applies independently to web asset, download and explicit public derivative; handle removal without breaking references still in use |
| Model, client and integration grant | Account/provider, capability, label, key reference, authorization and expiry/revocation state | Sensitive values in encrypted/protected custody; project resources hold only scoped references; one-time exchange, revoked access fails |
| Task and feedback | Requester, scope, selected agent/runner/model, input, ordered stages, status, usage, output links, feedback and actor/time | Queue claim exclusive; interrupted attempts traceable; usage attribution consistent with accepted attempt; retry preserves original intent |
| Automation and event delivery | Trigger/clock/approved revision, configuration, step instances/history, external IDs, durable receipts, webhook attempts | One active run per definition, receipt survives history pruning, atomic state/claim changes, retry effects safely deduplicated |
| Activity and native delivery | Actor/time, domain event summary, notification preference, registered device, last valid delivery state | Respect current authorization; expire transient presence and device grants; minimize retained content |

## Query and transaction requirements

Retrieve accessible recent canvases by role/owner/workspace, searchable titles and stable ordering, active-page frame metadata and content on demand, component usage and released revisions, current approvals, task state, chronological activity and history. Bound and paginate large lists. Each lookup involving a child ID must confirm the parent scope. Keep full-text search expectations separate from titles/layer names and filtering.

Make permission/policy changes, approval invalidation, related page/frame changes, workflow claim/dedupe and applicable billing updates atomic or externally consistent. Persist expected revision and/or idempotency key on retryable operations. Explicitly represent indeterminate external side effects. Asset writes and reference updates require recoverable cleanup when only one side succeeds. Account deletion revokes grants and preserves shared resources under a verified ownership policy.

## Retention and migrations

The snapshot shows bounded histories in parts of the system, including 20 component revision entries and up to 100 completed automation runs. Approval deduplication receipts survive run-history cleanup until their automation is removed. Presence and cursors are ephemeral. Published designs and assets have independent lifetimes. A uniform policy for revision time-to-live, cross-service backups, usage logs and privacy retention was not established. Define deployment policy, deletion exceptions, audit access and backup expiry before release.

Support fresh creation and successive migrations. Prove backups, restore and restart, verify old records gain a valid page, safe defaults for new approval/sharing features and stable links as far as possible. Test incompatible plugin/client and provider changes. Reconcile old tokens or capabilities without upgrading their access. Independent implementation does not assume migration of reference datasets or account records.
