# License audit

Apache-2.0 is the intended release license. Release review remains open.

The new application is written from the functional handoff. The private provenance record is excluded. Initial UI uses system fonts, CSS and first-party markup, with no bundled stock graphics, third-party font files, templates or external trackers.

The initial runtime uses Node's standard library with no installed npm production packages. TypeScript, ESLint, typescript-eslint and Node declarations are development tools. Review all resolved licenses, their notices, the Node runtime distribution obligations and build/test tools before distributing any bundled artifacts. Validate installed results against the lockfile and re-review new asset, provider, renderer and native dependencies before adoption.

The official license and final notice file are release deliverables contingent on completing that review.
