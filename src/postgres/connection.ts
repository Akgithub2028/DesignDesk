import postgres from 'postgres'
import type { Options } from 'postgres'

export function postgresConfig(value: string | undefined): Options {
  try {
    const url = new URL(value ?? '')
    const database = decodeURIComponent(url.pathname.slice(1))
    const user = decodeURIComponent(url.username)
    const password = decodeURIComponent(url.password)
    if (!['postgresql:', 'postgres:'].includes(url.protocol) || !url.hostname ||
      !database || database.includes('/') || !user || !password || url.hash) throw new Error()
    const allowed = ['sslmode', 'channel_binding']
    for (const key of url.searchParams.keys()) {
      if (!allowed.includes(key) || url.searchParams.getAll(key).length !== 1) throw new Error()
    }
    const hostname = url.hostname.replace(/^\[(.*)\]$/, '$1')
    const local = ['localhost', '127.0.0.1', '::1'].includes(hostname)
    const mode = url.searchParams.get('sslmode') ?? 'verify-full'
    const binding = url.searchParams.get('channel_binding')
    if (!['require', 'verify-full', 'disable'].includes(mode) || (mode === 'disable' && (!local || binding)) ||
      (binding !== null && binding !== 'require' && binding !== 'prefer')) throw new Error()
    return {
      host: hostname, port: url.port ? Number(url.port) : 5432, user, password, database,
      ssl: mode === 'disable' ? false : 'verify-full',
      channel_binding: mode === 'disable' ? 'disable' : binding ?? 'prefer',
      connection: { application_name: 'designdesk', statement_timeout: 20_000, idle_in_transaction_session_timeout: 20_000 },
      connect_timeout: 10,
      idle_timeout: 10,
      queue_timeout: 30,
      max: 4,
      onnotice: () => undefined,
    }
  } catch {
    throw new Error('Configure DATABASE_URL with a valid PostgreSQL URL. Remote connections require verified TLS.')
  }
}

export function createPostgresPool(value: string | undefined) {
  return postgres(postgresConfig(value))
}
