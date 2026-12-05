# Deployment

## PostgreSQL startup

Use the Node version in `.nvmrc`. Run `npm ci`, copy `.env.example` to `.env`, and set `DATABASE_URL` to a dedicated local PostgreSQL database. Build with `npm run build` and launch with `npm start`. The server verifies and applies the reviewed migrations in a transaction before opening the port. It refuses startup if the database is unreachable, its migration history differs, or it cannot accept writes. `/health/live` checks the process and `/health/ready` checks PostgreSQL write access.

Run `npm run postgres -- probe` to check a connection, or `npm run postgres -- migrate` to apply the same migrations explicitly. `npm run postgres -- invite recipient@example.test` issues an expiring, one-use pilot code after migration. Keep invitation output and database connection strings out of logs.

## Hosted MVP in preparation

The [MVP tracker](docs/MVP_LAUNCH_TRACKER.md) specifies one Render service with Neon PostgreSQL. The public homepage and browser workspace already use the same origin. Review the startup change and verify the intended Neon database and Render service before opening signup.

| Render field | Planned value |
| --- | --- |
| Runtime and branch | Existing Docker web service builds the repository root on `feat/8-mvp-06-postgres-startup`. The Dockerfile pins Node. |
| Instance and region | Free, Singapore, subject to current availability |
| Build and start | The root `Dockerfile` installs from the lockfile, compiles TypeScript and starts `dist/src/index.js`. |
| Production mode | `NODE_ENV=production` |
| Bind address and port | `HOST=0.0.0.0`, using Render’s supplied `PORT` |
| Public origin | `APP_ORIGIN` set to the service's canonical HTTPS origin |
| Health check | `/health/ready` |
| Auto-deploy | Use **On Commit** for pushes to the connected branch. |
| `DATABASE_URL` | Direct Neon URL from the intended project, branch and database. Store it only in Render's protected environment settings. Keep verified TLS and use channel binding when Neon requires it. |
| Pre-deploy command | Leave empty. Startup applies migrations before listening. |
| `INVITE_SIGNUP_ENABLED` | Omit or set to `false`. Enable invite-only signup temporarily for an approved pilot. |

### Update the existing service

