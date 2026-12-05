# License audit

Apache-2.0 is the intended release license. Release review remains open.

The new application is written from the functional handoff. The private provenance record is excluded. Initial UI uses system fonts, CSS and first-party markup, with no bundled stock graphics, third-party font files, templates or external trackers.

The initial runtime uses Node's standard library with no installed npm production packages. TypeScript, ESLint, typescript-eslint, Playwright Core and Node declarations are development tools. Review all resolved licenses, their notices, the Node runtime distribution obligations and build/test tools before distributing any bundled artifacts. Validate installed results against the lockfile and re-review new asset, provider, renderer and native dependencies before adoption.

The official license and final notice file are release deliverables contingent on completing that review.

The Android client uses Android framework APIs and first-party Java source. Its debug build uses an installed JDK and Android SDK tools. The APK includes app bytecode and resources. The Android SDK, emulator image, and JDK stay in the development environment. Review store distribution terms and release signing before publishing an APK.

## Initial dependency scan

The current lockfile lists 99 development dependency entries. Declared licenses are MIT, Apache-2.0, BlueOak-1.0.0, BSD-2-Clause, BSD-3-Clause and ISC. Playwright Core is an Apache-2.0 browser-test dependency. The local browser came from the environment. It is outside the application distribution. No dependency in the lockfile declares AGPL or another strong copyleft license. Preserve applicable notices when distributing tools, runtime binaries or artifacts that include them. This is a metadata and source-intake review, with artifact and notice review still open.

GitHub Actions checkout and setup-node declare MIT licenses and are pinned by commit in CI. They are workflow tooling and are outside the application artifact.

## Verification mail

Nodemailer 10.6.3 is MIT-0 licensed. Its TypeScript declarations are MIT licensed. The SMTP transport uses configured TLS and ships no relay credentials. Retain dependencies’ applicable notices during artifact review.

## OpenID Connect

openid-client, oauth4webapi and jose declare MIT licenses. The locked versions run on the existing Node runtime. Preserve their applicable notices at distribution review.

## Frame source parsing

parse5 8.1.1 declares MIT and its resolved entities 9.0.0 dependency declares BSD-2-Clause. The server uses parse5 for allowlisted, inert HTML preview rendering. Include the applicable notices in the distribution review.

## Production packaging

Caddy v2.11.9 declares Apache-2.0. The production stack uses digest-pinned official Caddy and Node base images and builds the application with its locked production dependencies. Docker Engine and Compose are operator tooling. Review image packages and notices before redistributing built images.

The optional renderer installs Debian's Poppler utilities and invokes `pdfinfo` and `pdftocairo` as separate executables in its network-disabled container. Poppler is GPL-licensed. The application exchanges input PDFs and output PNGs with the executables and uses no Poppler library bindings. Preserve the package copyright and license files, and satisfy the applicable source-distribution requirements if distributing the renderer image.

## 5 December 2026 · M6 lockfile and package checks

`npm ls --omit=dev` passed. The lockfile contains six runtime entries and 100 development entries. The runtime set is entities 9.0.0 (BSD-2-Clause), jose 6.2.19 (MIT), Nodemailer 10.6.3 (MIT-0), oauth4webapi 3.8.9 (MIT), openid-client 6.9.1 (MIT), and parse5 8.1.1 (MIT). The development set declares Apache-2.0, BSD-2-Clause, BSD-3-Clause, BlueOak-1.0.0, ISC or MIT. The pinned ReactiveCircus Android emulator action declares Apache-2.0 and is used in CI.

`npm audit` and `npm audit --omit=dev` reported zero known advisories on this lockfile. Before distribution, review the actual image contents, bundled runtime notices and optional renderer source-distribution obligations. Apache-2.0 release approval and final notices remain pending.
