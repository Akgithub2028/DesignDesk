# Development roadmap

| Milestone | Scope | Exit gate |
|---|---|---|
| M0 | Requirements intake and traceability | All 12 documents reviewed; 67 exact IDs reconciled or discrepancies reported |
| M1 | Architecture and foundation | ADRs, reproducible local build, CI and test harness |
| M2 | Identity, persistence and access control | Auth and isolation tests, migrations |
| M3 | Core product vertical slices | Required core workflows pass acceptance tests |
| M4 | Original UX and remaining features | Responsive accessible UI and feature coverage |
| M5 | Advanced integrations and exports | Real integration checks or explicit blockers |
| M6 | Quality, security and licensing | Independent regression and production checks, approved source licensing, and audited package notices |
| M7 | Release and deployment | Production build and owner approval |

This sequence is provisional until the specifications are available. No feature counts or completion claims may be invented. Track each actual feature in an issue and traceability matrix. Use GitHub Projects views for roadmap, backlog and active work; if unavailable, use issues and STATUS.md.

## Implementation order after intake

M1 establishes a reproducible service, migrations and health checks. M2 starts with account entry and private resources, then adds explicit roles and policy transitions. M3 builds page and frame editing, revision preconditions, reconnect and collaboration on that foundation. M4 extends the editor and design systems. M5 adds provider adapters, file formats, native clients and bounded automation. M6 and M7 verify release risks and deployment separately. See the [handoff review](SPECIFICATION_REVIEW.md) and [tracker](../IMPLEMENTATION_TRACKER.md) for dependency cycles and exact feature assignments.

## M3 core editor acceptance

M3 covers discovery and canvas lifecycle, revision-checked canvas editing and personal undo, realtime updates and presence, pinned conversations and activity digests, frame review and replay, and authenticated prototype authoring and playback. The [implementation tracker](../IMPLEMENTATION_TRACKER.md) has the feature-level test evidence.

Agent replies to mentions and automated actions triggered by approval remain part of the M5 integrations. Live mail relay validation, public hosting and off-host recovery remain release work under M7.

## M4 editorial and design-system acceptance

M4 adds appearance and language preferences, starter onboarding and feedback, scoped community gallery copying, typed tokens and themes, linked component instances, workspace releases, canvas fonts and media, and reviewable design guidance. See the [implementation tracker](../IMPLEMENTATION_TRACKER.md) for feature-level evidence.

Automated design-memory distillation belongs to AI-02. Larger asset ingestion and renderer-backed document exports remain under IO-01, IO-07 and OPS-02. The free pilot uses bounded local assets and self-contained HTML frame export.

## M5 import and renderer sequence

Validated SVG and approved image URLs are available as private canvas media through IO-01. IO-02 places SVG and selected PDF pages as frames. The isolated renderer supports revision-bound PNG and PDF exports under IO-07 and static site capture under IO-03. CLI-04 opens a scoped MCP preview in the editor. OPS-02 adds bounded live image caching and durable SQLite media objects for the single-host target. CLI-03 tracks user-permitted browser-tab capture. See the tracker for provider and platform prerequisites.

Repository-assisted screen import and exact-revision worker context are merged under IO-05 and IO-09. The [M5 verification status](STATUS.md#5-december-2026--m5-verification-status) tracks the remaining provider, native and pilot gates.

Scoped Linear and Slack delegation, Meta imports, and revision-linked GitHub tickets are on main. The [provider acceptance record](STATUS.md#5-december-2026--m5-provider-implementation-acceptance) lists the fixtures and the remaining live checks. Browser-approved desktop links, native design access and native task polling are on main. Linux desktop packages support operator signing and verified user-initiated updates. Android is the mobile acceptance target for M5. [Android task notifications (#70)](https://github.com/Akgithub2028/DesignDesk/issues/70) passed the API 33 permission and cleanup checks. [The iOS client (#68)](https://github.com/Akgithub2028/DesignDesk/issues/68) is deferred to the backlog.

## M6 release gate

OPS-03 #74, ADM-01 #73 and ADM-02 #75 shipped on main. The [M6 gate](https://github.com/Akgithub2028/DesignDesk/issues/7) covers regression, production package verification, first-party Apache-2.0 approval and the [license inventory](../LICENSE_AUDIT.md). M7 retains public hosting, publication approval and review of any redistributed upstream binaries.

## Hosted MVP sequence

Follow the [launch tracker](MVP_LAUNCH_TRACKER.md) for PostgreSQL, the Render backend, the Vercel app frontend, and PNG and PDF acceptance under M7 #8. The Vercel marketing page follows verification of the hosted editor.

## Self-hosted sequence

1. The #8 package uses the OPS-01 storage and startup foundation. Local HTTPS, SSE, durable restart and backup/restore passed in Compose. Confirm free hosting eligibility, public TLS and replacement-host recovery before launch.
2. Finish COL-02 (#26) on the existing realtime workstream. Validate reconnect, save acknowledgment, scoped presence, stream ownership, and bounded capacity through the production proxy before external onboarding.
3. Use IO-01 (#46) for bounded canvas ingestion, quota checks and authorized asset references. OPS-02 (#49) supplies isolated rendering and local media objects in the same SQLite backup as the design. Establish operational limits and redacted monitoring with OPS-03 (#74).
4. Deliver scoped MCP tools with AI-07 (#45), then build the first leased, bounded BYOK workflow across AI-01 (#41), AI-03 (#43) and AI-04 (#44). Add context roles and a user-operated runner through AI-02 (#42) and AI-05 (#50). Enable providers only after fixture and live-account verification. Workspace billing (#71) and subscription workers (#72) remain open for post-MVP work. The free launch does not require a payment provider. Razorpay Payment Links are a candidate for a future India-first billing pilot.

The PostgreSQL collaboration slice passed local acceptance under [M7 #8](https://github.com/Akgithub2028/DesignDesk/issues/8). The next hosted engineering stage is MVP-05 for revision-bound PNG and PDF export. Public proxy verification remains part of MVP-07. [Hosted MVP tracker](MVP_LAUNCH_TRACKER.md)
