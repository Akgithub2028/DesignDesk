import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { readConfig } from '../src/config.js'
import { openDatabase } from '../src/database.js'
import { createApp } from '../src/server.js'

test('only an explicitly linked verified OIDC identity can sign into an existing account', async t => {
  const issuer = 'https://identity.example.test'
  const config = readConfig({ OIDC_ISSUER: issuer, OIDC_CLIENT_ID: 'designdesk', OIDC_CLIENT_SECRET: 'fixture-secret' })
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

  const deepLink = '/canvas/' + 'a'.repeat(36)
  const signIn = await start({ next: deepLink })
  const signedIn = await signIn()
  assert.equal(signedIn.status, 303)
  assert.equal(signedIn.headers.get('location'), deepLink)
  const active = await fetch(origin + '/api/v1/session', { headers: { cookie: cookie(signedIn, 'designdesk') } })
  assert.equal(active.status, 200)
  assert.equal((await active.json()).account.email, email)
})
