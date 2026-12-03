# Deployment

The current development path uses Node.js 24 and a persistent SQLite file. Install with `npm ci`, build with `npm run build`, set a reviewed `.env` using `.env.example`, then start with `npm start`. Local defaults use loopback. The liveness endpoint is `/health/live`. Readiness at `/health/ready` probes the write transaction and returns 503 if storage cannot be used. Startup migrations run before listening.

Production configuration requires a canonical HTTPS `APP_ORIGIN`, a persistent database path and TLS termination in a trusted proxy. Keep SQLite off ephemeral filesystems and use a single service instance. Take and verify a consistent SQLite backup before migrating, then rehearse restore in an isolated environment. A rollback after schema changes needs a compatible binary or a verified snapshot. Data recovery and production traffic gates remain unverified.

A production design may put the browser tier on Vercel and route HTTPS to separate long-lived API/realtime and rendering/worker services. Budget for compute runtime, database storage and backups, object storage and egress, email delivery, model usage and render capacity. Exact costs depend on deployment region and load. There is no provisioned paid infrastructure. Multi-instance service, private asset delivery and isolated rendering require additional engineering and test evidence.

## Verification email

Set `SMTP_URL` and `EMAIL_FROM` to enable verified registration. Production password signup requires both settings. Use `smtp://` with STARTTLS or `smtps://` with implicit TLS. Store credentials in the runtime secret store and URL-encode credentials embedded in the connection URL. The sender must be authorized by the relay. In local development only, an unauthenticated mail catcher on localhost can use `SMTP_LOCAL_PLAINTEXT=true`. No hosted mail provider is required for development.

The verification window is 30 minutes. Users can sign in with their original credentials to request a replacement after a one-minute cooldown. SMTP failures preserve the pending account. Existing accounts keep their access and remain unverified unless they have explicitly proved their email address. Configure proxy and observability logs to omit query strings on `/verify-email`, where the link first arrives before a redirect to a clean URL. Live relay delivery, mailbox placement and operational recovery still need deployment validation.
