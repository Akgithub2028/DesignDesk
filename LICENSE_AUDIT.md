# License audit

The browser interface serves Inter and Hanken Grotesk Latin WOFF2 files under the SIL Open Font License 1.1. Their copyright and license text are included next to the fonts in [public/fonts](public/fonts/).

The DesignDesk owner reviewed the private source and asset provenance and approved Apache-2.0 for first-party project files on 5 December 2026. The approved terms are in [LICENSE](LICENSE), and [NOTICE](NOTICE) identifies the project and the location of bundled notices. Private provenance stays outside this repository.

## Source and assets

| Material | Evidence and treatment |
| --- | --- |
| App, clients, workflows, and specs | Reviewed first-party source. The implementation follows the functional handoff. The repository keeps the implementation-neutral handoff and excludes external reference implementation and private provenance records. |
| UI and icon catalogue | First-party HTML, CSS, scripts and inline SVG icon definitions in `src/image-tools.ts`. The UI uses system fonts. |
| Test media | `test/fixtures/triangle.woff2` is the small DesignDesk Fixture triangle font, and `test/fixtures/transparent.png` is the 2 × 2 RGBA image. Their original use is documented in the browser fixture in commit `6cbfe1b`. Both stay in tests. |
| User media and imported content | The operator and account permissions govern assets supplied at runtime. The repository license covers the first-party project files. |
| Development tools | The lockfile has 100 development entries with declared Apache-2.0, BSD-2-Clause, BSD-3-Clause, BlueOak-1.0.0, ISC or MIT terms. Checkout and setup-node use MIT. The pinned Android emulator action uses Apache-2.0. Development tooling stays outside application distributions. |

## Bundled npm runtime

| Package | Version | License |
| --- | --- | --- |
| entities | 9.0.0 | BSD-2-Clause |
| jose | 6.2.19 | MIT |
| nodemailer | 10.6.3 | MIT-0 |
| oauth4webapi | 3.8.9 | MIT |
| openid-client | 6.9.1 | MIT |
| parse5 | 8.1.1 | MIT |
| postgres | 4.2.0 | Unlicense |

The app build checks the pruned production install against [the reviewed inventory](deploy/runtime-license-review.json). It checks package versions, licenses, original notice bytes and the absence of locked development packages. The original notice texts are collected into `/app/THIRD_PARTY_NOTICES.txt` in the final image, alongside `LICENSE` and `NOTICE`. Update the inventory only after reviewing any changed dependency or upstream notice.

## Artifact and distribution review

| Artifact | License boundary and verification |
| --- | --- |
| Production app image | Includes the first-party license and notice, the reviewed npm notice texts, and Node.js and its bundled component terms in `/usr/local/LICENSE`. The app retains its dependency license files. Docker CI checks the notice files and application readiness. |
| Optional renderer image | Includes the first-party license and notice for the worker, Node.js terms, and Debian copyright files for Chromium, Poppler and the packages from the base image. The worker calls Poppler executables through files in an isolated container. The app uses no Poppler bindings. |
| Caddy | The Compose package uses the digest-pinned upstream Caddy image. Caddy is Apache-2.0. Its upstream distribution carries its own licensing record. |
| Linux desktop ZIP | The signed archive contains the first-party Python launcher, compiled CLI, and project license and notice. The host supplies Node.js, Python, Tk and OpenSSL. The installer verifies the archive signature and still accepts the earlier signed format. |
| Android debug APK | The signed APK includes the first-party sources as compiled bytecode, resources, and `assets/LICENSE` and `assets/NOTICE`. The Android SDK, emulator and JDK stay in the development environment. The build and notice bytes are checked in CI. |
| Chromium capture extension | The unpacked client uses first-party HTML, CSS and scripts with Chromium's browser APIs. When repackaging only the extension folder, include the project license and notice with the distributed files. |

The free-tier deployment builds the application and optional renderer from the reviewed source and pulls Caddy from upstream. This audit covers that workflow and first-party source licensing. If M7 distributes built images, retain all matching upstream notices and meet the corresponding-source duties for included copyleft binaries, including Poppler. Review the exact image versions, licenses and publication approval under [M7 #8](https://github.com/Akgithub2028/DesignDesk/issues/8). The debug APK and local desktop signing checks are evidence for the package workflow. Store and public binary release signing belong to distribution review.
