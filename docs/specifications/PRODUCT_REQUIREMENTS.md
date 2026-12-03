# Product requirements

## Purpose

Provide a collaborative design workspace where people and authorized AI agents create editable screens, build a reusable design system, review work, and hand approved designs to developers. A screen can be edited visually, inspected as web markup, shared with teammates, played as part of a prototype, and exported. Manual design remains usable when AI and external integrations are disabled.

| Persona | Primary outcome | Typical permission |
|---|---|---|
| Designer | Start from an empty canvas, existing content, components or an AI brief and iterate | Canvas editor |
| Reviewer | Inspect a design, run a prototype, leave anchored feedback and discuss revisions | View, comment or editor grant |
| Developer | Find currently approved screens, inspect structure and style, export or sync files | Authorized viewer/editor or delegated tool client |
| Workspace lead | Organize shared canvases, manage seats/membership, publish libraries and set link policy | Workspace owner or administrator |
| Automation owner | Connect tools and turn approvals or schedules into bounded design and handoff workflows | Account owner plus destination permissions |
| External guest | Inspect a shared design without an account | Read-only live canvas with reduced data |
| Operator/support | Configure and maintain an instance and diagnose reported account issues | Deployment operator or verified instance administrator |

## Scope and sequencing

- P0 establishes identity, canvas and page editing, save/reconnect, collaboration roles and self-hosting.
- P1 adds approvals, history, prototypes, design systems, assets/exports and AI through supported provider contracts.
- P2 covers extended import, integrations, automation, workspace billing and publishing, CLI, native platforms and operational refinements.
- P3 records exploratory or inaccessible capabilities. Hosted-only design bridges are outside public-snapshot parity. Conditional model and store distributions depend on supported provider agreements and distribution approvals. Priorities guide sequencing and preserve all confirmed requirement IDs for eventual parity review.

Capabilities marked **S** are supported by public-snapshot evidence such as routes, tests or documentation. Evidence can be conditional on operator setup. **H** means the capability is documented for a hosted product and lacks an open implementation contract. **P** means a proposed requirement for the independent product. A snapshot status is separate from execution evidence. The handoff leaves stack, naming, visual identity, API paths and physical storage open to independent design.

## Journeys and success measures

- A designer can create, revisit and edit a private design without external SaaS credentials. An interrupted network connection never silently discards a confirmed edit.
- A reviewer can move from a shared URL to the intended screen or thread with correctly enforced rights. A signed-out visitor sees only the permitted design surface.
- A developer can identify the revision that received sign-off, export or pull it and detect when a subsequent design edit requires review.
- An agent can create or revise designs with the same permission ceiling as its requester. Its work is observable, attributable and cancellable.
- A team can reuse components and design tokens, understand what changed, and recover previous designs without rewinding other users' work.
- An operator can distinguish storage, renderer and provider failures, start without optional providers, and recover data with tested procedures.

## Scope boundaries and proposed improvements

Public evidence covers a separate hosted marketing experience only indirectly. Application routes and self-hosted functionality define parity. Community sharing, public image links, provider subscription sign-in and analytics merit explicit privacy or approval decisions. Preserve the observed use cases with explicit image-publishing consent, safer authenticated preview defaults, supported provider APIs, and configurable data retention. Pricing, branding, marketing copy, icons, templates, provider prompts and native installer signing identities are independent release decisions.

See FEATURE_INVENTORY.md for per-feature inputs, behavior, privileges and checks. See FEATURE_TRACEABILITY_MATRIX.md for ownership by specification and acceptance coverage.
