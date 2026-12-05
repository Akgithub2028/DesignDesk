# DesignDesk — Agent instructions

## Scope and authority
Work only in Akgithub2028/DesignDesk. The approved implementation-neutral specifications in docs/specifications/ are the product authority. Read all twelve documents before architecture or implementation. If absent, stop application development and report the missing handoff; do not infer the 67 feature IDs or requirements. Do not fetch any external reference application or its implementation. Independently design and implement the product. Keep private provenance evidence outside this public repository. Preserve all legally required third-party notices; First-party files are licensed under Apache-2.0. Third-party components retain their own terms.

## Start every session
1. Read this file, README.md, docs/ROADMAP.md and docs/STATUS.md; inspect git status and latest commits.
2. Inspect open repository issues, current PRs and available project-board status. Use the issue backlog and feature traceability matrix as authoritative work tracking; the board is a visualization, not a second source of truth.
3. If specifications are available, map every exact feature ID to an issue and acceptance criteria. Do not create duplicates. Treat unverified integrations as unverified.
4. Select the highest-priority unblocked issue, check dependencies, and state scope and verification plan. Work in a dedicated branch, e.g. feat/123-canvas-persistence. Do not overwrite existing work.
5. Implement a complete vertical slice, including tests, migrations, error paths and docs where relevant.

## Engineering requirements
Choose the stack via a documented architecture decision after reading the specs. Prefer independently written modular, typed, secure, maintainable code. Design an original frontend and visual identity. Never expose secrets or commit real credentials. Validate inputs and authorization server-side, enforce data isolation, and test negative paths. Audit code, dependency and asset licenses before adoption; avoid incompatible copyleft dependencies. Complete the applicable artifact and license review before publication. Follow the hosted MVP target in DEPLOYMENT.md and docs/MVP_LAUNCH_TRACKER.md. Use Neon PostgreSQL for durable state and one Render service for the backend and browser frontend. Keep hosted signup closed until its acceptance gates pass. Verify current hosting and provider terms, use BYOK for free-tier AI, and keep hosted deployment gated pending release approval. Obtain owner authorization before provisioning, deployment or introducing any operator-paid service. Update the roadmap, status, implementation tracker and traceability evidence when a deployment or feature milestone changes.

## Workflow and evidence
- Keep one active issue per agent unless tasks are independent. Use Backlog, Ready, In progress, Testing, Review, Blocked and Done when board access exists. If inaccessible, use issue comments and docs/STATUS.md.
- Use Codex with codex@users.noreply.github.com as the author of Codex-created commits. Use small truthful commits. Create a PR referencing the issue, summarize changes, tests actually executed and known limitations. Do not merge, deploy or publish a release without owner authorization.
- Run applicable lint, type checks, tests and production builds; do not fabricate results or mark mock integrations complete.
- Mark Done only after acceptance checks pass and changes are merged; use a closing issue reference in the PR. A blocked issue must state its dependency and next action.
- Update docs/STATUS.md with exact issue IDs, feature IDs, commands/results, blockers and next actionable work before ending each session. Update the traceability matrix with implementation and test evidence. If board and repository diverge, reconcile and disclose.
- Never force-push, delete unrelated files, modify repository visibility, or access credentials without authorization.

## Resume the hosted MVP

- Start with [M7 #8](https://github.com/Akgithub2028/DesignDesk/issues/8), then read [the launch tracker](docs/MVP_LAUNCH_TRACKER.md) and the latest [status entry](docs/STATUS.md). Check the current PR and CI before branching. Use the tracker task IDs in commits and PR descriptions.
- Port routes to native asynchronous PostgreSQL by user journey. Migrate the authorization queries and writes together and test transaction rollback, concurrent requests, restart and cross-account denial. Keep reviewed migrations immutable and add a migration for each durable schema change.
- Use PostgreSQL as the only database for hosted and local application runtime at cutover. Keep the legacy SQLite stack runnable during the staged migration. Add new hosted persistence in PostgreSQL. Treat any legacy data import as an explicit operator action.
- Deploy the backend to Render after the PostgreSQL startup cutover. Build the browser app after backend acceptance and serve it from that same origin. Defer the marketing page and PNG/PDF export for the first release. The free MVP excludes billing, paid subscriptions and a separate backup service.
- Reuse the existing Render frontend service and its connected deployment branch. [Render update workflow](DEPLOYMENT.md#update-the-existing-service)
- Run the PostgreSQL fixture on a fresh disposable loopback database. Record the next unfinished task, exact verification commands and results, and any deployment dependencies in the launch tracker and status before handing off. Keep hosted database credentials in Render settings only.

## Definition of done
Acceptance criteria mapped and satisfied; tests run and evidence recorded; lint/typecheck/build pass where applicable; security and license risks resolved or explicitly blocked; relevant docs updated; PR reviewed and merged before issue completion.
