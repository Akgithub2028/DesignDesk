# Development status

## 4 December 2026 · Verified registration

- **ACC-01 [#11](https://github.com/Akgithub2028/DesignDesk/issues/11)** added SMTP-backed proof for new password accounts, a durable hashed 30-minute challenge, password confirmation, a resend cooldown and safe private canvas return. The pending account survives mail failure. Local signup without mail remains available.
- **Actual checks** clean install, lint, type checking, build, six Node tests and two Chromium journeys passed. The loopback SMTP fixture checked the delivery envelope and proof link. Chromium verified the expiry, mail failure and retry, cooldown, password and origin checks, authorized return and replay behavior. npm audit reported zero known advisories.
- **Review and blockers** verified registration is on the M2 development branch in [PR #77](https://github.com/Akgithub2028/DesignDesk/pull/77). Live relay credentials and deployment remain unnecessary for local development. OIDC and provider account linking are follow-up work. GitHub Projects remains inaccessible to the connector.
- **Next task** start COL-01 [#12](https://github.com/Akgithub2028/DesignDesk/issues/12) with canvas access grants for existing accounts. Make server-side read, comment and edit permissions explicit, exercise revoked and sibling-canvas requests, and add user-facing member management before time-limited sharing links.

## 4 December 2026 · Development foundation

## 4 December 2026 · M1 self-host recovery

- **OPS-01 [#10](https://github.com/Akgithub2028/DesignDesk/issues/10)** added live SQLite backup and validated restoration to a new private database file. Existing and corrupt destinations are rejected safely. Legacy snapshots migrate on restore and retain their data. The service exits before listening when startup migration fails.
- **Verification** clean install, lint, type checking and build passed. Six Node tests covered configuration, migrations, dependency readiness, live backup, legacy restore and private canvas persistence. The Chromium workflow passed. Follow the M0/M1 merge and GitHub checks in [PR #76](https://github.com/Akgithub2028/DesignDesk/pull/76).
- **Milestone gates** M0 and M1 passed their exit checks and merged into `main` in PR #76. Follow-up work includes registration and canvas permissions in M2, design content editing in M3, rendering in M5 and operational safeguards in M6. M2 changes are tracked in [PR #77](https://github.com/Akgithub2028/DesignDesk/pull/77).
- **GitHub Projects** repository and account project queries returned `FORBIDDEN` for the integration. Use [GitHub milestones](https://github.com/Akgithub2028/DesignDesk/milestones), issues and the implementation tracker for status.

## 4 December 2026
