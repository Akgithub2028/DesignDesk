import { readConfig } from './config.js'
import { openDatabase } from './database.js'
import { createApp } from './server.js'

process.umask(0o077)
const config = readConfig(process.env)
const database = openDatabase(config.databasePath)
const shutdown = new AbortController()
const server = createApp(database, config, { shutdown: shutdown.signal })

server.once('error', (error: NodeJS.ErrnoException) => {
  console.error(JSON.stringify({ event: 'listen_failed', code: error.code }))
  database.close()
  process.exitCode = 1
})

server.listen(config.port, config.host, () => {
  console.log(JSON.stringify({ event: 'listening', port: config.port }))
})

function stop() {
  if (shutdown.signal.aborted) return
  const deadline = setTimeout(() => {
    console.error(JSON.stringify({ event: 'shutdown_timeout' }))
    server.closeAllConnections()
    process.exitCode = 1
  }, 20_000)
  deadline.unref()
  server.close(error => {
    clearTimeout(deadline)
    database.close()
    if (error) process.exitCode = 1
  })
  shutdown.abort()
}
process.on('SIGTERM', stop)
process.on('SIGINT', stop)
