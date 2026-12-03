import { readConfig } from './config.js'
import { openDatabase } from './database.js'
import { createApp } from './server.js'

process.umask(0o077)
const config = readConfig(process.env)
const database = openDatabase(config.databasePath)
const server = createApp(database, config)

server.once('error', (error: NodeJS.ErrnoException) => {
  console.error(JSON.stringify({ event: 'listen_failed', code: error.code }))
  database.close()
  process.exitCode = 1
})

server.listen(config.port, config.host, () => {
  console.log(JSON.stringify({ event: 'listening', port: config.port }))
})

function stop() {
  server.close(error => {
    database.close()
    if (error) process.exitCode = 1
  })
}
process.once('SIGTERM', stop)
process.once('SIGINT', stop)
