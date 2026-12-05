import assert from 'node:assert/strict'
import { createHash, createHmac, generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { readConfig } from '../src/config.js'
import { openDatabase } from '../src/database.js'
import { createApp } from '../src/server.js'

test('only an explicitly linked verified OIDC identity can sign into an existing account', async t => {
  const issuer = 'https://identity.example.test'
  const config = readConfig({ OIDC_ISSUER: issuer, OIDC_CLIENT_ID: 'designdesk', OIDC_CLIENT_SECRET: 'fixture-secret',
    ADMIN_EMAILS: 'person@example.test' })
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'fixture', alg: 'RS256', use: 'sig' }
  const email = 'person@example.test'
  const password = 'fixture password phrase'
  let nonce: string | null = null
  let verified = false
  let corruptSignature = false
  let challenge: string | null = null
  let clock = Date.now()
  let exchanges = 0
  const database = openDatabase(':memory:')
  const server = createApp(database, config, {
    now: () => clock,
    fetchIdentityProvider: async (input, init) => {
      const path = new URL(String(input)).pathname
      if (path === '/.well-known/openid-configuration') {
        return Response.json({
          issuer, authorization_endpoint: issuer + '/authorize', token_endpoint: issuer + '/token',
          jwks_uri: issuer + '/keys', id_token_signing_alg_values_supported: ['RS256'],
          response_types_supported: ['code'], subject_types_supported: ['public'],
        })
      }
      if (path === '/keys') return Response.json({ keys: [jwk] })
      assert.equal(path, '/token')
      assert.equal(init?.method, 'POST')
      const tokenBody = new URLSearchParams(String(init.body))
      assert.equal(tokenBody.get('code'), 'fixture-code')
      const verifier = tokenBody.get('code_verifier')
      assert.ok(verifier)
      assert.equal(createHash('sha256').update(verifier).digest('base64url'), challenge)
      exchanges++
      const seconds = Math.floor(Date.now() / 1000)
      const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')
      const claims = part({ iss: issuer, aud: 'designdesk', sub: 'fixture-user', nonce,
        exp: seconds + 60, iat: seconds, email, email_verified: verified })
      const inputToken = part({ alg: 'RS256', kid: 'fixture' }) + '.' + claims
      const signature = sign('sha256', Buffer.from(inputToken), privateKey).toString('base64url')
      return Response.json({ access_token: 'fixture', token_type: 'Bearer', id_token: inputToken + '.' + (corruptSignature ? 'invalid' : signature) })
    },
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()))
    database.close()
  })
  const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  config.origin = new URL(origin)
  const cookie = (response: Response, name: string) =>
    response.headers.getSetCookie().find(value => value.startsWith(name + '='))?.split(';')[0] ?? ''
  const post = (path: string, fields: object, value = '') => fetch(origin + path, {
    method: 'POST', redirect: 'manual',
    headers: { origin, cookie: value, 'content-type': 'application/json' }, body: JSON.stringify(fields),
  })
  const registration = await post('/register', { name: 'OIDC fixture', email, password })
  assert.equal(registration.status, 303)
  const session = cookie(registration, 'designdesk')
  assert.ok(session)
  async function start(fields: object, value = '') {
    const response = await post('/auth/oidc', fields, value)
    assert.equal(response.status, 303)
    const destination = new URL(response.headers.get('location')!)
    nonce = destination.searchParams.get('nonce')
    challenge = destination.searchParams.get('code_challenge')
    const state = destination.searchParams.get('state')
    assert.equal(destination.searchParams.get('code_challenge_method'), 'S256')
    assert.ok(nonce)
    assert.ok(state)
    const proof = cookie(response, 'designdesk-oidc')
    assert.ok(proof)
    return (browserProof = proof, activeSession = value) => fetch(
      origin + '/auth/oidc/callback?code=fixture-code&state=' + state,
      { redirect: 'manual', headers: { cookie: [browserProof, activeSession].filter(Boolean).join('; ') } },
    )
  }
  assert.equal((await post('/auth/oidc', { action: 'link', password: 'wrong' }, session)).status, 401)
  const unverified = await start({ action: 'link', password }, session)
  assert.equal((await unverified()).status, 422)
  assert.equal(database.prepare('SELECT count(*) AS total FROM oidc_identities').get()?.total, 0)

  verified = true
  corruptSignature = true
  const forged = await start({ action: 'link', password }, session)
  assert.equal((await forged()).status, 422)
  corruptSignature = false
  const unlinked = await start({})
  assert.equal((await unlinked()).status, 422)
  const expired = await start({ action: 'link', password }, session)
  clock += 5 * 60_000
  assert.equal((await expired()).status, 422)

  const connect = await start({ action: 'link', password }, session)
  const before = exchanges
  assert.equal((await connect('')).status, 422)
  assert.equal((await connect(undefined, '')).status, 422)
  assert.equal(exchanges, before)
  const linked = await connect()
  assert.equal(linked.status, 303)
  assert.equal(linked.headers.get('location'), '/account')
  assert.equal((await connect()).status, 422)

  const settingsPath = '/api/v1/admin/settings'
  const automatic = { action: 'save', automaticOidc: true, passwordSignup: true, defaultWorkspace: null }
  const tooSoon = await post(settingsPath, automatic, cookie(linked, 'designdesk'))
  assert.equal(tooSoon.status, 422)
  assert.equal((await tooSoon.json()).error.code, 'OIDC_ADMIN_SIGNIN_REQUIRED')

  const deepLink = '/canvas/' + 'a'.repeat(36)
  const signIn = await start({ next: deepLink })
  const signedIn = await signIn()
  assert.equal(signedIn.status, 303)
  assert.equal(signedIn.headers.get('location'), deepLink)
  const active = await fetch(origin + '/api/v1/session', { headers: { cookie: cookie(signedIn, 'designdesk') } })
  assert.equal(active.status, 200)
  assert.equal((await active.json()).account.email, email)
  assert.equal((await post(settingsPath, automatic, cookie(signedIn, 'designdesk'))).status, 200)
  const auto = await fetch(origin + '/signin', { redirect: 'manual' })
  assert.equal(auto.status, 303)
  assert.equal(new URL(auto.headers.get('location')!).origin, issuer)
  const manual = await fetch(origin + '/signin?manual=1', { redirect: 'manual' })
  assert.equal(manual.status, 200)
  assert.match(await manual.text(), /type="password"/)
  config.adminEmails.clear()
  assert.equal((await fetch(origin + '/signin', { redirect: 'manual' })).status, 200)
})

