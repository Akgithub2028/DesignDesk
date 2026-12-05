import assert from 'node:assert/strict'
import { execFile, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { readConfig } from '../src/config.js'
import { openDatabase } from '../src/database.js'
import { createApp } from '../src/server.js'
import { copyMedia, getMedia, saveMedia } from '../src/frame-media.js'
import { createCanvases } from '../src/canvases.js'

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

  const entry = fileURLToPath(new URL('../src/legacy-index.js', import.meta.url))
  const startup = spawnSync(process.execPath, [entry], {
    env: { DATABASE_PATH: path, APP_ORIGIN: 'http://localhost:3000' },
    encoding: 'utf8',
    timeout: 5000,
  })
  assert.equal(startup.status, 1)
  assert.match(startup.stderr, /Unsupported database schema/)
  assert.doesNotMatch(startup.stdout, /"event":"listening"/)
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

test('operator diagnostics keep canvas writes available during renderer failure and redact delivery errors', async t => {
  const database = openDatabase(':memory:')
  const spool = mkdtempSync(join(tmpdir(), 'designdesk-render-ops-'))
  const token = 'e'.repeat(64)
  const config = readConfig({ OPERATIONS_TOKEN: token, RENDER_SPOOL: spool,
    SMTP_URL: 'smtps://localhost', EMAIL_FROM: 'mailer@example.test' })
  const log = t.mock.method(console, 'error', () => undefined)
  const clock = Date.now()
  let proof: URL | undefined
  const server = createApp(database, config, { now: () => clock,
    sendVerification: async (_recipient, link) => {
      proof = link
      throw new Error('private delivery exception')
    } })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  config.origin = new URL(origin)
  t.after(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()))
    database.close()
    rmSync(spool, { recursive: true, force: true })
  })
  const diagnostics = (key?: string) => fetch(origin + '/health/operations', {
    headers: key ? { authorization: 'Bearer ' + key } : {},
  })
  assert.equal((await diagnostics()).status, 404)
  assert.equal((await diagnostics('f'.repeat(64))).status, 404)
  assert.equal((await fetch(origin + '/health/ready')).status, 200)
  const initial = await (await diagnostics(token)).json()
  assert.equal(initial.renderer.status, 'degraded')
  assert.equal(initial.storage, 'writable')
  assert.equal(initial.analytics, 'disabled')

  const request = (path: string, body: object, cookie = '') => fetch(origin + path, {
    method: 'POST', redirect: 'manual', headers: { cookie, origin, 'content-type': 'application/json' }, body: JSON.stringify(body),
  })
  const email = 'private-address@example.test'
  const password = 'private fixture password'
  const registered = await request('/register', { name: 'Operations fixture', email, password })
  assert.equal(registered.status, 503)
  assert.ok(proof)
  const id = registered.headers.get('x-request-id')
  assert.match(id ?? '', /^[a-f0-9-]{36}$/)
  const logged = JSON.stringify(log.mock.calls.map(call => call.arguments))
  assert.ok(logged.includes(id!))
  assert.ok(logged.includes('account_email_delivery_failed'))
  assert.doesNotMatch(logged, /private delivery exception|private-address|proof=|private fixture password/)

  const verification = await fetch(origin + proof.pathname + proof.search, { redirect: 'manual' })
  const linkCookie = verification.headers.getSetCookie().find(value => value.startsWith('designdesk-proof='))!.split(';')[0]!
  const signedIn = await request('/verify-email', { password }, linkCookie)
  const session = signedIn.headers.getSetCookie().find(value => value.startsWith('designdesk='))!.split(';')[0]!
  const created = await request('/api/v1/canvas', { title: 'Private operations canvas' }, session)
  assert.equal(created.status, 201)
  const { canvas } = await created.json()
  const renamed = await request('/api/v1/canvas/' + canvas.id, { title: 'Canvas still writable' }, session)
  assert.equal(renamed.status, 200)

  const heartbeat = join(spool, '.renderer-heartbeat')
  writeFileSync(heartbeat, '')
  utimesSync(heartbeat, new Date(clock), new Date(clock))
  const healthy = await diagnostics(token)
  assert.equal(healthy.headers.get('cache-control'), 'no-store')
  const report = await healthy.json()
  assert.equal(report.renderer.status, 'available')
  assert.deepEqual(report.mail, { configured: true, recentFailure: true })
  assert.doesNotMatch(JSON.stringify(report), /example.test|Canvas still writable|Private operations canvas|designdesk-render-ops-/)

  utimesSync(heartbeat, new Date(clock - 31_000), new Date(clock - 31_000))
  assert.equal((await (await diagnostics(token)).json()).renderer.status, 'degraded')
  database.exec('PRAGMA query_only = ON')
  assert.equal((await fetch(origin + '/health/live')).status, 200)
  assert.equal((await fetch(origin + '/health/ready')).status, 503)
  assert.equal((await diagnostics(token)).status, 503)
})

