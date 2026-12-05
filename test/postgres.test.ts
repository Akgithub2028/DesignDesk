import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { readConfig } from '../src/config.js'
import { createPostgresPool, postgresConfig } from '../src/postgres/connection.js'
import { migratePostgres } from '../src/postgres/migrations.js'

test('hosted connections retain verified TLS and cannot fall back to SQLite', () => {
  const url = 'postgresql://pilot:fixture-password@db.example.test/design?sslmode=require&channel_binding=require'
  assert.equal(postgresConfig(url).ssl, 'verify-full')
  assert.equal(postgresConfig(url).channel_binding, 'require')
  assert.throws(() => postgresConfig(url.replace('require&channel_binding=require', 'disable')), /verified TLS/)
  assert.throws(() => postgresConfig(url + '&sslmode=disable'), /verified TLS/)
  assert.throws(() => readConfig({ DATABASE_URL: url }), /still requires persistent SQLite/)
  assert.throws(() => readConfig({ RENDER: 'true' }), /still requires persistent SQLite/)
})

test('native PostgreSQL migrations are atomic, maintain tenant relationships and preserve data', async t => {
  const url = process.env.DESIGNDESK_TEST_POSTGRES_URL
  const target = postgresConfig(url)
  assert.ok(typeof target.host === 'string' && ['127.0.0.1', '::1', 'localhost'].includes(target.host) && target.database === 'designdesk_test',
    'Use a disposable loopback PostgreSQL database named designdesk_test.')
  const pool = createPostgresPool(url)
  t.after(() => pool.end())
  const schemas = await pool.unsafe("SELECT 1 FROM pg_namespace WHERE nspname = 'designdesk'")
  assert.equal(schemas.length, 0, 'Start with a fresh test database.')

  // A conflict during DDL rolls back both new application tables and the history table.
  await pool.unsafe('CREATE SCHEMA designdesk; CREATE TABLE designdesk.canvases (placeholder integer)')
  await assert.rejects(migratePostgres(pool), { code: '42P07' })
  const undone = await pool.unsafe(
    "SELECT to_regclass('designdesk.accounts') AS accounts, to_regclass('designdesk.schema_migrations') AS history",
  )
  assert.deepEqual([...undone], [{ accounts: null, history: null }])
  await pool.unsafe('DROP TABLE designdesk.canvases')

  const attempts = await Promise.all([migratePostgres(pool), migratePostgres(pool)])
  assert.deepEqual(attempts.map(item => item.applied).sort(), [0, 1])

  const owner = randomUUID()
  const canvas = randomUUID()
  const otherCanvas = randomUUID()
  const page = randomUUID()
  await pool.unsafe(
    'INSERT INTO designdesk.accounts (id,email,name,salt,password_hash,created_at) VALUES ($1,$2,$3,$4,$5,$6)',
    [owner, 'pilot@example.test', 'Pilot', 'fixture-salt', 'fixture-hash', Date.now()],
  )
  await pool.unsafe('INSERT INTO designdesk.canvases (id,owner_id,title,updated_at) VALUES ($1,$2,$3,$4), ($5,$2,$6,$4)',
    [canvas, owner, 'Saved Design', Date.now(), otherCanvas, 'Other Design'])
  await pool.unsafe('INSERT INTO designdesk.pages (id,canvas_id,title,position) VALUES ($1,$2,$3,$4)', [page, canvas, 'Page 1', 0])
  const createFrame = (canvasId: string) => pool.unsafe(
    `INSERT INTO designdesk.frames (id,canvas_id,page_id,title,x,y,width,height,rotation,fill,source)
     VALUES ($1,$2,$3,$4,0,0,200,150,0,'white','<p>Persisted design</p>')`,
    [randomUUID(), canvasId, page, 'Frame'],
  )
  await assert.rejects(createFrame(otherCanvas), { code: '23503' })
  await createFrame(canvas)
  const reopened = createPostgresPool(url)
  t.after(() => reopened.end())
  assert.equal((await migratePostgres(reopened)).applied, 0)
  const result = await reopened.unsafe('SELECT title, source FROM designdesk.frames WHERE canvas_id = $1', [canvas])
  assert.deepEqual([...result], [{ title: 'Frame', source: '<p>Persisted design</p>' }])
  await pool.unsafe("UPDATE designdesk.schema_migrations SET checksum = 'changed' WHERE version = 1")
  await assert.rejects(migratePostgres(reopened), /history differs/)
})
