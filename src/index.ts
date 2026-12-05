import { once } from 'node:events'
import type { Server } from 'node:http'
import postgres from 'postgres'
import { createPostgresApp } from './postgres/app.js'
import { migratePostgres } from './postgres/migrations.js'
import { verifyPostgresWritable } from './postgres/operations.js'
import { readPostgresWebConfig } from './postgres/web-config.js'

process.umask(0o077)

function errorCode(error: unknown) {
  const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined
  return typeof code === 'string' && /^[A-Z0-9_]{1,32}$/.test(code) ? code : undefined
}

async function main() {
  const config = readPostgresWebConfig(process.env)
  const pool = postgres(config.database)
  const shutdown = new AbortController()
  let server: Server | undefined
  let stage = 'migrations'

  function stop() {
    if (shutdown.signal.aborted) return
    shutdown.abort()
    if (!server) {
      void closePool()
      return
    }

    const closing = server
    const deadline = setTimeout(() => {
      console.error(JSON.stringify({ event: 'shutdown_timeout' }))
      closing.closeAllConnections()
      process.exitCode = 1
    }, 20_000).unref()

    closing.close(error => {
      clearTimeout(deadline)
      if (error) process.exitCode = 1
      void closePool()
    })
  }

  async function closePool() {
    try {
      await pool.end({ timeout: 5 })
    } catch (error) {
      console.error(JSON.stringify({ event: 'postgres_shutdown_failed', code: errorCode(error) }))
      process.exitCode = 1
    }
  }

  process.once('SIGTERM', stop)
  process.once('SIGINT', stop)
  try {
    const migrations = await migratePostgres(pool)
    if (shutdown.signal.aborted) return
    stage = 'storage'
    await verifyPostgresWritable(pool)
    if (shutdown.signal.aborted) return
    stage = 'listen'
    server = createPostgresApp(pool, config.origin, config.inviteSignupEnabled, shutdown.signal, { token: config.operationsToken })
    const listening = once(server, 'listening')
    server.listen(config.port, config.host)
    await listening
    console.log(JSON.stringify({ event: 'listening', port: config.port, database: 'postgresql', migrations }))
  } catch (error) {
    if (shutdown.signal.aborted) return
    console.error(JSON.stringify({ event: 'startup_failed', stage, code: errorCode(error) }))
    process.exitCode = 1
    await closePool()
  }
}

void main().catch(error => {
  // Configuration validation emits fixed messages without interpolating input values.
  console.error(JSON.stringify({ event: 'startup_failed', stage: 'configuration', message: error.message }))
  process.exitCode = 1
})