test('shutdown closes an open canvas event stream and refuses new streams', { timeout: 8000 }, async t => {
  const database = openDatabase(':memory:')
  const shutdown = new AbortController()
  const server = createApp(database, readConfig({}), { shutdown: shutdown.signal })
  server.listen(0, '127.0.0.1')
  t.after(async () => {
    server.close()
    server.closeAllConnections()
    await once(server, 'close')
    database.close()
  })
  await once(server, 'listening')
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  function post(path: string, fields: object, cookie = '') {
    return fetch(origin + path, {
      method: 'POST',
      redirect: 'manual',
      headers: { origin: 'http://localhost:3000', cookie, 'content-type': 'application/json' },
      body: JSON.stringify(fields),
      signal: AbortSignal.timeout(4000),
    })
  }
  const registered = await post('/register', {
    name: 'Stream tester', email: 'stream@example.test', password: 'synthetic stream passphrase',
  })
  assert.equal(registered.status, 303)
  const cookie = registered.headers.get('set-cookie')!.split(';')[0]!
  const created = await post('/api/v1/canvas', { title: 'Stream test' }, cookie)
  assert.equal(created.status, 201)
  const { canvas } = await created.json()
  const events = origin + '/canvas/' + canvas.id + '/events'
  const options = { headers: { cookie }, signal: AbortSignal.timeout(4000) }
  const stream = await fetch(events, options)
  assert.equal(stream.status, 200)
  assert.match(stream.headers.get('content-type') ?? '', /^text\/event-stream/)
  shutdown.abort()
  assert.match(await stream.text(), /event: canvas/)
  assert.equal((await fetch(events, options)).status, 503)
})