test('provider consent stays bound to the initiating account, browser session and provider', { timeout: 15_000 }, async t => {
  const config = readConfig({
    INTEGRATION_KEY: 'a'.repeat(64),
    INTEGRATION_GITHUB_CLIENT_ID: 'github-fixture', INTEGRATION_GITHUB_CLIENT_SECRET: 'github-test-secret',
    INTEGRATION_LINEAR_CLIENT_ID: 'linear-fixture', INTEGRATION_LINEAR_CLIENT_SECRET: 'linear-test-secret',
  })
  const database = openDatabase(':memory:')
  const token = 'opaque-provider-access-token'
  let challenge = ''
  let exchanges = 0
  let clock = Date.now()
  let onProfile: (() => Promise<void>) | undefined
  const server = createApp(database, config, { now: () => clock, fetchIntegrationProvider: async (input, options) => {
    const target = new URL(String(input))
    assert.equal(options?.redirect, 'error')
    if (target.pathname.endsWith('/token') || target.pathname.endsWith('/access_token')) {
      exchanges++
      assert.ok(options?.body instanceof URLSearchParams)
      assert.equal(createHash('sha256').update(options.body.get('code_verifier')!).digest('base64url'), challenge)
      assert.equal(options.body.get('redirect_uri'), config.origin.origin + '/auth/integrations/' +
        (target.hostname === 'github.com' ? 'github' : 'linear') + '/callback')
      assert.equal(options.body.get('code'), 'approved-code')
      return Response.json({ access_token: token, token_type: 'Bearer', expires_in: 600 })
    }
    assert.equal(new Headers(options?.headers).get('authorization'), 'Bearer ' + token)
    if (onProfile) await onProfile()
    if (target.href === 'https://api.github.com/user') return Response.json({ id: 123, login: 'fixture-user' })
    assert.equal(target.href, 'https://api.linear.app/graphql')
    assert.equal(options?.method, 'POST')
    return Response.json({ data: { viewer: { id: 'fixture-linear-user', name: 'Fixture member', organization: { name: 'Fixture team' } } } })
  } })
  t.after(async () => {
    server.closeAllConnections()
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    database.close()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  config.origin = new URL('http://127.0.0.1:' + (server.address() as AddressInfo).port)
  const origin = config.origin.origin
  const request = (path: string, cookie = '', body?: object) => fetch(origin + path, {
    method: body ? 'POST' : 'GET', redirect: 'manual', headers: { cookie, origin, 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
  async function register(email: string) {
    const response = await request('/register', '', { email, name: 'Integration user', password: 'Integration test passphrase' })
    assert.equal(response.status, 303)
    return response.headers.getSetCookie()[0]!.split(';')[0]!
  }
  const alice = await register('integration-alice@example.test')
  const bob = await register('integration-bob@example.test')
  const alternate = await request('/signin', '', { email: 'integration-alice@example.test', password: 'Integration test passphrase' })
  assert.equal(alternate.status, 303)
  const otherBrowser = alternate.headers.getSetCookie()[0]!.split(';')[0]!
  const route = '/api/v1/integrations'
  async function start(provider: 'github' | 'linear') {
    const started = await request(route, alice, { action: 'connect', provider })
    assert.equal(started.status, 200)
    const destination = new URL((await started.json()).destination)
    assert.equal(destination.protocol, 'https:')
    assert.equal(destination.searchParams.get('code_challenge_method'), 'S256')
    challenge = destination.searchParams.get('code_challenge')!
    return '?code=approved-code&state=' + destination.searchParams.get('state')
  }
  const github = '/auth/integrations/github/callback'
  const linear = '/auth/integrations/linear/callback'
  const state = await start('github')
  assert.equal((await request(github + state, bob)).status, 400)
  assert.equal((await request(github + state, otherBrowser)).status, 400)
  assert.equal((await request(linear + state, alice)).status, 400)
  assert.equal((await request(github + state)).status, 401)
  assert.equal(exchanges, 0)
  const accepted = await request(github + state, alice)
  assert.equal(accepted.status, 303)
  assert.equal(accepted.headers.get('referrer-policy'), 'no-referrer')
  assert.equal((await request(github + state, alice)).status, 400)
  assert.equal(exchanges, 1)
  const secret = database.prepare('SELECT credential FROM integration_connections').get()?.credential
  assert.ok(secret instanceof Uint8Array)
  assert.equal(Buffer.from(secret).includes(Buffer.from(token)), false)
  const aliceList = await (await request(route, alice)).json()
  assert.deepEqual(aliceList.connections[0].actions, ['profile'])
  assert.equal((await (await request(route + '/github/profile', alice)).json()).profile.name, 'fixture-user')
  assert.equal((await request(route + '/github/profile', bob)).status, 409)
  assert.equal((await request(route, alice, { action: 'disconnect', provider: 'github' })).status, 200)
  assert.deepEqual((await (await request(route, alice)).json()).connections[0].actions, [])
  assert.equal((await request(route + '/github/profile', alice)).status, 409)

  const pending = await start('linear')
  let entered!: () => void, resume!: () => void
  const reached = new Promise<void>(resolve => { entered = resolve })
  const release = new Promise<void>(resolve => { resume = resolve })
  onProfile = async () => { entered(); await release }
  const completion = request(linear + pending, alice)
  await reached
  const disconnected = await request(route, alice, { action: 'disconnect', provider: 'linear' })
  resume()
  assert.equal(disconnected.status, 200)
  assert.equal((await completion).status, 400)
  assert.equal(database.prepare('SELECT count(*) AS n FROM integration_connections').get()?.n, 0)
  onProfile = undefined

  const expired = await start('linear')
  clock += 300_001
  assert.equal((await request(linear + expired, alice)).status, 400)
  assert.equal((await request(linear + await start('linear'), alice)).status, 303)
  assert.equal((await (await request(route + '/linear/profile', alice)).json()).profile.workspace, 'Fixture team')
})

test('repository import pins authorized files and stops when the selected repository grant disappears', async t => {
  const config = readConfig({ INTEGRATION_KEY: 'b'.repeat(64) })
  const database = openDatabase(':memory:')
  const source = 'export const Screen = () => <section style={{color: "#123456"}}>private source content</section>'
  let commit = 'a'.repeat(40)
  const tree = 'b'.repeat(40), blob = 'c'.repeat(40)
  let granted = true
  let revisionReadable = true
  const server = createApp(database, config, { fetchRepository: async (input, init) => {
    const url = new URL(String(input))
    assert.equal(url.origin, 'https://api.github.com')
    assert.equal(init?.redirect, 'error')
    const repository = '/repos/fixture/screens'
    if (!granted || !url.pathname.startsWith(repository)) return Response.json({}, { status: 404 })
    switch (url.pathname.slice(repository.length)) {
      case '': return Response.json({ full_name: 'fixture/screens', id: 123, default_branch: 'main' })
      case '/git/ref/heads/main': return Response.json({ ref: 'refs/heads/main', object: { type: 'commit', sha: commit } })
      case '/contents/':
        assert.equal(url.searchParams.get('ref'), commit)
        return Response.json([
          { name: 'Screen.tsx', path: 'Screen.tsx', type: 'file' },
          { name: '.hidden.tsx', path: '.hidden.tsx', type: 'file' },
          { name: 'Outside.tsx', path: '../Outside.tsx', type: 'file' },
        ])
      case '/git/commits/' + 'a'.repeat(40): return revisionReadable
        ? Response.json({ sha: 'a'.repeat(40), tree: { sha: tree } }) : Response.json({}, { status: 404 })
      case '/git/trees/' + tree: return Response.json({ tree: [
        { path: 'Screen.tsx', mode: '100644', type: 'blob', size: Buffer.byteLength(source), sha: blob },
        { path: 'Symlink.tsx', mode: '120000', type: 'blob', size: 10, sha: blob },
      ] })
      case '/git/blobs/' + blob:
        return Response.json({ sha: blob, size: Buffer.byteLength(source), encoding: 'base64', content: Buffer.from(source).toString('base64') })
      default: throw new Error('Unexpected fixture request')
    }
  } })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  config.origin = new URL('http://127.0.0.1:' + (server.address() as AddressInfo).port)
  t.after(async () => {
    server.closeAllConnections()
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    database.close()
  })
  const request = (path: string, cookie: string, body?: object) => fetch(config.origin.origin + path, {
    method: body ? 'POST' : 'GET', redirect: 'manual', headers: { cookie, origin: config.origin.origin, 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
  const registration = await request('/register', '', { email: 'repository-fixture@example.test', name: 'Repo editor', password: 'Repository fixture passphrase' })
  const cookie = registration.headers.getSetCookie()[0]!.split(';')[0]!
  const { canvas } = await (await request('/api/v1/canvas', cookie, { title: 'Repository lifecycle' })).json()
  const { canvas: other } = await (await request('/api/v1/canvas', cookie, { title: 'Other' })).json()
  const path = '/api/v1/canvas/' + canvas.id, route = path + '/repository-import'
  const token = 'github_pat_' + 'fixture'.repeat(5)
  const settings = { action: 'connect', token, repository: 'fixture/screens' }
  assert.equal((await request(route, cookie, { ...settings, repository: 'fixture/private' })).status, 404)
  const response = await request(route, cookie, settings)
  assert.equal(response.status, 200)
  const { id } = await response.json()
  assert.doesNotMatch(await (await request(route, cookie)).text(), new RegExp(token))
  assert.equal((await request('/api/v1/canvas/' + other.id + '/repository-import', cookie, { action: 'browse', id })).status, 404)
  const browse = await request(route, cookie, { id, action: 'browse' })
  assert.equal(browse.status, 200)
  assert.deepEqual((await browse.json()).entries.map((entry: { name: string }) => entry.name), ['Screen.tsx'])
  const selection = { id, path: 'Screen.tsx', commit, page: canvas.pages[0].id, requestId: '12345678-1234-4234-8234-123456789abc' }
  assert.equal((await request(route, cookie, { ...selection, path: 'Symlink.tsx', action: 'queue' })).status, 404)
  assert.equal((await request(route, cookie, { ...selection, action: 'guidance' })).status, 200)
  const queued = await request(route, cookie, { ...selection, action: 'queue' })
  assert.equal(queued.status, 201)
  const { task } = await queued.json()
  assert.equal((await (await request(route, cookie, { ...selection, action: 'queue' })).json()).task, task)
  const brief = String(database.prepare('SELECT brief FROM design_tasks WHERE id = ?').get(task)?.brief)
  assert.match(brief, /Screen.tsx/)
  assert.doesNotMatch(brief, /private source content|github_pat_/)
  assert.equal(database.prepare('SELECT commit_sha FROM repository_cards WHERE task_id = ?').get(task)?.commit_sha, commit)
  async function issueWorker(label: string) {
    const response = await request(path + '/agent-connections', cookie, { action: 'issue', label, scope: 'edit', allowTasks: true })
    assert.equal(response.status, 201)
    return (await response.json()).token as string
  }
  const worker = await issueWorker('Repository fixture worker')
  const otherWorker = await issueWorker('Different worker')
  async function call(token: string, name: string, args: object) {
    const result = await fetch(config.origin.origin + '/api/v1/mcp', { method: 'POST', headers: {
      authorization: 'Bearer ' + token, 'content-type': 'application/json',
    }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })
    assert.equal(result.status, 200)
    return result.json()
  }
  const claimed = (await call(worker, 'claim_design_task', {})).result.structuredContent.task
  assert.equal(claimed.id, task)
  assert.deepEqual(claimed.repositoryCard, { repository: 'fixture/screens', commit, path: 'Screen.tsx' })
  const lease = { task, lease: claimed.lease }
  assert.equal((await call(otherWorker, 'read_repository_context', lease)).result.structuredContent.code, 'DESIGN_TASK_STALE')
  assert.equal((await call(worker, 'read_repository_context', { ...lease, path: '../foreign' })).error.code, -32602)
  const context = (await call(worker, 'read_repository_context', lease)).result.structuredContent
  assert.equal(context.source, source)
  assert.equal(context.untrusted, true)
  const completed = (await call(worker, 'complete_design_task', { ...lease, designs: [{ title: 'Sketch', source: '<p>Design</p>' }] })).result
  assert.equal(completed.isError, false)
  const cards = (await (await request(route, cookie)).json()).cards
  assert.deepEqual(cards[0].frames.map((frame: { id: string }) => frame.id), completed.structuredContent.frames)
  const pending = await request(route, cookie, { ...selection, requestId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', action: 'queue' })
  assert.equal(pending.status, 201)
  const next = (await call(worker, 'claim_design_task', {})).result.structuredContent.task
  assert.equal(next.id, (await pending.json()).task)
  commit = 'd'.repeat(40)
  assert.equal((await request(route, cookie, { ...selection, action: 'queue' })).status, 409)
  assert.equal((await call(worker, 'read_repository_context', { task: next.id, lease: next.lease })).result.structuredContent.source, source)
  revisionReadable = false
  assert.equal((await call(worker, 'read_repository_context', { task: next.id, lease: next.lease })).result.structuredContent.code, 'REPOSITORY_UNAVAILABLE')
  granted = false
  assert.equal((await call(worker, 'read_repository_context', { task: next.id, lease: next.lease })).result.structuredContent.code, 'REPOSITORY_UNAVAILABLE')
  assert.equal((await call(worker, 'complete_design_task', { task: next.id, lease: next.lease,
    designs: [{ title: 'Late sketch', source: '<p>Denied</p>' }] })).result.structuredContent.code, 'REPOSITORY_UNAVAILABLE')
  assert.equal((await request(route, cookie, { ...selection, action: 'queue', commit })).status, 404)
  assert.equal(database.prepare('SELECT count(*) AS n FROM design_tasks').get()?.n, 2)
  assert.equal(database.prepare('SELECT count(*) AS n FROM frames').get()?.n, 1)
})

test('Linear delegation checks the signature, actor and team and creates only one private canvas', async t => {
  const secret = 'fixture-linear-signing-secret', app = randomUUID()
  const appToken = 'fixture-linear-app-token'
  const organization = randomUUID(), actor = randomUUID(), appUser = randomUUID()
  const team = randomUUID(), otherTeam = randomUUID(), issueID = randomUUID()
  let clock = Date.now()
  const config = readConfig({
    INTEGRATION_KEY: 'c'.repeat(64), INTEGRATION_LINEAR_CLIENT_ID: app,
    INTEGRATION_LINEAR_CLIENT_SECRET: 'fixture-linear-oauth-secret', INTEGRATION_LINEAR_WEBHOOK_SECRET: secret,
    INTEGRATION_LINEAR_APP_TOKEN: appToken,
  })
  const database = openDatabase(':memory:')
  const issue = { id: issueID, title: 'Document onboarding', identifier: 'DES-42',
    description: 'Show the signup sequence', url: 'https://linear.app/design-fixture/issue/DES-42/document-onboarding', team: { id: team } }
  let loseTeam = false
  let sessionID = ''
  const activities = new Map<string, { type: string, body: string }>()
  let mutations = 0
  let preflightFailures = 0
  const server = createApp(database, config, { now: () => clock, fetchIntegrationProvider: async (input, options) => {
    assert.equal(options?.redirect, 'error')
    const url = String(input)
    if (url === 'https://api.linear.app/oauth/token') {
      return Response.json({ access_token: 'fixture-linear-read-token', token_type: 'Bearer', expires_in: 600 })
    }
    assert.equal(url, 'https://api.linear.app/graphql')
    const { query, variables } = JSON.parse(String(options?.body))
    const auth = new Headers(options?.headers).get('authorization')
    if (auth === 'Bearer ' + appToken) {
      if (query.startsWith('query DesignDeskSession')) {
        assert.equal(variables.id, sessionID)
        if (preflightFailures++ === 0) return new Response(null, { status: 503 })
        return Response.json({ data: { viewer: { id: appUser, organization: { id: organization } },
          agentSession: { id: sessionID, appUser: { id: appUser }, issue: { id: issueID } } } })
      }
      if (query.startsWith('query DesignDeskActivity')) {
        assert.ok(activities.has(variables.id))
        return Response.json({ data: { agentActivity: { id: variables.id, agentSession: { id: sessionID } } } })
      }
      assert.match(query, /^mutation DesignDeskActivity/)
      const { id, agentSessionId, content } = variables.input
      assert.equal(agentSessionId, sessionID)
      assert.equal(activities.has(id), false)
      activities.set(id, content)
      mutations++
      if (content.type === 'response') throw new Error('Provider committed but response was lost')
      return Response.json({ data: { agentActivityCreate: { success: true, agentActivity: { id } } } })
    }
    assert.equal(auth, 'Bearer fixture-linear-read-token')
    const viewer = { id: actor, name: 'Designer', organization: { name: 'Design fixture', id: organization } }
    if (query.startsWith('query DesignDeskProfile')) return Response.json({ data: { viewer } })
    if (query.startsWith('query DesignDeskTeam')) {
      return Response.json({ data: { viewer, team: variables.id === team ? { id: team, name: 'Design' } : null } })
    }
    assert.match(query, /^query DesignDeskIssue/)
    assert.ok(variables.id === issueID || variables.id === issue.identifier)
    return Response.json({ data: { viewer, issue: { ...issue, team: { id: loseTeam ? otherTeam : team } } } })
  } })
  t.after(async () => {
    server.closeAllConnections()
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    database.close()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  config.origin = new URL('http://127.0.0.1:' + (server.address() as AddressInfo).port)
  const origin = config.origin.origin
  const request = (path: string, cookie = '', body?: object) => fetch(origin + path, {
    method: body ? 'POST' : 'GET', redirect: 'manual', headers: { cookie, origin, 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
  async function register(name: string) {
    const response = await request('/register', '', { email: name + '@example.test', name, password: 'Linear fixture passphrase' })
    assert.equal(response.status, 303)
    return response.headers.getSetCookie()[0]!.split(';')[0]!
  }
  const cookie = await register('linear-owner')
  const outsider = await register('linear-outsider')
  const consent = await request('/api/v1/integrations', cookie, { action: 'connect', provider: 'linear' })
  const state = new URL((await consent.json()).destination).searchParams.get('state')
  assert.equal((await request('/auth/integrations/linear/callback?code=fixture&state=' + state, cookie)).status, 303)
  const route = '/api/v1/integrations/linear'
  assert.equal((await request(route, outsider, { action: 'select-team', team })).status, 409)
  assert.equal((await request(route, cookie, { action: 'select-team', team: otherTeam })).status, 404)
  assert.equal((await request(route, cookie, { action: 'select-team', team })).status, 200)
  assert.equal((await (await request(route, cookie, { action: 'issue', issue: 'DES-42' })).json()).issue.url, issue.url)
  const event = { type: 'AgentSessionEvent', action: 'created', oauthClientId: app, organizationId: organization, appUserId: appUser,
    webhookTimestamp: clock, agentSession: { id: randomUUID(), appUserId: appUser, organizationId: organization, creatorId: actor, issueId: issueID } }
  sessionID = event.agentSession.id
  function deliver(payload = event, valid = true) {
    const body = JSON.stringify(payload)
    const signature = valid ? createHmac('sha256', secret).update(body).digest('hex') : 'f'.repeat(64)
    return fetch(origin + route + '/webhook', { method: 'POST', body, headers: { 'linear-signature': signature } })
  }
  assert.equal((await deliver(event, false)).status, 401)
  assert.equal((await deliver({ ...event, webhookTimestamp: clock - 61_000 })).status, 401)
  assert.equal((await deliver({ ...event, oauthClientId: randomUUID() })).status, 401)
  assert.equal((await deliver({ ...event, agentSession: { ...event.agentSession, creatorId: randomUUID() } })).status, 404)
  loseTeam = true
  assert.equal((await deliver()).status, 404)
  loseTeam = false
  const responses = await Promise.all([deliver(), deliver()])
  assert.deepEqual(responses.map(response => response.status), [200, 200])
  const [one, two] = await Promise.all(responses.map(response => response.json()))
  assert.equal(one.design, two.design)
  assert.equal(one.task, two.task)
  assert.equal(one.issue.url, issue.url)
  assert.deepEqual([one.duplicate, two.duplicate].sort(), [false, true])
  assert.equal(database.prepare('SELECT count(*) AS count FROM canvases').get()?.count, 1)
  assert.equal(database.prepare('SELECT count(*) AS count FROM design_tasks').get()?.count, 1)
  assert.equal((await request('/api/v1/canvas/' + one.canvas, outsider)).status, 404)
  assert.equal((await (await request(route, outsider)).json()).recent.length, 0)
  assert.equal((await (await request(route, cookie)).json()).recent[0].task, one.task)
  async function activityState(stage: string, state: string) {
    for (let attempt = 0; attempt < 70; attempt++) {
      const activity = database.prepare('SELECT state, attempts FROM linear_activities WHERE stage = ?').get(stage)
      if (activity?.state === state && Number(activity.attempts) > 0) return
      await delay(50)
    }
    assert.fail(`Linear activity ${stage} did not reach ${state}`)
  }
  await activityState('queued', 'pending')
  assert.equal(mutations, 0)
  clock += 30_001
  await activityState('queued', 'sent')
  assert.equal(mutations, 1)
  const worker = await request('/api/v1/canvas/' + one.canvas + '/agent-connections', cookie,
    { action: 'issue', label: 'Linear fixture worker', scope: 'edit', allowTasks: true })
  assert.equal(worker.status, 201)
  const token = (await worker.json()).token
  async function tool(name: string, args: object) {
    const response = await fetch(origin + '/api/v1/mcp', { method: 'POST', headers: {
      authorization: 'Bearer ' + token, 'content-type': 'application/json',
    }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })
    assert.equal(response.status, 200)
    const reply = (await response.json()).result
    assert.equal(reply.isError, false)
    return reply.structuredContent
  }
  const claimed = (await tool('claim_design_task', {})).task
  assert.equal(claimed.id, one.task)
  await tool('complete_design_task', { task: one.task, lease: claimed.lease, designs: [{ title: 'Onboarding', source: '<p>Welcome</p>' }] })
  await activityState('finished', 'unconfirmed')
  clock += 30_001
  await activityState('finished', 'sent')
  assert.equal(mutations, 2)
  assert.deepEqual([...activities.values()].map(activity => activity.type), ['thought', 'response'])
  assert.ok([...activities.values()].every(activity => activity.body.includes(one.design)))
  assert.equal((await request('/api/v1/integrations', cookie, { action: 'disconnect', provider: 'linear' })).status, 200)
  assert.equal((await deliver({ ...event, webhookTimestamp: clock })).status, 404)
  assert.equal((await (await request(route, cookie)).json()).team, null)
})
