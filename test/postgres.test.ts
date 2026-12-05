import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { readConfig } from '../src/config.js'
import { json, RequestError } from '../src/http.js'
import { createPostgresAccounts } from '../src/postgres/accounts.js'
import { createPostgresAuthHttp } from '../src/postgres/auth-http.js'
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

function fixture() {
  const url = process.env.DESIGNDESK_TEST_POSTGRES_URL
  const target = postgresConfig(url)
  assert.ok(typeof target.host === 'string' && ['127.0.0.1', '::1', 'localhost'].includes(target.host) && target.database === 'designdesk_test',
    'Use a disposable loopback PostgreSQL database named designdesk_test.')
  return { url, pool: createPostgresPool(url) }
}

test('native PostgreSQL migrations are atomic, maintain tenant relationships and preserve data', async t => {
  const { url, pool } = fixture()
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
  assert.deepEqual(attempts.map(item => item.applied).sort(), [0, 2])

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
  const [version] = await pool<{ checksum: string }[]>`
    SELECT checksum FROM designdesk.schema_migrations WHERE version = 1
  `
  assert.ok(version)
  await pool.unsafe("UPDATE designdesk.schema_migrations SET checksum = 'changed' WHERE version = 1")
  try {
    await assert.rejects(migratePostgres(reopened), /history differs/)
  } finally {
    await pool`UPDATE designdesk.schema_migrations SET checksum = ${version.checksum} WHERE version = 1`
  }
})

test('PostgreSQL invitation signup and sessions survive reconnect, reject replay and expire', async t => {
  const { url, pool } = fixture()
  t.after(() => pool.end())
  await migratePostgres(pool)
  const started = Date.now()
  let clock = started
  const accounts = createPostgresAccounts(pool, () => clock)
  const email = 'invited-user@example.test'
  const fields = { email, password: 'synthetic fixture passphrase', name: 'Invited user' }
  const replaced = await accounts.issueInvitation(email)
  const invitation = await accounts.issueInvitation(email.toUpperCase())
  const [stored] = await pool`SELECT token_digest FROM designdesk.signup_invitations WHERE email = ${email}`
  assert.notEqual(stored?.token_digest, invitation)
  await assert.rejects(accounts.register({ ...fields, invitation: replaced }, 'fixture'), { status: 403 })
  await assert.rejects(accounts.register({ ...fields, email: 'other@example.test', invitation }, 'fixture'), { status: 403 })

  await pool`ALTER TABLE designdesk.sessions ADD CONSTRAINT fixture_session_failure CHECK (false) NOT VALID`
  try {
    await assert.rejects(accounts.register({ ...fields, invitation }, 'fixture'), { code: '23514' })
    assert.equal((await pool`SELECT id FROM designdesk.accounts WHERE email = ${email}`).length, 0)
  } finally {
    await pool`ALTER TABLE designdesk.sessions DROP CONSTRAINT fixture_session_failure`
  }

  const attempts = await Promise.allSettled([
    accounts.register({ ...fields, invitation }, 'fixture'),
    accounts.register({ ...fields, invitation }, 'fixture'),
  ])
  assert.deepEqual(attempts.map(item => item.status).sort(), ['fulfilled', 'rejected'])
  const success = attempts.find(item => item.status === 'fulfilled')
  assert.ok(success)
  const { account, token } = success.value
  const [profile] = await pool`SELECT email_verified_at FROM designdesk.accounts WHERE id = ${account.id}`
  assert.equal(profile?.email_verified_at, null)

  const otherPool = createPostgresPool(url)
  t.after(() => otherPool.end())
  const reopened = createPostgresAccounts(otherPool, () => clock)
  assert.deepEqual({ ...await reopened.find(token) }, account)
  await assert.rejects(reopened.issueInvitation(email), { status: 409 })
  await assert.rejects(reopened.signIn({ ...fields, password: 'incorrect' }, 'fixture'), { status: 401 })
  const signedIn = await reopened.signIn(fields, 'fixture', token)
  assert.equal(await reopened.find(token), undefined)
  assert.ok(await reopened.find(signedIn.token))
  await reopened.signOut(signedIn.token)
  assert.equal(await reopened.find(signedIn.token), undefined)

  const expiringEmail = 'expired@example.test'
  const expiringInvite = await reopened.issueInvitation(expiringEmail)
  const expiringSession = await reopened.signIn(fields, 'fixture')
  clock += 48 * 60 * 60_000
  await assert.rejects(reopened.register({ ...fields, email: expiringEmail, invitation: expiringInvite }, 'fixture'), { status: 403 })
  clock = started + 7 * 24 * 60 * 60_000
  assert.equal(await reopened.find(expiringSession.token), undefined)
})

