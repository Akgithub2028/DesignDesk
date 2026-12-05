import { randomUUID, timingSafeEqual } from 'node:crypto'
import type { Sql } from 'postgres'

type Failure = 'mail' | 'request'
type RendererStatus = 'disabled' | 'available' | 'degraded'

export type PostgresOperationsOptions = {
  token?: Buffer
  rendererStatus?: () => Promise<RendererStatus>
  mailConfigured?: boolean
}

export async function verifyPostgresWritable(pool: Sql) {
  // Check the application's update privilege and read-only state without changing data.
  await pool`UPDATE designdesk.canvases SET updated_at = updated_at WHERE false`
}

export function createPostgresOperations(pool: Sql, options: PostgresOperationsOptions, now = Date.now) {
  const failures = new Map<Failure, number>()
  const recent = (kind: Failure) => (failures.get(kind) ?? -Infinity) >= now() - 900_000

  async function storage() {
    try {
      await verifyPostgresWritable(pool)
      return 'writable'
    } catch {
      return 'unavailable'
    }
  }

  return {
    storage,
    authorized(header: string | undefined) {
      const match = /^Bearer ([0-9a-f]{64})$/i.exec(header ?? '')
      return Boolean(options.token?.length === 32 && match?.[1] &&
        timingSafeEqual(options.token, Buffer.from(match[1], 'hex')))
    },
    async report() {
      const [writeStatus, renderer] = await Promise.all([
        storage(),
        options.rendererStatus?.().catch(() => 'degraded' as const) ?? 'disabled',
      ])
      return { application: 'ok', storage: writeStatus, renderer: { status: renderer },
        mail: { configured: Boolean(options.mailConfigured), recentFailure: recent('mail') },
        models: { configured: false }, tasks: { dispatch: 'disabled' }, requestFailure: recent('request'), analytics: 'disabled' }
    },
    record(kind: Failure, event: string) {
      failures.set(kind, now())
      const requestId = randomUUID()
      console.error(JSON.stringify({ event, requestId }))
      return requestId
    },
  }
}
