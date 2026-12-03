import assert from 'node:assert/strict'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { readConfig } from '../src/config.js'
import { openDatabase } from '../src/database.js'
import { createApp } from '../src/server.js'

test('native browser handoff is bound to the instance, expires and exchanges only once', async t => {
  let clock = Date.now()
  async function instance() {
    const database = openDatabase(':memory:')
    const config = readConfig({})
    const server = createApp(database, config, { now: () => clock })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    t.after(async () => {
      await new Promise<void>(resolve => server.close(() => resolve()))
      database.close()
    })
    const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
    config.origin = new URL(origin)
    return origin
  }
  const origin = await instance()
  const otherOrigin = await instance()
  const post = (base: string, path: string, fields: object, headers: Record<string, string> = {}) =>
    fetch(base + path, {
      method: 'POST', redirect: 'manual',
      headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(fields),
    })
  const cookie = (response: Response) => response.headers.getSetCookie()[0]?.split(';')[0] ?? ''
  const password = 'native fixture password'
  const email = 'person@example.test'
  const credentials = { email, password, name: 'Native fixture' }
  const session = cookie(await post(origin, '/register', credentials, { origin }))
  const otherSession = cookie(await post(otherOrigin, '/register', credentials, { origin: otherOrigin }))
  assert.ok(session)
  assert.ok(otherSession)
  const start = async () => {
    const response = await post(origin, '/api/v1/native/challenges', {})
    assert.equal(response.status, 201)
    const challenge = await response.json()
    assert.equal(challenge.verificationUri, origin + '/native/signin')
    assert.equal(challenge.expiresIn, 300)
    return challenge
  }
  const approve = (code: string, value = password) =>
    post(origin, '/native/signin', { code, password: value }, { origin, cookie: session })
  const exchange = (proof: string, base = origin) => post(base, '/api/v1/native/exchange', { proof })
  const expired = await start()
  clock += 300_000
  assert.equal((await approve(expired.code)).status, 422)
  assert.equal((await exchange(expired.proof)).status, 422)

  const challenge = await start()
  const unsigned = await fetch(challenge.verificationUri, { redirect: 'manual' })
  assert.equal(unsigned.headers.get('location'), '/signin?next=%2Fnative%2Fsignin')
  assert.equal((await post(otherOrigin, '/native/signin', { code: challenge.code, password },
    { origin: otherOrigin, cookie: otherSession })).status, 422)
  assert.equal((await exchange(challenge.proof, otherOrigin)).status, 422)
  assert.equal((await exchange(challenge.proof)).status, 202)
  assert.equal((await exchange(challenge.proof)).status, 429)
  assert.equal((await approve(challenge.code, 'wrong password')).status, 401)
  assert.equal((await post(origin, '/native/signin', { code: challenge.code, password },
    { origin: otherOrigin, cookie: session })).status, 403)
  assert.equal((await approve(challenge.code)).status, 200)

  clock += 5000
  const exchanged = await exchange(challenge.proof)
  assert.equal(exchanged.status, 200)
  const { token } = await exchanged.json()
  assert.ok(token)
  assert.equal((await exchange(challenge.proof)).status, 422)
  const authorization = 'Bearer ' + token
  const get = (path: string, base = origin) => fetch(base + path, { headers: { authorization } })
  assert.equal((await get('/api/v1/native/session')).status, 200)
  assert.equal((await get('/api/v1/native/canvases')).status, 200)
  assert.equal((await get('/api/v1/native/session', otherOrigin)).status, 401)
  assert.equal((await get('/api/v1/session')).status, 401)
  assert.equal((await post(origin, '/api/v1/canvas', { title: 'Denied native edit' }, { authorization })).status, 403)
  assert.equal((await post(origin, '/api/v1/native/logout', {}, { authorization })).status, 200)
  assert.equal((await get('/api/v1/native/session')).status, 401)
})
