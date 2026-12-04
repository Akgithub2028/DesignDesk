# Development roadmap

| Milestone | Scope | Exit gate |
|---|---|---|
| M0 | Requirements intake and traceability | All 12 documents reviewed; 67 exact IDs reconciled or discrepancies reported |
| M1 | Architecture and foundation | ADRs, reproducible local build, CI and test harness |
| M2 | Identity, persistence and access control | Auth and isolation tests, migrations |
| M3 | Core product vertical slices | Required core workflows pass acceptance tests |
| M4 | Original UX and remaining features | Responsive accessible UI and feature coverage |
| M5 | Advanced integrations and exports | Real integration checks or explicit blockers |
| M6 | Quality, security and licensing | Independent tests, audit and remediation |
| M7 | Release and deployment | Production build and owner approval |

This sequence is provisional until the specifications are available. No feature counts or completion claims may be invented. Track each actual feature in an issue and traceability matrix. Use GitHub Projects views for roadmap, backlog and active work; if unavailable, use issues and STATUS.md.

## Implementation order after intake

M1 establishes a reproducible service, migrations and health checks. M2 starts with account entry and private resources, then adds explicit roles and policy transitions. M3 builds page and frame editing, revision preconditions, reconnect and collaboration on that foundation. M4 extends the editor and design systems. M5 adds provider adapters, file formats, native clients and bounded automation. M6 and M7 verify release risks and deployment separately. See the [handoff review](SPECIFICATION_REVIEW.md) and [tracker](../IMPLEMENTATION_TRACKER.md) for dependency cycles and exact feature assignments.

## M3 implementation order

M3 currently builds on authorized canvas discovery, page lifecycle, frame documents, and saved frame review. The implementation tracker records which acceptance cases are complete.

1. Finish the spatial editor (CAN-03 and CAN-04), drawing and grouping (CAN-05), typography (CAN-06), and selection and clipboard workflows (CAN-07). Extend isolated rendering and confirm that nested content remains stable through edits and copying.
2. Extend revision-aware undo (CAN-08) to pages, layers and guides. Verify concurrent edits, save acknowledgment and reconnect before adding transient presence and following (COL-02).
3. Add anchored discussion, replies and notifications (COL-03 and COL-04), and finish history replay and approval handoff (CAN-09 and COL-05) as their stream and delivery dependencies are available.
4. Build prototype authoring and authenticated playback (PRT-01 and PRT-02). Use the resulting prototype graph to complete the CAN-01 copy/remap edge case. Verify the complete journeys before closing M3.

## Free production sequence

1. Prepare and test the single-host Linux release path for #8 using the OPS-01 storage and startup foundation. Demonstrate HTTPS proxying, durable data across restart, and backup/restore. Confirm current hosting eligibility and replacement-host recovery before launch.
2. Finish COL-02 (#26) on the existing realtime workstream. Validate reconnect, save acknowledgment, scoped presence, stream ownership, and bounded capacity through the production proxy before external onboarding.
3. Add private filesystem asset storage and quotas with IO-01 (#46), then isolated rendering with OPS-02 (#49). Establish operational limits and redacted monitoring with OPS-03 (#74).
4. Deliver scoped MCP tools with AI-07 (#45), then build the first leased, bounded BYOK workflow across AI-01 (#41), AI-03 (#43) and AI-04 (#44). Add context roles and a user-operated runner through AI-02 (#42) and AI-05 (#50). Enable providers only after fixture and live-account verification. Subscription workers and included inference remain later paid-tier work with separate provider approval (#72, #71).