test('storage CLI backs up live committed edits and restores a verified private copy', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'designdesk-backup-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const source = join(directory, 'current.sqlite')
  const snapshot = join(directory, 'backup.sqlite')
  const restored = join(directory, 'restore.sqlite')
  const db = openDatabase(source)
  t.after(() => db.close())
  db.prepare('INSERT INTO accounts (id, email, name, salt, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)').run('owner', 'owner@example.test', 'Owner', 'fixture', 'fixture', 1)
  db.prepare('INSERT INTO canvases (id, owner_id, title, updated_at) VALUES (?, ?, ?, ?)').run('canvas', 'owner', 'Committed title', 1)
  db.prepare('INSERT INTO pages (id, canvas_id, title, position) VALUES (?, ?, ?, ?)').run('page', 'canvas', 'Page 1', 0)
  db.prepare('INSERT INTO canvases (id, owner_id, title, updated_at) VALUES (?, ?, ?, ?)').run('copy', 'owner', 'Canvas copy', 1)
  const image = readFileSync(new URL('../../test/fixtures/transparent.png', import.meta.url))
  const canvas = createCanvases(db).getSummary('owner', 'canvas')
  const asset = saveMedia(db, canvas, { kind: 'image', name: 'Fixture image', type: 'image/png', bytes: image })
  copyMedia(db, 'canvas', 'copy', new Map())
  const copiedAsset = String(db.prepare('SELECT id FROM canvas_media WHERE canvas_id = ?').get('copy')?.id)
  assert.notEqual(asset, copiedAsset)
  assert.throws(() => getMedia(db, 'copy', asset), /unavailable/)
  assert.equal(db.prepare('SELECT count(*) AS count FROM media_objects').get()?.count, 1)

  const cli = fileURLToPath(new URL('../src/storage-cli.js', import.meta.url))
  const run = (operation: string, input: string, output: string) =>
    promisify(execFile)(process.execPath, [cli, operation, input, output], { timeout: 5000 })

  await run('backup', source, snapshot)
  assert.equal(statSync(snapshot).mode & 0o777, 0o600)
  db.prepare('UPDATE canvases SET title = ? WHERE id = ?').run('Later title', 'canvas')
  await assert.rejects(run('backup', source, snapshot), /new destination/)
  await run('restore', snapshot, restored)
  await assert.rejects(run('restore', snapshot, restored), /new destination/)
  const restoredDb = openDatabase(restored)
  try {
    assert.equal(restoredDb.prepare('SELECT title FROM canvases WHERE id = ?').get('canvas')?.title, 'Committed title')
    assert.equal(restoredDb.prepare('SELECT title FROM pages WHERE id = ?').get('page')?.title, 'Page 1')
    assert.deepEqual(Buffer.from(getMedia(restoredDb, 'canvas', asset).bytes), image)
    restoredDb.prepare('DELETE FROM canvases WHERE id = ?').run('canvas')
    assert.deepEqual(Buffer.from(getMedia(restoredDb, 'copy', copiedAsset).bytes), image)
    assert.equal(restoredDb.prepare('SELECT count(*) AS count FROM media_objects').get()?.count, 1)
    restoredDb.prepare('DELETE FROM canvases WHERE id = ?').run('copy')
    assert.equal(restoredDb.prepare('SELECT count(*) AS count FROM media_objects').get()?.count, 0)
  } finally {
    restoredDb.close()
  }

  const corrupt = join(directory, 'invalid.sqlite')
  const rejected = join(directory, 'failed-restore.sqlite')
  writeFileSync(corrupt, 'not a database')
  await assert.rejects(run('restore', corrupt, rejected))
  assert.equal(existsSync(rejected), false)
  assert.equal(db.prepare('SELECT title FROM canvases WHERE id = ?').get('canvas')?.title, 'Later title')
})

test('restoring a legacy snapshot migrates the copy and preserves existing records', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'designdesk-legacy-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const source = join(directory, 'legacy.sqlite')
  const legacy = new DatabaseSync(source)
  legacy.exec(`CREATE TABLE instance_metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
    INSERT INTO instance_metadata VALUES ('version-fixture', 'preserved');
    PRAGMA user_version = 1;`)
  legacy.close()

  const cli = fileURLToPath(new URL('../src/storage-cli.js', import.meta.url))
  const destination = join(directory, 'restored.sqlite')
  await promisify(execFile)(process.execPath, [cli, 'restore', source, destination], { timeout: 5000 })
  const original = new DatabaseSync(source, { readOnly: true })
  const restored = new DatabaseSync(destination, { readOnly: true })
  const fresh = openDatabase(':memory:')
  try {
    assert.equal(original.prepare('PRAGMA user_version').get()?.user_version, 1)
    assert.deepEqual(restored.prepare('PRAGMA user_version').get(), fresh.prepare('PRAGMA user_version').get())
    assert.equal(restored.prepare('SELECT value FROM instance_metadata WHERE key = ?')
      .get('version-fixture')?.value, 'preserved')
    assert.deepEqual(restored.prepare('SELECT id FROM canvases').all(), [])
  } finally {
    original.close()
    restored.close()
    fresh.close()
  }
})
