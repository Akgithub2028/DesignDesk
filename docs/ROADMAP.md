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