test('PostgreSQL HTTP auth defaults closed and protects the browser session', async t => {
  const { pool } = fixture()
  t.after(() => pool.end())
  await migratePostgres(pool)
  const origin = new URL('https://app.example.test')
  let auth = createPostgresAuthHttp(pool, origin)
  const server = createServer((request, response) => {
    void (async () => {
      const url = new URL(request.url ?? '/', origin)
      if (await auth.handle(request, response, url, request.socket.remoteAddress ?? 'fixture')) return
      const account = await auth.current(request)
      if (url.pathname === '/session' && account) json(response, 200, account)
      else json(response, 401, { error: 'AUTH_REQUIRED' })
    })().catch(error => {
      if (!(error instanceof RequestError)) {
        t.diagnostic('Unexpected auth request failure.')
        json(response, 500, { error: 'INTERNAL_ERROR' })
      } else {
        json(response, error.status, { error: error.code })
      }
    })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())))
  const root = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const email = 'http-pilot@example.test'
  const fields = { name: 'HTTP pilot', email, password: 'synthetic fixture passphrase' }

  function send(path: string, fields: Record<string, string>, cookie = '', source = origin.origin) {
    return fetch(root + path, {
      method: 'POST', redirect: 'manual',
      headers: { origin: source, cookie },
      body: new URLSearchParams(fields),
    })
  }

  function readCookie(response: Response) {
    const header = response.headers.get('set-cookie')
    assert.ok(header)
    assert.match(header, /^__Host-designdesk=[a-f0-9]{64}; Path=\/; Max-Age=604800; HttpOnly; SameSite=Lax; Secure$/)
    return header.split(';')[0]!
  }

  assert.equal((await fetch(root + '/register')).status, 403)
  assert.equal((await send('/register', fields)).status, 403)
  auth = createPostgresAuthHttp(pool, origin, true)
  const signupPage = await fetch(root + '/register').then(response => response.text())
  assert.match(signupPage, /Invitation code/)
  assert.match(signupPage, /no email password recovery/)
  assert.equal((await send('/register', fields)).status, 403)

  const invitation = await createPostgresAccounts(pool).issueInvitation(email)
  assert.equal((await send('/register', { ...fields, invitation }, '', 'https://other.example.test')).status, 403)
  const created = await send('/register', { ...fields, invitation, next: '//other.example.test' })
  assert.equal(created.status, 303)
  assert.equal(created.headers.get('location'), '/')
  const initial = readCookie(created)
  assert.equal((await fetch(root + '/session')).status, 401)
  const session = await fetch(root + '/session', { headers: { cookie: initial } })
  assert.equal(session.status, 200)
  assert.equal((await session.json()).email, email)

  const signedIn = await send('/signin', { ...fields, next: '/workspace' }, initial)
  assert.equal(signedIn.status, 303)
  assert.equal(signedIn.headers.get('location'), '/workspace')
  const rotated = readCookie(signedIn)
  assert.equal((await fetch(root + '/session', { headers: { cookie: initial } })).status, 401)
  assert.equal((await fetch(root + '/signout', { headers: { cookie: rotated } })).status, 405)
  assert.equal((await send('/signout', {}, rotated, 'https://other.example.test')).status, 403)
  assert.equal((await fetch(root + '/session', { headers: { cookie: rotated } })).status, 200)
  const signedOut = await send('/signout', {}, rotated)
  assert.equal(signedOut.status, 303)
  assert.match(signedOut.headers.get('set-cookie') ?? '', /Max-Age=0; HttpOnly; SameSite=Lax; Secure/)
  assert.equal((await fetch(root + '/session', { headers: { cookie: rotated } })).status, 401)
})
