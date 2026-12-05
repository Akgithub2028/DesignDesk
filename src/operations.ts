import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID, timingSafeEqual } from 'node:crypto'
import { lstat } from 'node:fs/promises'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { Config } from './config.js'
import { verifyWritable } from './database.js'

const heartbeatMaxAge = 30_000
const recentWindow = 15 * 60_000
type Failure = 'mail' | 'model' | 'renderer' | 'request'

export function createOperations(database: DatabaseSync, config: Config, now = Date.now) {
  const correlation = new AsyncLocalStorage<string>()
  const failures = new Map<Failure, number>()
  const operatorKey = config.operationsToken

  function storage() {
    try {
      verifyWritable(database)
      return 'writable'
    } catch {
      return 'unavailable'
    }
  }

  async function renderer() {
    if (!config.renderSpool) return 'disabled'
    try {
      const marker = await lstat(join(config.renderSpool, '.renderer-heartbeat'))
      const age = now() - marker.mtimeMs
      return marker.isFile() && age >= -1_000 && age <= heartbeatMaxAge ? 'available' : 'degraded'
    } catch {
      return 'degraded'
    }
  }

  async function report() {
    const writeStatus = storage()
    let tasks: { waiting: number, expiredLeases: number } | undefined
    try {
      const time = now()
      tasks = database.prepare(`
        SELECT
          (SELECT count(*) FROM design_tasks WHERE state = 'queued' AND updated_at <= ?) AS waiting,
          (SELECT count(*) FROM design_tasks WHERE state = 'running' AND lease_until <= ?) AS expiredLeases
      `).get(time - recentWindow, time) as { waiting: number, expiredLeases: number }
    } catch {
      // Storage status and dependency checks remain available if this read fails.
    }
    const recent = (kind: Failure) => (failures.get(kind) ?? -Infinity) >= now() - recentWindow
    return {
      application: 'ok',
      storage: writeStatus,
      renderer: { status: await renderer(), recentFailure: recent('renderer') },
      mail: { configured: Boolean(config.mail), recentFailure: recent('mail') },
      models: { configured: Boolean(config.modelKeyring), recentFailure: recent('model') },
      tasks,
      requestFailure: recent('request'),
      analytics: 'disabled',
    }
  }

  return {
    correlation,
    storage,
    report,
    authorized(header: string | undefined) {
      const match = /^Bearer ([0-9a-f]{64})$/i.exec(header ?? '')
      return Boolean(operatorKey && match?.[1] && timingSafeEqual(operatorKey, Buffer.from(match[1], 'hex')))
    },
    record(kind: Failure, event: string) {
      failures.set(kind, now())
      // Callers provide fixed event names. Exception, request and provider contents stay out of logs.
      console.error(JSON.stringify({ event, requestId: correlation.getStore() ?? randomUUID() }))
    },
  }
}
