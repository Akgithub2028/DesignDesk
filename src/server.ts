import { createServer } from 'node:http'
import type { DatabaseSync } from 'node:sqlite'
import { verifyWritable } from './database.js'
import { json } from './http.js'

export function createApp(database: DatabaseSync) {
  return createServer((request, response) => {
    if (request.method === 'GET' && request.url === '/health/live') {
      json(response, 200, { status: 'ok' })
    } else if (request.method === 'GET' && request.url === '/health/ready') {
      try {
        verifyWritable(database)
        json(response, 200, { status: 'ok', storage: 'writable' })
      } catch {
        json(response, 503, { status: 'unavailable', storage: 'unavailable' })
      }
    } else {
      json(response, 404, { error: { code: 'NOT_FOUND', message: 'This route could not be found.' } })
    }
  })
}
