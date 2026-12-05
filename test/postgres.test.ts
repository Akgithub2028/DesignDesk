import { spawn } from 'node:child_process'
import { createServer, request as proxyRequest } from 'node:http'
import { readFileSync } from 'node:fs'
import { access, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { readConfig } from '../src/config.js'
import { createPostgresAccounts } from '../src/postgres/accounts.js'
import { createPostgresApp } from '../src/postgres/app.js'
import { createPostgresPool, postgresConfig } from '../src/postgres/connection.js'
import { createPostgresNotifications } from '../src/postgres/notifications.js'
import { readPostgresWebConfig } from '../src/postgres/web-config.js'
import { migratePostgres } from '../src/postgres/migrations.js'

test('hosted connections retain verified TLS and cannot fall back to SQLite', () => {
  const url = 'postgresql://pilot:fixture-password@db.example.test/design?sslmode=require&channel_binding=require'
  assert.equal(postgresConfig(url).ssl, 'verify-full')
  assert.equal(postgresConfig(url).channel_binding, 'require')
  assert.throws(() => postgresConfig(url.replace('require&channel_binding=require', 'disable')), /verified TLS/)
  assert.throws(() => postgresConfig(url + '&sslmode=disable'), /verified TLS/)
  const hosted = { RENDER: 'true', APP_ORIGIN: 'https://design.example.test', DATABASE_URL: url, PORT: '10000' }
  assert.equal(readPostgresWebConfig(hosted).host, '0.0.0.0')
  assert.equal(readPostgresWebConfig(hosted).port, 10000)
  assert.equal(readPostgresWebConfig(hosted).inviteSignupEnabled, false)
  assert.throws(() => readPostgresWebConfig({ ...hosted, APP_ORIGIN: 'http://design.example.test' }), /HTTPS/)
  assert.throws(() => readPostgresWebConfig({ ...hosted, DATABASE_URL: undefined }), /DATABASE_URL/)
  assert.throws(() => readPostgresWebConfig({ ...hosted, INVITE_SIGNUP_ENABLED: 'on' }), /INVITE_SIGNUP_ENABLED/)
  assert.throws(() => readConfig({ DATABASE_URL: url }), /Use npm start for PostgreSQL/)
  assert.throws(() => readConfig({ RENDER: 'true' }), /Use npm start for PostgreSQL/)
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
  assert.deepEqual(attempts.map(item => item.applied).sort(), [0, 10])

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

test('PostgreSQL HTTP protects browser sessions and private designs across app instances', async t => {
  const { url, pool } = fixture()
  t.after(() => pool.end())
  await migratePostgres(pool)
  const origin = new URL('https://app.example.test')
  let clock = Date.now()
  const operatorToken = Buffer.alloc(32, 3)
  const sent: { recipient: string, link: string, total: number }[] = []
  async function sendDigest(recipient: string, link: URL, total: number) {
    sent.push({ recipient, link: link.href, total })
  }
  async function listen(database: typeof pool, signup: boolean) {
    const server = createPostgresApp(database, origin, signup, undefined, {
      token: operatorToken, rendererStatus: async () => 'degraded', sendDigest, now: () => clock,
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    t.after(() => new Promise<void>(resolve => server.close(() => resolve())))
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  }
  let root = await listen(pool, false)
  assert.equal((await fetch(root + '/health/live')).status, 200)
  assert.deepEqual(await (await fetch(root + '/health/ready')).json(), { status: 'ok', storage: 'writable' })
  assert.equal((await fetch(root + '/health/operations')).status, 404)
  const operator = { authorization: 'Bearer ' + operatorToken.toString('hex') }
  const diagnostics = await fetch(root + '/health/operations', { headers: operator })
  assert.equal(diagnostics.status, 200)
  assert.deepEqual(await diagnostics.json(), {
    application: 'ok', storage: 'writable', renderer: { status: 'degraded' },
    mail: { configured: true, recentFailure: false }, models: { configured: false },
    tasks: { dispatch: 'disabled' }, requestFailure: false, analytics: 'disabled',
  })
  const unavailablePool = createPostgresPool(url)
  await unavailablePool.end()
  const unavailable = await listen(unavailablePool, false)
  assert.equal((await fetch(unavailable + '/health/live')).status, 200)
  assert.equal((await fetch(unavailable + '/health/ready')).status, 503)
  assert.equal((await fetch(unavailable + '/health/operations', { headers: operator })).status, 503)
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
  root = await listen(pool, true)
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
  assert.equal((await fetch(root + '/api/v1/session')).status, 401)
  const session = await fetch(root + '/api/v1/session', { headers: { cookie: initial } })
  assert.equal(session.status, 200)
  assert.equal((await session.json()).account.email, email)

  const signedIn = await send('/signin', { ...fields, next: '/workspace' }, initial)
  assert.equal(signedIn.status, 303)
  assert.equal(signedIn.headers.get('location'), '/workspace')
  const rotated = readCookie(signedIn)
  assert.equal((await fetch(root + '/api/v1/session', { headers: { cookie: initial } })).status, 401)
  assert.equal((await fetch(root + '/signout', { headers: { cookie: rotated } })).status, 405)
  assert.equal((await send('/signout', {}, rotated, 'https://other.example.test')).status, 403)
  assert.equal((await fetch(root + '/api/v1/session', { headers: { cookie: rotated } })).status, 200)
  const signedOut = await send('/signout', {}, rotated)
  assert.equal(signedOut.status, 303)
  assert.match(signedOut.headers.get('set-cookie') ?? '', /Max-Age=0; HttpOnly; SameSite=Lax; Secure/)
  assert.equal((await fetch(root + '/api/v1/session', { headers: { cookie: rotated } })).status, 401)

  const signedInAgain = await send('/signin', fields)
  const ownerCookie = readCookie(signedInAgain)
  const createdWorkspace = await send('/api/v1/workspace', { name: 'Studio' }, ownerCookie)
  assert.equal(createdWorkspace.status, 201)
  const { workspace } = await createdWorkspace.json()
  assert.equal(workspace.role, 'owner')
  const createdCanvas = await send('/api/v1/canvas', { title: 'Draft' }, ownerCookie)
  assert.equal(createdCanvas.status, 201)
  const { canvas } = await createdCanvas.json()
  assert.equal(canvas.workspace_id, null)
  assert.equal(canvas.pages.length, 1)
  const canvasPath = '/api/v1/canvas/' + canvas.id
  const renamed = await send(canvasPath, { title: 'Saved private design' }, ownerCookie)
  assert.equal(renamed.status, 200)

  const pagePath = canvasPath + '/pages'
  const framePath = canvasPath + '/frames'
  const page = canvas.pages[0].id
  const createdPage = await send(pagePath, { action: 'add', title: 'Alternate', revision: '0' }, ownerCookie)
  assert.equal(createdPage.status, 200)
  const nextPage = (await createdPage.json()).active
  const concurrent = await Promise.all([
    send(pagePath, { action: 'rename', page, revision: '1', title: 'Draft A' }, ownerCookie),
    send(pagePath, { action: 'rename', page, revision: '1', title: 'Draft B' }, ownerCookie),
  ])
  assert.deepEqual(concurrent.map(response => response.status).sort(), [200, 409])
  const frameRequest = { action: 'create', page, title: 'Frame', source: '<p>Original</p>', requestId: randomUUID() }
  const createdFrame = await send(framePath, frameRequest, ownerCookie)
  assert.equal(createdFrame.status, 201)
  const frame = (await createdFrame.json()).frame.id
  assert.equal((await send(framePath, { action: 'edit', frame, revision: '0', source: '<p>Edited</p>' }, ownerCookie)).status, 200)
  assert.equal((await send(framePath, { action: 'edit', frame, revision: '0', title: 'Stale' }, ownerCookie)).status, 409)
  assert.equal((await send(framePath, { action: 'transfer', frame, revision: '1', page: nextPage }, ownerCookie)).status, 200)
  assert.equal((await send(framePath, { action: 'restore', frame, revision: '2', version: '0' }, ownerCookie)).status, 200)
  const history = await fetch(root + framePath + '/' + frame + '/history', { headers: { cookie: ownerCookie } })
  assert.deepEqual((await history.json()).history.map((entry: { revision: number }) => entry.revision), [3, 2, 1, 0])

  const teamDesign = await send('/api/v1/canvas', { title: 'Team design', workspaceId: workspace.id }, ownerCookie)
  assert.equal(teamDesign.status, 201)
  const teamPath = '/api/v1/canvas/' + (await teamDesign.json()).canvas.id

  const reopenedPool = createPostgresPool(url)
  t.after(() => reopenedPool.end())
  const backend = await listen(reopenedPool, true)
  const proxy = createServer((incoming, outgoing) => {
    const upstream = proxyRequest(new URL(incoming.url ?? '/', backend), { method: incoming.method, headers: incoming.headers }, response => {
      outgoing.writeHead(response.statusCode ?? 502, response.headers)
      response.pipe(outgoing)
    })
    upstream.on('error', () => outgoing.destroy())
    outgoing.on('close', () => upstream.destroy())
    incoming.pipe(upstream)
  })
  proxy.listen(0, '127.0.0.1')
  await once(proxy, 'listening')
  t.after(() => new Promise<void>(resolve => proxy.close(() => resolve())))
  root = 'http://127.0.0.1:' + (proxy.address() as AddressInfo).port
  const replay = await send(framePath, frameRequest, ownerCookie)
  assert.equal(replay.status, 201)
  assert.equal((await replay.json()).frame.id, frame)
  assert.equal((await send(framePath, { ...frameRequest, title: 'Different save' }, ownerCookie)).status, 409)
  const reopened = await fetch(root + canvasPath, { headers: { cookie: ownerCookie } })
  assert.equal(reopened.status, 200)
  const saved = (await reopened.json()).canvas
  assert.equal(saved.title, 'Saved private design')
  assert.equal(saved.pages[0].id, canvas.pages[0].id)
  const stored = await fetch(root + framePath + '/' + frame, { headers: { cookie: ownerCookie } })
  const reopenedFrame = (await stored.json()).frame
  assert.equal(reopenedFrame.source, '<p>Original</p>')
  assert.equal(reopenedFrame.page_id, nextPage)
  assert.equal(reopenedFrame.revision, 3)

  const otherEmail = 'http-outsider@example.test'
  const rosterPath = '/api/v1/workspace/' + workspace.id + '/members'
  assert.equal((await send(rosterPath, { action: 'invite', email: otherEmail.toUpperCase(), role: 'member' }, ownerCookie)).status, 200)
  const otherInvitation = await createPostgresAccounts(reopenedPool).issueInvitation(otherEmail)
  const outsider = readCookie(await send('/register', { ...fields, email: otherEmail, invitation: otherInvitation }))
  assert.equal((await fetch(root + canvasPath, { headers: { cookie: outsider } })).status, 404)
  assert.equal((await send(canvasPath, { title: 'Unauthorized' }, outsider)).status, 404)
  assert.equal((await fetch(root + framePath + '/' + frame + '/history', { headers: { cookie: outsider } })).status, 404)
  assert.equal((await send(pagePath, { action: 'rename', page, title: 'Unauthorized', revision: '2' }, outsider)).status, 404)
  assert.equal((await fetch(root + rosterPath, { headers: { cookie: outsider } })).status, 403)
  assert.equal((await send(rosterPath, { action: 'invite', email: otherEmail, role: 'admin' }, outsider)).status, 403)
  assert.equal((await fetch(root + teamPath, { headers: { cookie: outsider } })).status, 200)
  assert.equal((await send(teamPath, { title: 'Shared edit' }, outsider)).status, 200)
  assert.equal((await fetch(root + canvasPath, { headers: { cookie: outsider } })).status, 404)
  assert.equal((await send(rosterPath, { action: 'remove', email: otherEmail }, ownerCookie)).status, 200)
  assert.equal((await fetch(root + teamPath, { headers: { cookie: outsider } })).status, 404)
  assert.equal((await send(teamPath, { title: 'Revoked edit' }, outsider)).status, 404)
  const policy = await send('/api/v1/workspace/' + workspace.id + '/policy',
    { allowLinks: 'off', libraryPublishers: 'managers' }, ownerCookie)
  assert.equal((await policy.json()).workspace.allow_links, 0)

  const png = readFileSync(new URL('../../test/fixtures/transparent.png', import.meta.url))
  const mediaPath = canvasPath + '/media'
  const ticketResponse = await fetch(root + mediaPath + '/tickets', {
    method: 'POST', headers: { origin: origin.origin, cookie: ownerCookie, 'content-type': 'application/json' },
    body: JSON.stringify({ kind: 'image', size: png.length }),
  })
  assert.equal(ticketResponse.status, 201)
  const { ticket } = await ticketResponse.json()
  function upload(bytes: Buffer, path = mediaPath) {
    const form = new FormData()
    form.set('kind', 'image')
    form.set('name', 'Fixture')
    form.set('ticket', ticket)
    form.set('file', new Blob([new Uint8Array(bytes)], { type: 'image/png' }), 'asset.png')
    return fetch(root + path, { method: 'POST', headers: { origin: origin.origin, cookie: ownerCookie }, body: form })
  }
  assert.equal((await upload(png, teamPath + '/media')).status, 409)
  assert.equal((await upload(Buffer.alloc(png.length))).status, 422)
  const uploads = await Promise.all([upload(png), upload(png)])
  assert.deepEqual(uploads.map(response => response.status).sort(), [201, 409])
  const asset = (await uploads.find(response => response.status === 201)!.json()).id
  const download = await fetch(root + mediaPath + '/' + asset, { headers: { cookie: ownerCookie } })
  assert.equal(download.status, 200)
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), png)
  assert.equal((await fetch(root + mediaPath + '/' + asset, { headers: { cookie: outsider } })).status, 404)
  assert.equal((await send(mediaPath, { operation: 'apply', frame, image: asset, revision: '3' }, ownerCookie)).status, 200)
  assert.equal((await send(mediaPath, { operation: 'remove', id: asset }, ownerCookie)).status, 409)

  const guide = await send(pagePath, { action: 'add-guide', page: nextPage, axis: 'x', position: '50', revision: '2' }, ownerCookie)
  assert.equal(guide.status, 200)
  const snapped = await send(framePath, { action: 'edit', frame, x: '46', snap: 'on', revision: '4' }, ownerCookie)
  assert.equal(snapped.status, 200)
  assert.equal((await snapped.json()).frame.x, 50)
  const undo = await send(framePath, { action: 'undo', frame, revision: '5' }, ownerCookie)
  assert.equal(undo.status, 200)
  assert.equal((await undo.json()).frame.x, 24)
  const redo = await send(framePath, { action: 'redo', frame, revision: '6' }, ownerCookie)
  assert.equal(redo.status, 200)
  assert.equal((await redo.json()).frame.x, 50)
  assert.equal((await send(pagePath, { action: 'undo-guide', page: nextPage, revision: '3' }, ownerCookie)).status, 200)
  const restoredPage = await fetch(root + pagePath + '?page=' + nextPage, { headers: { cookie: ownerCookie } })
  assert.deepEqual((await restoredPage.json()).guides, [])
  const layer = await send(framePath, { action: 'layer', operation: 'add', kind: 'rect', frame, revision: '7' }, ownerCookie)
  assert.equal(layer.status, 200)
  assert.equal(JSON.parse((await layer.json()).frame.layer_document).length, 1)
  const layerOnPage = await send(pagePath, { action: 'layer', operation: 'add', kind: 'rect', page, revision: '4' }, ownerCookie)
  assert.equal(layerOnPage.status, 200)
  const graphic = JSON.parse((await layerOnPage.json()).layerDocument)[0].id
  const enclosed = await send(pagePath, { action: 'enclose-layers', page, layers: graphic, revision: '5' }, ownerCookie)
  assert.equal(enclosed.status, 200)
  const enclosedFrame = (await enclosed.json()).frame
  assert.equal((await send(pagePath, { action: 'undo-layer', page, revision: '6' }, ownerCookie)).status, 200)
  assert.equal((await fetch(root + framePath + '/' + enclosedFrame, { headers: { cookie: ownerCookie } })).status, 404)
  assert.equal((await send(pagePath, { action: 'redo-layer', page, revision: '7' }, ownerCookie)).status, 200)
  assert.equal((await fetch(root + framePath + '/' + enclosedFrame, { headers: { cookie: ownerCookie } })).status, 200)

  assert.equal((await send(pagePath, { action: 'delete', page: nextPage, confirm: 'delete', revision: '8' }, ownerCookie)).status, 409)
  const archived = await send(pagePath, { action: 'delete', page: nextPage, destination: page, confirm: 'delete', revision: '8' }, ownerCookie)
  assert.equal(archived.status, 200)
  assert.equal((await send(pagePath, { action: 'undo-page', page, revision: '9' }, ownerCookie)).status, 200)
  const historical = await fetch(root + framePath + '/' + frame + '?revision=1', { headers: { cookie: ownerCookie } })
  assert.equal((await historical.json()).frame.source, '<p>Edited</p>')
  const focus = await fetch(root + canvasPath + '?frame=' + frame, { headers: { cookie: ownerCookie } })
  assert.equal((await focus.json()).frame.page_id, nextPage)
  const missing = await fetch(root + canvasPath + '?frame=' + randomUUID(), { headers: { cookie: ownerCookie } })
  assert.equal((await missing.json()).unavailableTarget, true)

  const frameUrl = framePath + '/' + frame
  const readFrame = (suffix = '', cookie = ownerCookie) => fetch(root + frameUrl + suffix, { headers: { cookie } })
  function postJson(path: string, body: object, cookie = ownerCookie, source = origin.origin) {
    return fetch(root + path, { method: 'POST', headers: { cookie, origin: source, 'content-type': 'application/json' },
      body: JSON.stringify(body) })
  }
  const approvalPath = canvasPath + '/approvals'
  const reviewed = (await (await readFrame()).json()).frame
  const selected = { frame, revision: reviewed.revision }
  const approve = { action: 'approve', frames: [selected] }
  assert.equal((await postJson(approvalPath, approve, outsider)).status, 404)
  assert.equal((await postJson(approvalPath, approve, ownerCookie, 'https://other.example.test')).status, 403)
  assert.equal((await postJson(approvalPath, { ...approve, frames: [selected, { frame: enclosedFrame, revision: -1 }] })).status, 409)
  assert.equal((await (await readFrame()).json()).frame.approval, 'draft')
  assert.equal((await postJson(approvalPath, approve)).status, 200)
  const handoff = '/handoff?revision=' + reviewed.revision
  const approvedSource = await readFrame(handoff)
  assert.equal(approvedSource.status, 200)
  assert.equal((await approvedSource.json()).frame.source, reviewed.source)
  assert.equal((await readFrame(handoff, outsider)).status, 404)
  const approvedFrames = await fetch(root + framePath + '?page=' + nextPage + '&approved=1', { headers: { cookie: ownerCookie } })
  assert.deepEqual((await approvedFrames.json()).frames.map((item: { id: string }) => item.id), [frame])
  const placed = await send(framePath, { action: 'edit', frame, revision: String(reviewed.revision + 1), x: '51' }, ownerCookie)
  assert.equal((await placed.json()).frame.approval, 'approved')
  assert.equal((await readFrame(handoff)).status, 200)

  const streamRevision = reviewed.revision + 2
  const beginStream = await postJson(framePath, { action: 'stream-begin', frame, revision: streamRevision })
  assert.equal(beginStream.status, 200)
  const { stream } = await beginStream.json()
  const streamFields = { frame, revision: streamRevision, stream: stream.id }
  assert.equal((await postJson(approvalPath, { ...approve, frames: [{ frame, revision: streamRevision }] })).status, 409)
  assert.equal((await readFrame(handoff)).status, 409)
  assert.equal((await postJson(framePath, { action: 'edit', frame, revision: streamRevision, width: 500 })).status, 409)
  assert.equal((await send(canvasPath + '/access', { action: 'grant', email: otherEmail, role: 'edit' }, ownerCookie)).status, 200)
  assert.equal((await postJson(framePath, { ...streamFields, action: 'stream-end' }, outsider)).status, 409)
  const granted = await reopenedPool<{ id: string }[]>`SELECT id FROM designdesk.accounts WHERE email = ${otherEmail}`
  assert.equal((await send(canvasPath + '/access', { action: 'revoke', member: granted[0]!.id }, ownerCookie)).status, 200)
  const chunk = { ...streamFields, action: 'stream-chunk', offset: 0, chunk: '<p>Stream</p>' }
  assert.equal((await postJson(framePath, { ...chunk, offset: 1 })).status, 409)
  assert.equal((await postJson(framePath, chunk)).status, 200)
  assert.equal((await (await readFrame()).json()).frame.source, reviewed.source)
  const complete = { ...streamFields, action: 'stream-end', requestId: randomUUID() }
  const completed = await postJson(framePath, complete)
  assert.equal(completed.status, 200)
  const committed = await completed.json()
  assert.equal(committed.frame.approval, 'needs-review')
  assert.deepEqual(await (await postJson(framePath, complete)).json(), committed)
  assert.equal((await readFrame(handoff)).status, 409)
  assert.equal((await (await readFrame('?revision=' + committed.frame.revision + '&step=1')).json()).frame.source, chunk.chunk)
  assert.equal((await postJson(approvalPath, { action: 'revoke-approval', frames: [{ frame, revision: committed.frame.revision }] })).status, 200)
  assert.equal((await (await readFrame()).json()).frame.approval, 'draft')

  const commentLink = await send(canvasPath + '/share', { action: 'generate', role: 'comment' }, ownerCookie)
  assert.equal(commentLink.status, 201)
  const sharedPath = '/api/v1' + new URL((await commentLink.json()).link).pathname
  const guest = await fetch(root + sharedPath)
  assert.equal((await guest.json()).canvas.role, 'view')
  const browserShare = sharedPath.slice('/api/v1'.length)
  const sharedPage = await fetch(root + browserShare)
  assert.equal(sharedPage.status, 200)
  assert.equal(sharedPage.headers.get('referrer-policy'), 'no-referrer')
  assert.match(await sharedPage.text(), /Shared canvas/)
  const sharePreview = browserShare + '/frames/' + frame + '/preview'
  const publicFrame = await fetch(root + sharePreview)
  assert.equal(publicFrame.status, 200)
  assert.match(publicFrame.headers.get('content-security-policy') ?? '', /^sandbox;/)
  assert.equal((await fetch(root + browserShare + '/frames/' + randomUUID() + '/preview')).status, 404)
  assert.equal((await send(sharedPath, { title: 'Guest' })).status, 401)
  assert.equal((await fetch(root + sharedPath + '/comments')).status, 401)
  assert.equal((await send(sharedPath, { title: 'Commenter' }, outsider)).status, 403)
  const thread = await send(sharedPath + '/comments', { action: 'add', body: 'Pinned fixture', frame }, outsider)
  assert.equal(thread.status, 201)
  const threadId = (await thread.json()).id
  const reply = await send(canvasPath + '/comments', { action: 'reply', body: 'Owner reply', thread: String(threadId) }, ownerCookie)
  assert.equal(reply.status, 201)
  const discussion = await fetch(root + sharedPath + '/comments', { headers: { cookie: outsider } })
  const entries = (await discussion.json()).comments
  assert.equal(entries[0].id, threadId)
  assert.equal(entries[0].pin.page, nextPage)
  assert.equal(entries[0].replies[0].body, 'Owner reply')

  async function readStream(path: string, cookie = '') {
    const response = await fetch(root + path, { headers: { cookie }, signal: AbortSignal.timeout(8000) })
    assert.equal(response.status, 200)
    assert.match(response.headers.get('content-type') ?? '', /text\/event-stream/)
    const reader = response.body!.getReader()
    const decoder = new TextDecoder()
    let buffered = ''
    return {
      async event(name: string) {
        while (true) {
          const end = buffered.indexOf('\n\n')
          if (end >= 0) {
            const entry = buffered.slice(0, end)
            buffered = buffered.slice(end + 2)
            if (entry.startsWith('event: ' + name + '\n')) return JSON.parse(entry.split('\ndata: ')[1]!)
          } else {
            const { done, value } = await reader.read()
            assert.ok(!done, 'The event stream closed before ' + name + '.')
            buffered += decoder.decode(value, { stream: true })
          }
        }
      },
      close: () => reader.cancel(),
    }
  }

  const guestStream = await readStream(sharedPath + '/events')
  const guestSnapshot = await guestStream.event('canvas')
  assert.equal(guestSnapshot.role, 'view')
  assert.equal(guestSnapshot.revision, undefined)
  const memberStream = await readStream(sharedPath + '/events', outsider)
  assert.equal((await memberStream.event('canvas')).role, 'comment')
  const directStream = await readStream(canvasPath + '/events?page=' + nextPage, ownerCookie)
  const initialLive = await directStream.event('canvas')
  const broadcast = { page: nextPage, x: 10, y: 15, scrollLeft: 0, scrollTop: 0, zoom: 1 }
  async function presence(cookie: string) {
    return fetch(root + canvasPath + '/presence', {
      method: 'POST', headers: { cookie, origin: origin.origin, 'content-type': 'application/json' }, body: JSON.stringify(broadcast),
    })
  }
  assert.equal((await presence(outsider)).status, 404)
  assert.equal((await fetch(root + canvasPath + '/events', { headers: { cookie: ownerCookie, 'sec-fetch-site': 'cross-site' } })).status, 403)
  const grant = await send(canvasPath + '/access', { action: 'grant', email: otherEmail, role: 'view' }, ownerCookie)
  const member = (await grant.json()).members[0].id
  assert.equal((await presence(outsider)).status, 403)
  assert.equal((await send(canvasPath + '/access', { action: 'grant', email: otherEmail, role: 'edit' }, ownerCookie)).status, 200)
  assert.equal((await presence(outsider)).status, 200)
  const updated = await directStream.event('canvas')
  assert.equal(updated.presence[0].id, member)
  await directStream.close()
  const frameState = await fetch(root + framePath + '/' + frame, { headers: { cookie: ownerCookie } })
  const revision = String((await frameState.json()).frame.revision)
  assert.equal((await send(framePath, { action: 'edit', frame, revision, title: 'After disconnect' }, outsider)).status, 200)
  const reconnected = await readStream(canvasPath + '/events?page=' + nextPage, ownerCookie)
  const current = await reconnected.event('canvas')
  assert.notEqual(current.revision, initialLive.revision)
  const response = await fetch(root + canvasPath + '/state?page=' + nextPage, { headers: { cookie: ownerCookie } })
  assert.equal((await response.json()).revision, current.revision)
  await reconnected.close()
  assert.equal((await send(canvasPath + '/share', { action: 'revoke' }, ownerCookie)).status, 200)
  assert.equal((await guestStream.event('revoked')).reason, undefined)
  assert.equal((await memberStream.event('continue')).location, '/canvas/' + canvas.id)
  await guestStream.close()
  await memberStream.close()
  assert.equal((await fetch(root + sharedPath)).status, 404)
  assert.equal((await fetch(root + sharePreview)).status, 404)
  assert.equal((await fetch(root + canvasPath, { headers: { cookie: outsider } })).status, 200)
  assert.equal((await send(canvasPath + '/access', { action: 'revoke', member }, ownerCookie)).status, 200)
  assert.equal((await fetch(root + canvasPath, { headers: { cookie: outsider } })).status, 404)

  assert.equal((await fetch(root + canvasPath + '/activity', { headers: { cookie: outsider } })).status, 404)
  const activity = await fetch(root + canvasPath + '/activity', { headers: { cookie: ownerCookie } })
  assert.equal(activity.status, 200)
  const events = (await activity.json()).activity as { kind: string, action: string, timestamp: number }[]
  assert.ok(events.some(event => event.kind === 'comment' && event.action === 'reply' && Number.isFinite(event.timestamp)))
  assert.ok(events.some(event => event.kind === 'frame' && event.action === 'approve'))
  assert.doesNotMatch(JSON.stringify(events), /Pinned fixture|Owner reply|<p>/)

  const preferences = '/api/v1/account/comment-digest'
  const commentsPath = canvasPath + '/comments'
  const enabled = { enabled: true }
  assert.deepEqual(await (await fetch(root + preferences, { headers: { cookie: outsider } })).json(),
    { enabled: false, configured: true })
  assert.equal((await postJson(preferences, enabled, outsider)).status, 200)
  await pool`UPDATE designdesk.accounts SET email_verified_at = ${clock} WHERE email = ${otherEmail}`
  async function grantDigestReader() {
    assert.equal((await send(canvasPath + '/access', { action: 'grant', email: otherEmail, role: 'comment' }, ownerCookie)).status, 200)
  }
  async function addComment() {
    assert.equal((await postJson(commentsPath, { action: 'reply', thread: threadId, body: 'Digest fixture reply' })).status, 201)
  }
  const flush = (database: typeof pool) => createPostgresNotifications(database, origin, sendDigest, () => clock).flush()
  await grantDigestReader()
  await addComment()
  await addComment()
  await flush(pool)
  assert.deepEqual(sent, [])
  clock += 300_001
  await Promise.all([flush(pool), flush(reopenedPool)])
  assert.deepEqual(sent, [{ recipient: otherEmail, link: origin.origin + '/canvas/' + canvas.id + '#comments', total: 2 }])
  await addComment()
  assert.equal((await fetch(root + commentsPath, { headers: { cookie: outsider } })).status, 200)
  clock += 300_001
  await flush(pool)
  await addComment()
  assert.equal((await postJson(preferences, { enabled: false }, outsider)).status, 200)
  clock += 300_001
  await flush(pool)
  assert.equal((await postJson(preferences, enabled, outsider)).status, 200)
  await addComment()
  assert.equal((await send(canvasPath + '/access', { action: 'revoke', member }, ownerCookie)).status, 200)
  clock += 300_001
  await flush(reopenedPool)
  assert.equal(sent.length, 1)

  const galleryPath = '/api/v1/gallery'
  const publicationPath = canvasPath + '/publication'
  const galleryItem = galleryPath + '/' + canvas.id
  const galleryList = () => fetch(root + galleryPath, { headers: { cookie: outsider } }).then(response => response.json())
  const preview = () => fetch(root + galleryItem + '/preview', { headers: { cookie: outsider } })
  assert.equal((await fetch(root + galleryPath)).status, 401)
  assert.equal((await send(publicationPath, { action: 'publish', includeContent: 'on' }, outsider)).status, 404)
  assert.equal((await send(publicationPath, { action: 'publish' }, ownerCookie)).status, 200)
  assert.equal((await galleryList()).publications[0].content, 0)
  assert.equal((await preview()).status, 404)
  assert.equal((await send(galleryItem + '/copy', {}, outsider)).status, 404)
  assert.equal((await send(publicationPath, { action: 'publish', includeContent: 'on' }, ownerCookie)).status, 200)
  const galleryPreview = await preview()
  assert.equal(galleryPreview.status, 200)
  assert.match(galleryPreview.headers.get('content-security-policy') ?? '', /^sandbox;/)
  assert.match(await galleryPreview.text(), /<title>Frame preview<\/title>/)
  const galleryCopy = await send(galleryItem + '/copy', {}, outsider)
  assert.equal(galleryCopy.status, 201)
  const galleryCanvas = (await galleryCopy.json()).canvas
  const galleryCopyPath = '/api/v1/canvas/' + galleryCanvas.id
  const galleryFrames = await fetch(root + galleryCopyPath + '/frames?page=' + galleryCanvas.pages[1].id, { headers: { cookie: outsider } })
  const copiedSummaries = (await galleryFrames.json()).frames as { id: string, approval: string }[]
  assert.ok(copiedSummaries.length)
  assert.ok(copiedSummaries.every(item => item.approval === 'draft'))
  const gallerySources = await Promise.all(copiedSummaries.map(async item => {
    const response = await fetch(root + galleryCopyPath + '/frames/' + item.id, { headers: { cookie: outsider } })
    return (await response.json()).frame.source
  }))
  assert.ok(gallerySources.includes(chunk.chunk))
  assert.equal((await send(publicationPath, { action: 'unpublish' }, ownerCookie)).status, 200)
  assert.deepEqual((await galleryList()).publications, [])
  assert.equal((await preview()).status, 404)
  assert.equal((await send(galleryItem + '/copy', {}, outsider)).status, 404)
  assert.equal((await fetch(root + galleryCopyPath, { headers: { cookie: outsider } })).status, 200)

  const policyPath = '/api/v1/workspace/' + workspace.id + '/policy'
  assert.equal((await send(teamPath + '/publication', { action: 'publish' }, ownerCookie)).status, 403)
  assert.equal((await send(policyPath, { allowLinks: 'on', libraryPublishers: 'managers' }, ownerCookie)).status, 200)
  assert.equal((await send(teamPath + '/publication', { action: 'publish' }, ownerCookie)).status, 200)
  assert.equal((await galleryList()).publications.length, 1)
  assert.equal((await send(policyPath, { allowLinks: 'off', libraryPublishers: 'managers' }, ownerCookie)).status, 200)
  assert.equal((await send(policyPath, { allowLinks: 'on', libraryPublishers: 'managers' }, ownerCookie)).status, 200)
  assert.deepEqual((await galleryList()).publications, [])
  assert.equal((await fetch(root + '/api/v1/admin', { headers: { cookie: ownerCookie } })).status, 404)
  assert.equal((await send(canvasPath + '/automations', { action: 'run' }, ownerCookie)).status, 404)

  const copied = await send(canvasPath + '/duplicate', {}, ownerCookie)
  assert.equal(copied.status, 201)
  const copy = (await copied.json()).canvas
  assert.notEqual(copy.id, canvas.id)
  const copyPath = '/api/v1/canvas/' + copy.id
  const copiedAssets = await fetch(root + copyPath + '/media', { headers: { cookie: ownerCookie } })
  const copiedAsset = (await copiedAssets.json()).media[0].id
  assert.notEqual(copiedAsset, asset)
  const copiedFrames = await fetch(root + copyPath + '/frames?page=' + copy.pages[1].id, { headers: { cookie: ownerCookie } })
  const copiedFrame = (await copiedFrames.json()).frames[0].id
  const loadedCopy = await fetch(root + copyPath + '/frames/' + copiedFrame, { headers: { cookie: ownerCookie } })
  assert.equal(JSON.parse((await loadedCopy.json()).frame.media_document).image, copiedAsset)
  assert.equal((await send(canvasPath + '/delete', { confirm: 'delete' }, ownerCookie)).status, 200)
  assert.equal((await fetch(root + canvasPath, { headers: { cookie: ownerCookie } })).status, 404)
  assert.equal((await fetch(root + copyPath + '/media/' + copiedAsset, { headers: { cookie: ownerCookie } })).status, 200)

  assert.equal((await send('/api/v1/workspace/' + workspace.id + '/delete', { confirm: 'delete' }, ownerCookie)).status, 200)
  const detached = await fetch(root + teamPath, { headers: { cookie: ownerCookie } })
  assert.equal((await detached.json()).canvas.workspace_id, null)

})

test('normal startup uses PostgreSQL across process restarts and refuses inconsistent migrations', { timeout: 30_000 }, async t => {
  const { url, pool } = fixture()
  t.after(() => pool.end())
  const directory = await mkdtemp(join(tmpdir(), 'designdesk-startup-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const sqlite = join(directory, 'unused.sqlite')
  const entry = new URL('../src/index.js', import.meta.url)
  const origin = 'https://pilot.example.test'
  const operatorToken = '3'.repeat(64)
  const reserve = createServer().listen(0, '127.0.0.1')
  await once(reserve, 'listening')
  const { port } = reserve.address() as AddressInfo
  await new Promise<void>((resolve, reject) => reserve.close(error => error ? reject(error) : resolve()))
  const root = 'http://127.0.0.1:' + port

  function start(overrides: NodeJS.ProcessEnv = {}) {
    const child = spawn(process.execPath, [entry.pathname], {
      env: { ...process.env, NODE_ENV: 'production', RENDER: 'true', HOST: '127.0.0.1', PORT: String(port),
        APP_ORIGIN: origin, DATABASE_URL: url, DATABASE_PATH: sqlite, INVITE_SIGNUP_ENABLED: 'false',
        OPERATIONS_TOKEN: operatorToken, ...overrides },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let output = ''
    let errors = ''
    const signal = AbortSignal.timeout(10_000)
    const exited = once(child, 'close', { signal })
    const listening = () => new Promise<void>((resolve, reject) => {
      function onData() {
        if (output.includes('"event":"listening"')) resolve()
      }
      onData()
      child.stdout.on('data', onData)
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      void exited.then(() => reject(new Error('Process exited before listening: ' + errors)), reject)
    })
    child.stdout.setEncoding('utf8').on('data', chunk => { output += chunk })
    child.stderr.setEncoding('utf8').on('data', chunk => { errors += chunk })
    t.after(async () => {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
      await exited.catch(() => undefined)
    })
    async function stop() {
      child.kill('SIGTERM')
      assert.deepEqual(await exited, [0, null])
    }
    return { listening, stop, exited, errors: () => errors, output: () => output }
  }

  function post(path: string, fields: Record<string, string>, cookie = '') {
    return fetch(root + path, {
      method: 'POST', headers: { origin, cookie }, body: new URLSearchParams(fields),
      redirect: 'manual', signal: AbortSignal.timeout(4000),
    })
  }

  const badConfig = start({ DATABASE_URL: 'postgresql://pilot:private-fixture-value@invalid.test/db?sslmode=disable' })
  assert.deepEqual(await badConfig.exited, [1, null])
  assert.match(badConfig.errors(), /"stage":"configuration"/)
  assert.doesNotMatch(badConfig.errors(), /private-fixture-value|invalid\.test/)

  const closed = start()
  await closed.listening()
  const home = await fetch(root + '/')
  assert.equal(home.status, 200)
  assert.match(home.headers.get('content-type') ?? '', /^text\/html/)
  assert.equal(home.headers.get('set-cookie'), null)
  const homepage = await home.text()
  assert.match(homepage, /Workspace preview/)
  assert.match(homepage, /id="features"/)
  assert.match(homepage, /href="\/signin\?next=\/app"/)
  assert.doesNotMatch(homepage, /href="\/register/)
  assert.equal((await fetch(root + '/app', { redirect: 'manual' })).headers.get('location'), '/signin?next=%2Fapp')
  assert.equal((await fetch(root + '/assets/desk.js')).status, 200)
  const style = await fetch(root + '/assets/home.css')
  assert.equal(style.status, 200)
  assert.match(style.headers.get('content-type') ?? '', /^text\/css/)
  assert.match(await style.text(), /\.landing-hero/)
  assert.match(homepage, /href="\/preview"/)
  const publicPreview = await fetch(root + '/preview')
  assert.equal(publicPreview.status, 200)
  assert.match(await publicPreview.text(), /View only/)
  const font = await fetch(root + '/assets/fonts/inter-latin.woff2')
  assert.equal(font.headers.get('content-type'), 'font/woff2')
  assert.equal(Buffer.from(await font.arrayBuffer()).subarray(0, 4).toString(), 'wOF2')
  assert.match(homepage, /src="\/assets\/fieldwork\.webp"/)
  const image = await fetch(root + '/assets/fieldwork.webp')
  assert.equal(image.headers.get('content-type'), 'image/webp')
  assert.equal(Buffer.from(await image.arrayBuffer()).subarray(8, 12).toString(), 'WEBP')
  assert.equal((await fetch(root + '/api/v1/canvas')).status, 401)
  assert.equal((await fetch(root + '/register')).status, 403)
  assert.equal((await fetch(root + '/health/ready')).status, 200)
  assert.equal((await fetch(root + '/health/operations', { headers: { authorization: 'Bearer ' + operatorToken } })).status, 200)
  await closed.stop()

  const email = 'startup-pilot@example.test'
  const invitation = await createPostgresAccounts(pool).issueInvitation(email)
  const first = start({ INVITE_SIGNUP_ENABLED: 'true' })
  await first.listening()
  assert.match((await fetch(root + '/assets/app.css')).headers.get('content-type') ?? '', /^text\/css/)
  const registered = await post('/register', { email, name: 'Startup pilot', password: 'fixture startup password', invitation })
  assert.equal(registered.status, 303)
  const setCookie = registered.headers.get('set-cookie')!
  assert.match(setCookie, /^__Host-designdesk=.*; HttpOnly; SameSite=Lax; Secure$/)
  const cookie = setCookie.split(';')[0]!
  const created = await post('/api/v1/canvas', { title: 'Survives startup' }, cookie)
  assert.equal(created.status, 201)
  const { canvas } = await created.json()
  const path = '/api/v1/canvas/' + canvas.id
  assert.equal((await fetch(root + '/', { headers: { cookie }, redirect: 'manual' })).headers.get('location'), '/app')
  assert.match(await (await fetch(root + '/app', { headers: { cookie } })).text(), /id="desk-app"/)
  const screen = await post(path + '/frames', { action: 'create', page: canvas.pages[0].id, title: 'Home', source: '<p>Preview content</p><script>throw 1</script>' }, cookie)
  assert.equal(screen.status, 201)
  const { frame } = await screen.json()
  const previewPath = '/canvas/' + canvas.id + '/frames/' + frame.id + '/preview'
  assert.equal((await fetch(root + previewPath, { redirect: 'manual' })).status, 303)
  const preview = await fetch(root + previewPath, { headers: { cookie } })
  assert.equal(preview.status, 200)
  assert.match(preview.headers.get('content-security-policy') ?? '', /^sandbox;/)
  const previewBody = await preview.text()
  assert.match(previewBody, /Preview content/)
  assert.doesNotMatch(previewBody, /throw 1/)
  const stream = await fetch(root + path + '/events', { headers: { cookie }, signal: AbortSignal.timeout(5000) })
  assert.equal(stream.status, 200)
  const reader = stream.body!.getReader()
  assert.match(new TextDecoder().decode((await reader.read()).value), /event: canvas/)
  await first.stop()
  assert.equal((await reader.read()).done, true)

  const restarted = start()
  await restarted.listening()
  assert.match(restarted.output(), /"applied":0/)
  const reopened = await fetch(root + path, { headers: { cookie }, signal: AbortSignal.timeout(4000) })
  assert.equal(reopened.status, 200)
  assert.equal((await reopened.json()).canvas.title, 'Survives startup')
  await restarted.stop()
  await assert.rejects(access(sqlite), { code: 'ENOENT' })

  const [original] = await pool<{ checksum: string }[]>`SELECT checksum FROM designdesk.schema_migrations WHERE version = 1`
  await pool`UPDATE designdesk.schema_migrations SET checksum = 'inconsistent' WHERE version = 1`
  try {
    const failed = start()
    assert.deepEqual(await failed.exited, [1, null])
    assert.match(failed.errors(), /"stage":"migrations"/)
    assert.doesNotMatch(failed.output(), /"event":"listening"/)
  } finally {
    await pool`UPDATE designdesk.schema_migrations SET checksum = ${original!.checksum} WHERE version = 1`
  }
})
