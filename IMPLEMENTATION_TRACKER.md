# Implementation tracker

The 67 reconciled entries include 66 snapshot-evidenced requirements and one explicit hosted-only scope record. Every row links to its GitHub issue and uses the supplied dependency text. Related dependencies can be delivered in smaller increments as described in the [specification review](docs/SPECIFICATION_REVIEW.md).

OPS-01 was verified and merged with M1. ACC-01 and WSP-01 passed their stated fixture acceptance checks. ACC-02, ACC-03, COL-01 and WSP-02 passed their acceptance fixtures. APP-01 passed its discovery acceptance. Eight other features have tested partial implementations, 49 are pending, one experimental feature is blocked on provider terms and enrollment, and one is outside scope.

| Feature | Issue | Phase | Priority | Dependencies | Implementation | Independent tests |
|---|---|---|---|---|---|---|
| ACC-01 | [#11](https://github.com/Akgithub2028/DesignDesk/issues/11) | M2 | P0 | Auth, SMTP or identity provider. | Password signup, SMTP proof, expiry/resend, login/logout, domain policy and authorized canvas return. Provider identity remains follow-up work. | AC-ACC-01 password path passed with HTTP, loopback SMTP and Chromium fixtures. Live relay unverified. |
| ACC-02 | [#13](https://github.com/Akgithub2028/DesignDesk/issues/13) | M2 | P1 | ACC-01, email, OIDC/social providers. | SMTP reset for verified accounts, expiring single-use proofs and session revocation. Explicit OIDC linking and browser sign-in for existing password accounts. Native clients can use an approved one-use sign-in challenge for scoped read access. | Password recovery passed loopback SMTP, SQLite reopen and concurrent-use tests, and the Chromium expiry/replay and session-revocation journey. Signed OIDC fixtures verify matching verified claims, forged and unverified claim rejection, session binding, expiry and replay. AC-ACC-02 passed with HTTP and Chromium fixtures, including wrong-instance and expired native challenges. A live provider and packaged native client remain unverified. |
| ACC-03 | [#14](https://github.com/Akgithub2028/DesignDesk/issues/14) | M2 | P1 | ACC-01, email, CAN-01, WSP-01. | Profile and PNG avatar, verified domain-checked email replacement, and password-confirmed account deletion. Deletion transfers team and shared designs and removes exclusive personal designs. | AC-ACC-03 passed in the HTTP lifecycle fixture, including taken email, team ownership transfer, and atomic rollback when a shared canvas needs an eligible editor. |
| ACC-04 | [#33](https://github.com/Akgithub2028/DesignDesk/issues/33) | M4 | P1 | APP-01. | Pending | Unrun. |
| ADM-01 | [#73](https://github.com/Akgithub2028/DesignDesk/issues/73) | M6 | P1 | ACC-01, WSP-01, OPS-03. | Pending | Unrun. |
| ADM-02 | [#75](https://github.com/Akgithub2028/DesignDesk/issues/75) | M6 | P2 | ADM-01, OPS-01. | Pending | Unrun. |
| AI-01 | [#41](https://github.com/Akgithub2028/DesignDesk/issues/41) | M5 | P1 | COL-02, COL-03, AI-02, AI-04. | Pending | Unrun. |
| AI-02 | [#42](https://github.com/Akgithub2028/DesignDesk/issues/42) | M5 | P1 | AI-01, LIB-05, AI-07. | Pending | Unrun. |
| AI-03 | [#43](https://github.com/Akgithub2028/DesignDesk/issues/43) | M5 | P1 | AI-01, COL-02, CAN-09. | Pending | Unrun. |
| AI-04 | [#44](https://github.com/Akgithub2028/DesignDesk/issues/44) | M5 | P1 | AI-01, OPS-01. | Pending | Unrun. |
| AI-05 | [#50](https://github.com/Akgithub2028/DesignDesk/issues/50) | M5 | P2 | AI-01, AI-04, CLI-02. | Pending | Unrun. |
| AI-06 | [#72](https://github.com/Akgithub2028/DesignDesk/issues/72) | M5 | P3 | AI-01, AI-04, OPS-01. | Blocked. Verify supported terms and enrollment. | Unrun. |
| AI-07 | [#45](https://github.com/Akgithub2028/DesignDesk/issues/45) | M5 | P1 | ACC-01, COL-01, API requirements. | Pending | Unrun. |
| AI-08 | [#51](https://github.com/Akgithub2028/DesignDesk/issues/51) | M5 | P2 | IO-01, AI-04, OPS-02. | Pending | Unrun. |
| APP-01 | [#17](https://github.com/Akgithub2028/DesignDesk/issues/17) | M3 | P0 | ACC-01, CAN-01, COL-01. | Authorized title search, ownership and workspace filters, title/recent sort, grid/list preference and recoverable empty results. An unavailable workspace resets to accessible results while retaining the search. | AC-APP-01 passed in Chromium and HTTP assertions for invited results, private exclusion, removed workspace fallback, empty results and persisted layout. |
| APP-02 | [#37](https://github.com/Akgithub2028/DesignDesk/issues/37) | M4 | P2 | APP-01, CAN-01, OPS-03. | Pending | Unrun. |
| AUT-01 | [#52](https://github.com/Akgithub2028/DesignDesk/issues/52) | M5 | P2 | COL-05, AUT-02, INT-02, INT-03, INT-04. | Pending | Unrun. |
| AUT-02 | [#53](https://github.com/Akgithub2028/DesignDesk/issues/53) | M5 | P2 | AUT-01, AI-01, INT-02 through INT-04. | Pending | Unrun. |
| CAN-01 | [#18](https://github.com/Akgithub2028/DesignDesk/issues/18) | M3 | P0 | COL-01, WSP-01, CAN-02. | Private creation, rename, move, page-aware deep links, owner deletion and durable-access copies of ordered pages. Frame content copies with independent frame IDs. Prototype reference remapping remains. | HTTP and Chromium tested independent copies, source deletion, stale nested fallback, scope and restart. Full prototype-link edge remains. |
| CAN-02 | [#19](https://github.com/Akgithub2028/DesignDesk/issues/19) | M3 | P0 | CAN-01, CAN-03, COL-02. | Revision-checked page create, rename, reorder, background, duplicate and delete. Active page is bookmarkable and the last page is protected. Atomic frame transfer between pages preserves identity. Page undo remains. | AC-CAN-02 concurrency and transfer checks passed. HTTP verified stale ordering, foreign IDs, deleted destination and atomic frame preservation on page deletion. Chromium exercised page navigation and copy. |
| CAN-03 | [#20](https://github.com/Akgithub2028/DesignDesk/issues/20) | M3 | P0 | CAN-02, CAN-04. | Local pan, anchored zoom, pinch, fit page/frame, scaled rulers, pointer and keyboard measurement, drag-to-place guides and revision-checked guide undo. Alt permits fractional placement and Escape cancels the drag. | AC-CAN-03 HTTP and Chromium coverage passed. Tests verify anchoring, snap opt-out, a one-pixel frame at 400%, measurement, cancelled drag, fractional placement after reload and undo. |
| CAN-04 | [#21](https://github.com/Akgithub2028/DesignDesk/issues/21) | M3 | P0 | CAN-02, COL-02, SEC requirements. | Persistent frames, bounded HTML/CSS, draw/move/resize/rotate gestures, fit-to-content, visibility, locking, transfer and isolated previews. Stream ownership remains with COL-02. | HTTP and Chromium passed gesture persistence, cancellation, stale-save denial, size limits, inert previews and nonce-restricted measurement isolation. |
| CAN-05 | [#22](https://github.com/Akgithub2028/DesignDesk/issues/22) | M3 | P0 | CAN-03, CAN-04, CAN-07. | Pending | Unrun. |
| CAN-06 | [#23](https://github.com/Akgithub2028/DesignDesk/issues/23) | M3 | P0 | CAN-04, CAN-07, LIB-04. | Pending | Unrun. |
| CAN-07 | [#24](https://github.com/Akgithub2028/DesignDesk/issues/24) | M3 | P0 | CAN-02 through CAN-06. | Pending | Unrun. |
| CAN-08 | [#25](https://github.com/Akgithub2028/DesignDesk/issues/25) | M3 | P0 | CAN-02 through CAN-07, COL-02. | Personal undo and redo for the latest frame edit or restore. Each inverse writes a new revision. Page, layer, guide and deeper operation stacks remain. | HTTP and Chromium verified reverse and reapply, cross-author rejection, stale conflict and preservation of independent collaborator work. |
| CAN-09 | [#28](https://github.com/Akgithub2028/DesignDesk/issues/28) | M3 | P1 | CAN-04, COL-05, AI-03. | Saved frame history has author/timestamp attribution, inert revision previews, and revision-checked restore. Streaming replay remains. | HTTP and Chromium verified restore into a new revision, previously current source recovery, missing-version denial and scoped history. |
| CLI-01 | [#54](https://github.com/Akgithub2028/DesignDesk/issues/54) | M5 | P2 | AI-07, CAN-09, LIB-01, LIB-02, IO-07. | Pending | Unrun. |
| CLI-02 | [#55](https://github.com/Akgithub2028/DesignDesk/issues/55) | M5 | P2 | ACC-01, AI-05, AI-07. | Pending | Unrun. |
| CLI-03 | [#56](https://github.com/Akgithub2028/DesignDesk/issues/56) | M5 | P2 | IO-03, AI-07. | Pending | Unrun. |
| CLI-04 | [#57](https://github.com/Akgithub2028/DesignDesk/issues/57) | M5 | P2 | AI-07, IO-07. | Pending | Unrun. |
| COL-01 | [#12](https://github.com/Akgithub2028/DesignDesk/issues/12) | M2 | P0 | ACC-01, CAN-01, WSP-02. | Direct and workspace grants plus view, comment and edit links. Guests are view-only. Authenticated commenters can post canvas comments. Live links recheck access and redirect an authorized durable collaborator to the direct canvas after link revocation. | HTTP role, link lifecycle and isolation checks passed. AC-COL-01 passed in Chromium. Guests cannot write or read comments, a commenter can post without editing, and revoking an active link disconnects the guest while preserving the editor. |
| COL-02 | [#26](https://github.com/Akgithub2028/DesignDesk/issues/26) | M3 | P0 | CAN-01 through CAN-08, COL-01. | Pending | Unrun. |
| COL-03 | [#27](https://github.com/Akgithub2028/DesignDesk/issues/27) | M3 | P0 | COL-01, COL-02, AI-01. | Pending | Unrun. |
| COL-04 | [#29](https://github.com/Akgithub2028/DesignDesk/issues/29) | M3 | P1 | COL-02, COL-03, OPS-03. | Pending | Unrun. |
| COL-05 | [#30](https://github.com/Akgithub2028/DesignDesk/issues/30) | M3 | P1 | CAN-04, CAN-09, AUT-01. | Revision-bound approve/revoke, actor attribution, approved-frame filtering and invalidation on design edits. Batch review and streamed or automated handoff remain. | HTTP and Chromium verified stale approval denial, approval preservation on move and invalidation on resize or content change. |
| COL-06 | [#38](https://github.com/Akgithub2028/DesignDesk/issues/38) | M4 | P2 | CAN-01, COL-01, WSP-02. | Owner opt-in and title listings honor workspace policy. Gallery previews and copying remain. | HTTP verified publish, withdraw and suppression by policy. Full AC unrun. |
| INT-01 | [#58](https://github.com/Akgithub2028/DesignDesk/issues/58) | M5 | P2 | ACC-01, OPS-01. | Pending | Unrun. |
| INT-02 | [#59](https://github.com/Akgithub2028/DesignDesk/issues/59) | M5 | P2 | INT-01, AI-01, AUT-02. | Pending | Unrun. |
| INT-03 | [#60](https://github.com/Akgithub2028/DesignDesk/issues/60) | M5 | P2 | INT-01, AI-01, AUT-02. | Pending | Unrun. |
| INT-04 | [#61](https://github.com/Akgithub2028/DesignDesk/issues/61) | M5 | P2 | INT-01, AUT-02, IO-01. | Pending | Unrun. |
| INT-05 | [#62](https://github.com/Akgithub2028/DesignDesk/issues/62) | M5 | P2 | COL-03, COL-04, AI-01, AI-07. | Pending | Unrun. |
| IO-01 | [#46](https://github.com/Akgithub2028/DesignDesk/issues/46) | M5 | P1 | LIB-04, OPS-02. | Pending | Unrun. |
| IO-02 | [#47](https://github.com/Akgithub2028/DesignDesk/issues/47) | M5 | P1 | CAN-04, CAN-05, IO-01. | Pending | Unrun. |
| IO-03 | [#63](https://github.com/Akgithub2028/DesignDesk/issues/63) | M5 | P2 | IO-01, OPS-02, CLI-03. | Pending | Unrun. |
| IO-04 | [#64](https://github.com/Akgithub2028/DesignDesk/issues/64) | M5 | P2 | CAN-04, PRT-01, IO-01. | Pending | Unrun. |
| IO-05 | [#65](https://github.com/Akgithub2028/DesignDesk/issues/65) | M5 | P2 | CAN-01, LIB-05, AI-01, INT-01. | Pending | Unrun. |
| IO-06 | [#66](https://github.com/Akgithub2028/DesignDesk/issues/66) | M5 | P2 | LIB-01, LIB-02, LIB-04, IO-01, OPS-02. | Pending | Unrun. |
| IO-07 | [#48](https://github.com/Akgithub2028/DesignDesk/issues/48) | M5 | P1 | CAN-04, LIB-04, OPS-02. | Pending | Unrun. |
| IO-08 | [#9](https://github.com/Akgithub2028/DesignDesk/issues/9) | M0 | P3 | Independent validation and implementation would be a separate decision. | Outside scope. Vendor-format contract unverified. | Scope exclusion recorded. |
| IO-09 | [#67](https://github.com/Akgithub2028/DesignDesk/issues/67) | M5 | P2 | IO-05, AI-01, AI-07. | Pending | Unrun. |
| LIB-01 | [#34](https://github.com/Akgithub2028/DesignDesk/issues/34) | M4 | P1 | CAN-04, CAN-06, LIB-05. | Pending | Unrun. |
| LIB-02 | [#35](https://github.com/Akgithub2028/DesignDesk/issues/35) | M4 | P1 | CAN-04, CAN-06, LIB-01. | Pending | Unrun. |
| LIB-03 | [#39](https://github.com/Akgithub2028/DesignDesk/issues/39) | M4 | P2 | WSP-01, WSP-02, LIB-02. | Pending | Unrun. |
| LIB-04 | [#36](https://github.com/Akgithub2028/DesignDesk/issues/36) | M4 | P1 | CAN-06, IO-01, WSP-03. | Pending | Unrun. |
| LIB-05 | [#40](https://github.com/Akgithub2028/DesignDesk/issues/40) | M4 | P2 | CAN-04, AI-02, LIB-01. | Pending | Unrun. |
| MOB-01 | [#68](https://github.com/Akgithub2028/DesignDesk/issues/68) | M5 | P2 | ACC-01, COL-02, AI-01. | Pending | Unrun. |
| MOB-02 | [#69](https://github.com/Akgithub2028/DesignDesk/issues/69) | M5 | P2 | ACC-01, COL-02, AI-01, IO-07. | Pending | Unrun. |
| MOB-03 | [#70](https://github.com/Akgithub2028/DesignDesk/issues/70) | M5 | P2 | MOB-01, MOB-02, AI-03. | Pending | Unrun. |
| OPS-01 | [#10](https://github.com/Akgithub2028/DesignDesk/issues/10) | M1 | P0 | OPS-02, OPS-03. | Persistent local startup, migrations, storage readiness, backup and restore. Renderer and deeper operational monitoring have separate issues. | AC-OPS-01 passed for the self-hosted foundation. Canvas metadata edit survived restart, legacy data migrated, failed migration blocked listening and live backup restored committed records. |
| OPS-02 | [#49](https://github.com/Akgithub2028/DesignDesk/issues/49) | M5 | P1 | CAN-04, IO-01, IO-03, IO-07. | Pending | Unrun. |
| OPS-03 | [#74](https://github.com/Akgithub2028/DesignDesk/issues/74) | M6 | P1 | OPS-01, OPS-02. | Pending | Unrun. |
| PRT-01 | [#31](https://github.com/Akgithub2028/DesignDesk/issues/31) | M3 | P1 | CAN-02, CAN-04. | Pending | Unrun. |
| PRT-02 | [#32](https://github.com/Akgithub2028/DesignDesk/issues/32) | M3 | P1 | PRT-01, COL-02, COL-03. | Pending | Unrun. |
| WSP-01 | [#15](https://github.com/Akgithub2028/DesignDesk/issues/15) | M2 | P1 | ACC-01, CAN-01, COL-01, WSP-03. | Teams, Owner/Admin/Member roles, verified email invitations, scoped editing and workspace deletion. Billed-seat limits follow WSP-03. | AC-WSP-01 passed. HTTP verified case-insensitive invite matching, privilege boundaries, access loss and canvas preservation. Chromium workspace creation passed. |
| WSP-02 | [#16](https://github.com/Akgithub2028/DesignDesk/issues/16) | M2 | P1 | COL-01, COL-06, WSP-01, LIB-03. | Workspace policy ends live links, withdraws gallery listings, rejects publication in restricted workspaces and derives library publisher eligibility from current role and policy. | AC-WSP-02 passed. HTTP verified publication and publisher policy, revocation and non-revival on toggles and moves. Chromium verified immediate live guest revocation. |
| WSP-03 | [#71](https://github.com/Akgithub2028/DesignDesk/issues/71) | M5 | P2 | WSP-01, WSP-02, Stripe. | Pending | Unrun. |
