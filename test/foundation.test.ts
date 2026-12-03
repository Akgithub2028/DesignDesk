import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { readConfig } from '../src/config.js'
import { openDatabase } from '../src/database.js'
import { createApp } from '../src/server.js'

test('production configuration requires HTTPS and persistent storage', () => {
  assert.throws(() => readConfig({ NODE_ENV: 'production' }), /requires/)
  assert.throws(() => readConfig({ NODE_ENV: 'production', APP_ORIGIN: 'http://localhost', DATABASE_PATH: 'db.sqlite' }), /HTTPS/)
  assert.throws(() => readConfig({ NODE_ENV: 'production', APP_ORIGIN: 'https://localhost', DATABASE_PATH: ':memory:' }), /persistent/)
  assert.equal(readConfig({ NODE_ENV: 'production', APP_ORIGIN: 'https://localhost', DATABASE_PATH: 'db.sqlite' }).passwordSignup, false)
})

test('migration retains records on restart and refuses a newer schema', t => {
  const directory = mkdtempSync(join(tmpdir(), 'designdesk-schema-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const path = join(directory, 'data.sqlite')
  const initial = openDatabase(path)
  initial.prepare('INSERT INTO instance_metadata VALUES (?, ?)').run('test', 'retained')
  initial.close()

  const reopened = openDatabase(path)
  assert.equal(reopened.prepare('SELECT value FROM instance_metadata WHERE key = ?').get('test')?.value, 'retained')
  reopened.exec('PRAGMA user_version = 9000')
  reopened.close()
  assert.throws(() => openDatabase(path), /Unsupported database schema/)
})

test('HTTP readiness checks storage and returns degraded status independently of liveness', async t => {
  const database = openDatabase(':memory:')
  t.after(() => database.close())
  const server = createApp(database, readConfig({}))
  server.listen(0, '127.0.0.1')
  t.after(() => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())))
  await once(server, 'listening')
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const ready = await fetch(`${origin}/health/ready`)
  assert.equal(ready.status, 200)
  assert.deepEqual(await ready.json(), { status: 'ok', storage: 'writable' })
  assert.equal(database.prepare('SELECT count(*) AS count FROM instance_metadata').get()?.count, 0)
  database.exec('DROP TABLE instance_metadata')
  assert.equal((await fetch(`${origin}/health/ready`)).status, 503)
  assert.equal((await fetch(`${origin}/health/live`)).status, 200)
  assert.equal((await fetch(`${origin}/missing`)).status, 404)
})