The public service is [DesignDesk on Render](https://designdesk-020h.onrender.com/). Use the existing service and its configured Neon database for subsequent frontend updates. Check that Render **Settings → Build & Deploy** shows the repository `Akgithub2028/DesignDesk`, branch `feat/8-mvp-06-postgres-startup`, and **Auto-Deploy → On Commit**. Keep `APP_ORIGIN` set to the service's public origin and retain the existing protected `DATABASE_URL`.

Push the reviewed commit to the connected branch using `git push origin HEAD:refs/heads/feat/8-mvp-06-postgres-startup`. Local commits and pushes to unconnected branches leave this service on its current build. In Render, verify the deployed SHA, then check `/`, `/workspace`, and `/health/ready`. If the team later chooses `main` as its deployment branch, update the existing service's **Branch** setting after the intended revision has merged.

Uploaded media uses the existing PostgreSQL byte limits. The first hosted release requires no separate bucket. New installations start with an empty PostgreSQL database. Existing SQLite data stays in its original database. If operators identify data that needs migration, plan an explicit offline import with backups, ID and count reconciliation, and a rollback plan before switching traffic.

## Legacy self-hosted production package

The legacy Compose package explicitly starts the SQLite compatibility app. See [MVP-06](docs/MVP_LAUNCH_TRACKER.md#postgresql-cutover-tasks) for retirement and data import gates.

Launch a small, single-instance pilot with one persistent Linux host, Caddy for public HTTPS and SSE, one Node process, and SQLite on local durable storage. Build from a reviewed commit using the pinned Node version and lockfile. Proxy and application logs must omit request URLs and bodies that can carry private design data, share tokens or account proofs. Keep the backend port private. Keep the same origin for the browser, API and events.

Use an existing always-on host with a reachable HTTPS endpoint and already-covered network and disk, or evaluate Oracle Cloud Always Free compute and eligible persistent storage in the account's home region. Verify availability, current terms and line-item eligibility for compute, disk, address and traffic before provisioning. Free capacity and continued availability are conditional. Idle reclaim or host loss can interrupt service. Keep an independent encrypted backup on operator-controlled storage already available at no additional charge. Do not depend on introductory credits, paid upgrades, paid DNS or an automatic paid fallback. A public hostname must already be available at no additional cost for the $0 launch to hold.

| Cost area | Free launch choice | When the allowance is unavailable |
| --- | --- | --- |
| Compute and HTTPS | One eligible VM or existing host, Caddy and automated certificates | Pause public provisioning until an eligible host and hostname are available |
| Database and assets | SQLite, private local disk, bounded uploads when shipped | Stop new ingestion before disk exhaustion and preserve existing reads and backups |
| Backup | Existing independent private storage with operator-controlled encryption and bounded retention | Hold release until a replacement-host restore has been proven |
| Email | Existing authorized relay within its available quota. Keep public signup closed until verification and recovery pass | Disable new registration and email-dependent functions. Existing sessions and eligible sign-in continue |
| AI | Requester's own OpenAI or Anthropic API account. Optional user-run Codex or Claude clients use their own authorized access | Leave AI unavailable until the requester connects an eligible route. Manual editing remains available |
| Observability and jobs | Bounded host logs and local probes. SQLite-backed jobs and an isolated renderer as features ship | Restrict admission before saturation and defer optional workloads |

Use the [Oracle Always Free resource documentation](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm) and [Vercel Hobby terms](https://vercel.com/docs/plans/hobby) at deployment approval. Keep Vercel Git deployments disabled. Reconsider static hosting separately if the plan and terms suit the product.

### Start the production package

Use a Linux host with Docker Engine, BuildKit and the Compose v2 plugin. Check that Docker stores named volumes on local persistent disk with enough space for the live database, snapshot staging and proxy state. Point the approved hostname at the host and allow inbound TCP 80 and 443 for HTTPS and certificate automation. Restrict administrative access independently. Keep Compose's application network private and dedicated to this stack. Caddy overwrites the header used for client-address rate limits. Enable `TRUST_PROXY` only when a trusted reverse proxy is the application's sole network entry point.

From the repository root, create the private environment file once and set its domain and optional relay or identity settings. Use Compose environment-file syntax, with single quotes around values containing literal dollar signs. Keep the file with the operator's protected configuration.

```sh
(umask 077; set -C; cat deploy/production.env.example > deploy/production.env)
pilot() { docker compose --env-file deploy/production.env -f deploy/compose.yaml "$@"; }
pilot config --quiet
pilot build app
pilot up -d --wait
curl -fsS https://design.example.org/health/ready
```

Use the actual configured hostname in the probe. Expect `{"status":"ok","storage":"writable"}`. The application container runs as an unprivileged user with a read-only root filesystem. The only public service is Caddy. It obtains and renews the certificate, redirects HTTP to HTTPS, and forwards SSE on the same origin. The package persists app state and proxy certificates in separate named volumes and caps container logs. Keep the same Compose project when redeploying. Removing its volumes also removes the deployment data.

On an intercepting build network, Docker can accept the operator's trusted CA for npm during the build using `docker build --secret id=npm_ca,src=/path/to/ca.pem .`. The certificate is absent from the final image. Base images are pinned to multi-architecture digests. Review and test updated digests and any Node pin change together before release.

A fresh install starts with registration closed. To enroll initial users, configure and verify an authorized relay, explicitly allow the intended email domains with `SIGNUP_DOMAINS`, then enable `PASSWORD_SIGNUP` for the enrollment window and recreate the app. Users must complete verification. Close registration after enrollment when a closed pilot is intended. Keep the approved relay for password recovery. An instance restored from a verified existing deployment can also use its existing accounts.

The built app image contains `LICENSE`, `NOTICE` and the verified `THIRD_PARTY_NOTICES.txt` in `/app`. Build directly from the reviewed source for the free-tier pilot. See the [artifact license audit](LICENSE_AUDIT.md#artifact-and-distribution-review) before distributing an app, renderer or proxy image.

### Update and recover a packaged instance

Retain the previously reviewed commit and image before updating. Take an online snapshot before migrations. The example assumes the default database basename and an unused snapshot filename. Change both paths to match the deployment and date.

```sh
pilot exec -T app node dist/src/storage-cli.js backup \
  /var/lib/designdesk/designdesk.sqlite /var/lib/designdesk/pre-update.sqlite
(umask 077; pilot cp app:/var/lib/designdesk/pre-update.sqlite /path/to/private/pre-update.sqlite)
```

Encrypt the downloaded snapshot and copy it off-host. Keep ownership private and delete the temporary copies after verifying the off-host copy. For routine changes, build the approved commit, recreate the app, and check readiness, sign-in and a known canvas. On shutdown, the app stops accepting new connections, closes active event streams so clients can reconnect, and gives in-flight requests up to 20 seconds before closing remaining connections.

For recovery, stop the app. Restore into a new basename in the app volume using the image that will serve the restored database. When the snapshot comes from off-host, decrypt it in protected staging and import it as the app user. A one-off container can initialize a new app volume on a replacement host.

```sh
pilot stop app
pilot run --rm --no-deps -T app sh -eu -c 'umask 077; set -C; cat > /var/lib/designdesk/recovery-source.sqlite' \
  < /path/to/private/pre-update.sqlite
pilot run --rm --no-deps app node dist/src/storage-cli.js restore \
  /var/lib/designdesk/recovery-source.sqlite /var/lib/designdesk/recovered.sqlite
```

Set `DESIGNDESK_DATABASE_FILE=recovered.sqlite` in the private environment file, then run `pilot up -d --wait` and verify readiness, sign-in and the expected canvas. Retain the former database until recovery is confirmed. For a rollback across an incompatible migration, use the previous image or code with its compatible pre-migration snapshot. Account for any edits committed since that snapshot before switching traffic.

### Canvas fonts and media

The pilot accepts WOFF2 files up to 512 KiB and PNG files up to 5 MiB. Canvas limits are two uploaded font families, 24 total assets and 16 MiB total. SQLite stores private media objects alongside their canvas references, so an online backup contains both. A copied canvas receives independent asset IDs and references the same immutable bytes. Deleting the final reference removes the object. Before migrating a database that contains assets, leave room for a second copy of the media bytes and WAL and backup staging. Frame previews and self-contained HTML exports embed canvas-scoped assets after access checks.

### Pilot release gates

- Verify HTTPS, canonical origin, session cookies, authorization and SSE through the public endpoint. Test reconnect, access revocation and interrupted writes against the collaboration fixtures.
- Take an encrypted off-host snapshot at least daily and before migration, and retain seven daily copies within the approved storage budget. Target at most 24 hours of data loss and a two-hour restore for the pilot. Measure both on a distinct target before launch. Include private asset and key recovery when those features are enabled.
- Start with an invite-sized workload. Record peak disk space including backup staging, process memory, database contention, SSE connection counts and latency under representative editor load. Establish warning and admission limits against the host's real quotas. Pause expansion when the host or continuity targets cannot be met.
- Verify a mail path for initial account setup, registration and recovery before admitting public traffic. The baseline deployment stays closed to new signups.
- Review publication with the owner after the license, security and production gates. No hosting account, hostname, relay, off-host store or provider credential is provisioned by the repository.

## Account email

Set `SMTP_URL` and `EMAIL_FROM` to enable verified registration. Production password signup requires both settings. Use `smtp://` with STARTTLS or `smtps://` with implicit TLS. Store credentials in the runtime secret store and URL-encode credentials embedded in the connection URL. The sender must be authorized by the relay. In local development only, an unauthenticated mail catcher on localhost can use `SMTP_LOCAL_PLAINTEXT=true`. No hosted mail provider is required for development.

The verification window is 30 minutes. Users can sign in with their original credentials to request a replacement after a one-minute cooldown. SMTP failures preserve the pending account. Existing accounts keep their access and remain unverified unless they have explicitly proved their email address. Configure proxy and observability logs to omit query strings on `/verify-email`, where the link first arrives before a redirect to a clean URL. Live relay delivery, mailbox placement and operational recovery still need deployment validation.

Password recovery uses the same SMTP settings and is available to accounts that have verified their address. Accounts created without email proof need a verified address before they can use recovery. Reset links expire after 30 minutes, and the one-minute resend cooldown applies per account. Resetting the password revokes every existing session for that account. Omit query strings for `/reset-password` in proxy and observability logs as well.

## Back up and restore SQLite

Build the service, then run the storage commands as an operator with access to the deployment database and a private backup directory.

```sh
npm run storage -- backup ./data/designdesk.sqlite ./backups/designdesk-2026-12-04.sqlite
npm run storage -- restore ./backups/designdesk-2026-12-04.sqlite ./data/restored.sqlite
```

The destination directory must already exist. The backup uses SQLite’s online backup API, so it captures committed WAL data while the service runs. Keep backup files in protected storage because they contain account and canvas data. The commands create a new file with owner-only permissions and reject existing destinations or SQLite sidecars. Restore migrates and checks the copy before publishing it. The backup file retains its original schema.

To validate a recovery, start an isolated instance with the restored path, check `/health/ready`, sign in and reopen a known canvas. Stop the original service before switching its configured database path. Retain the previous database and its sidecar files together until you've verified the recovered instance. Deployment-specific recovery time, data loss targets and off-host backup scheduling remain operator decisions.

Share links are bearer URLs. Exclude the `/share/` token segment and sign-in return parameters from proxy logs, tracing and analytics. Link pages and creation responses use `Cache-Control: no-store`. Keep the database and backups private. A link can remain in a pending registration’s return path until verification.

## OpenID Connect

Configure an HTTPS issuer, client ID and protected client secret using `OIDC_ISSUER`, `OIDC_CLIENT_ID` and `OIDC_CLIENT_SECRET`. Register the exact `APP_ORIGIN` plus `/auth/oidc/callback` as the redirect URI. The provider must support authorization code with S256 PKCE, signed ID tokens with verified email claims, and client secret POST authentication. Treat the configured issuer as trusted and exclude callback query strings from request logs.

Users sign in with their password first, open Account, confirm their password and connect an identity with the same verified email. Future browser sign-ins can use that issuer and subject. The integration has deterministic signed-provider fixture coverage. Live provider setup and native handoff still need verification.

Email changes use the same SMTP config. Keep query strings for `/account/confirm-email` out of proxy and observability logs.

## Operations health

Keep `/health/live` and `/health/ready` as the process and writable-storage probes. An optional renderer outage leaves storage readiness and ordinary editing available. When updating the app, rebuild the isolated renderer image so the worker can report a heartbeat through its existing private spool.

Set `OPERATIONS_TOKEN` to 32 random bytes in hexadecimal to enable the private `GET /health/operations` report. Use an `Authorization: Bearer` header from a trusted monitor. The report includes independent storage and renderer status, expired task leases, tasks queued for at least 15 minutes, and recent mail or model failure indicators. The report returns 503 when storage is unavailable. Poll the component fields to alert on optional dependencies. An absent or stale heartbeat marks a configured renderer degraded. Analytics are disabled.

The service emits a generated `X-Request-Id` response header. Correlate a reported error with that ID in JSON logs. Monitor credentials, URLs, email addresses, private design contents and exception messages are excluded from the diagnostics.

## Instance administration

Set `ADMIN_EMAILS` in the app environment to a comma-separated list of exact account email addresses. Each account must complete email verification or verified OpenID Connect linking before it can open `/admin`. Administrators can search instance records and feedback and add an existing verified account as a workspace member. The normal canvas and integration APIs still enforce ordinary membership.

In the admin canvas list, enter a support reason and open the read-only view for the selected canvas. The browser session is restricted to that canvas's previews for up to 15 minutes. Use **Exit support view** to restore the administrator session. Session expiry and sign-out remove support access. Workspace membership and support actions have an operator audit record.

Use **Instance settings** under `/admin` to change password signup, enable automatic OIDC sign-in, or select a default workspace by ID. Production password signup requires configured verification mail. A default workspace also requires verification mail. Verified new accounts can join the selected workspace with member access if its membership policy allows it. Restoring defaults returns to the deployment signup setting and clears the workspace and automatic redirect.

An allowlisted, verified administrator must complete a sign-in through the configured OIDC issuer before automatic redirects can be enabled. If that prerequisite disappears, the app falls back to normal sign-in. Open `/signin?manual=1` to use the password form even while automatic redirects are enabled. Provider setup and secrets remain in the deployment environment.

## Optional private PNG and PDF renderer

Enable rendering by adding `-f deploy/renderer.compose.yaml` to the existing Compose invocation. Set `DESIGNDESK_RENDER_SPOOL` in `deploy/production.env` to a dedicated absolute host directory writable by the container's `node` user (UID/GID 1000 inside each container). On a rootful Docker host, prepare it with owner 1000:1000 and mode 0700. For rootless Docker, use the mapped UID/GID. Keep this directory separate from app data, configuration and backups.

The worker runs in its own read-only, resource-limited container with networking disabled. The only shared mount contains transient render jobs and output and must be kept private. Do not bind the app database, secrets or Docker socket into the worker. The app builds a self-contained snapshot, submits one render at a time and removes the job after serving the PNG or after timeout. On an unclean app shutdown, clear orphaned jobs from the dedicated directory while both services are stopped.

PNG export becomes available in the selected frame's review panel. Use **Export frames as PDF** in the editor's frame list to combine the selected page's frames. Browsers and API clients receive private attachments. If the worker is stopped or unavailable, ordinary editing and HTML export remain usable.

Rebuild the renderer image after upgrading to enable PDF import. **Fonts and media → Import as frames** supports static SVG without the worker. With the worker, an editor can place up to four pages from an unencrypted PDF of at most 5 MiB and 100 pages. The worker uses the Debian Poppler tools offline and caps each page at 1536 pixels along its long edge. The frames retain static page images. Interactive PDF content and editable PDF text are unavailable.

Canvas owners can separately share a live frame image using an expiring URL. The app caches up to eight live images for 60 seconds within a 16 MiB memory budget. Each fetch rechecks the grant and uses a key based on the saved revision, viewport and rendered dependencies. Keep `/frame-image/*` out of access logs that retain request paths and avoid intermediate caches for these URLs. The bundled Caddy configuration discards request fields from its logs.

### Optional website capture

Enable the isolated renderer and set `WEBSITE_CAPTURE_HOSTS` in the app environment to a comma-separated list of exact, operator-approved public DNS names. Only approve sites whose pages may be captured. The app requires direct outbound HTTPS on port 443 and public IPv4 DNS answers for these names. It checks DNS when connecting, pins the checked address for that TLS connection, and refuses redirects. The renderer stays offline. The app fetches HTML without the user's web session or proxy credentials, and runs the sanitized snapshot without remote scripts or resources. Website capture is disabled when either the host list or renderer is absent.

Editors can find **Import a website** under **Fonts and media**. Discovery lists the starting page and up to 11 same-origin links from that page. Preview shows the selected viewport, which defaults to 1280 × 720, and explains what capture omits. Import places one to four selected pages on the destination page atomically. Supported markup remains editable within the source limit. Larger snapshots use private PNG assets and count toward the canvas media quota.

### Optional outbound webhooks

Set `WEBHOOK_HOSTS` to exact public HTTPS hostnames approved for delivery. Provide a private 32-byte hexadecimal `WEBHOOK_KEY` in the app environment. DesignDesk uses this key to encrypt subscription signing secrets in SQLite. Retain the same protection key in secure operator storage for recovery. Rotating an individual subscription secret uses the application UI or API. Replacing the protection key makes previously encrypted secrets unreadable until the subscriptions are rotated.

The app needs direct public IPv4 DNS and HTTPS access to approved hosts. It pins the checked address for each TLS request and never follows redirects. Keep the destination restricted to a receiver authorized for that canvas. DesignDesk records delivery status and retry counts without retaining receiver response bodies.

## Optional asset URL imports

Set `ASSET_IMPORT_HOSTS` to comma-separated exact hostnames of trusted public image origins. The importer accepts HTTPS on port 443 and rejects redirects. Direct mode connects to a checked public IPv4 address while verifying TLS for the approved hostname. When the deployment needs a proxy, set `ASSET_IMPORT_USE_PROXY=true` and supply an `HTTPS_PROXY` that enforces public-address egress and prevents access to private services. Approve only hosts that serve images intended for import. File uploads and paste work without configuring URL imports.

## Optional hosted design models

Set `MODEL_KEYRING` through protected configuration to a JSON object with `active` and `keys`. Use a key ID such as `v1` and generate a 32-byte key represented by 64 hex characters using `openssl rand -hex 32`. Keep the keyring separate from database backups. To rotate the encryption key, add a new key under a new ID, select it as active, and reconnect existing provider accounts before removing the old key. Reconnecting invalidates runs pinned to the old provider credential revision.

Enable HTTPS egress only as needed to `api.openai.com` and `api.anthropic.com`. Use the platform's trusted proxy configuration where required. Users connect their own provider keys from **Account → Model accounts** and explicitly choose the hosted runner for a task. The app sends the brief, selected context and attached PNGs to that provider. Usage remains on the selected provider account. With no keyring, local workers and manual editing remain available.

Review provider access, supported models, usage terms and real test credentials before enabling hosted model runs for a deployment. The account page displays usage reported by parsed provider responses. Use the provider's account for billing totals and for incidents where a request completed remotely after a timeout.

### Optional account integrations

Set a separate 32-byte hexadecimal `INTEGRATION_KEY` and the chosen provider's client ID and secret. Store the encryption key outside database backups. Configure GitHub's exact callback as `APP_ORIGIN/auth/integrations/github/callback` and Linear's as `APP_ORIGIN/auth/integrations/linear/callback`, substituting the deployed origin.

The app needs HTTPS access to `github.com` and `api.github.com` for GitHub or `api.linear.app` for Linear. The browser also needs access to the provider's consent page. GitHub consent requests `read:user` and Linear consent requests `read`. Account integrations do not grant DesignDesk sign-in or canvas access. Disconnect clears the local credential and pending consent. Revoke the grant at the provider as well if provider-side revocation is needed. Expired connections can be reauthorized from **Provider connections**.


## Optional Stripe test billing

Use a dedicated HTTPS staging instance and explicitly enrolled test workspaces. Set a Stripe test-mode secret key in `STRIPE_TEST_KEY`, the ID of a per-seat recurring test price in `STRIPE_TEST_PRICE`, and a test customer portal configuration in `STRIPE_TEST_PORTAL`. Enable quantity changes for that price in the portal configuration. Set `STRIPE_TEST_WORKSPACES` to a comma-separated list of existing DesignDesk workspace UUIDs. Keep the test key and webhook signing secret in protected runtime settings.

Register `/api/v1/integrations/stripe/webhook` on that instance for `checkout.session.completed`, `checkout.session.expired`, `customer.subscription.updated`, and `customer.subscription.deleted`. Set the endpoint signing secret as `STRIPE_TEST_WEBHOOK_SECRET` and allow outbound HTTPS to `api.stripe.com`. Start checkout from the workspace owner's billing panel. Changes take effect after a signed event and a fresh subscription lookup. Use Stripe's test cards and validate plan status, seat changes, a duplicate event, and cancellation before expanding the pilot.

Owner and member accounts and pending invitations each reserve a seat. An inactive subscription blocks additional people and canvases while existing work stays accessible. An out-of-policy quantity or price blocks growth until Stripe records a supported plan. If checkout returns an unconfirmed result, retry with its original quantity. If it remains unconfirmed, use Stripe's test dashboard and webhook retry to reconcile the existing checkout before starting another. Cancel and reconcile the subscription before deleting a pilot workspace. Unenrolled workspaces use the existing self-hosted workflow. Live-mode payment keys are rejected.
