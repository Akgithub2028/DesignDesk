import assert from 'node:assert/strict'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { readConfig } from '../src/config.js'
import { openDatabase } from '../src/database.js'
import { createApp } from '../src/server.js'

test('account lifecycle verifies email ownership and preserves shared canvases on deletion', async t => {
  const database = openDatabase(':memory:')
  const config = readConfig({ SIGNUP_DOMAINS: 'example.test' })
  const mail: { recipient: string, link: URL }[] = []
  const server = createApp(database, config, { sendEmailChange: async (recipient, link) => { mail.push({ recipient, link }) } })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()))
    database.close()
  })
  const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  config.origin = new URL(origin)
  const password = 'fixture account password'
  const cookie = (response: Response) => response.headers.getSetCookie()[0]?.split(';')[0] ?? ''
  const post = (path: string, fields: object, session = '') => fetch(origin + path, {
    method: 'POST', redirect: 'manual',
    headers: { origin, cookie: session, 'content-type': 'application/json' }, body: JSON.stringify(fields),
  })
  const register = async (email: string) => cookie(await post('/register', { email, password, name: 'Account fixture' }))
  const owner = await register('owner@example.test')
  const other = await register('editor@example.test')
  const request = (path: string, session: string) => fetch(origin + path, { headers: { cookie: session }, redirect: 'manual' })

  assert.equal((await post('/account', { action: 'profile', name: 'Updated name' }, owner)).status, 303)
  assert.equal((await (await request('/api/v1/session', owner)).json()).account.name, 'Updated name')
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aXS0AAAAASUVORK5CYII=', 'base64')
  const avatar = async (bytes: Uint8Array<ArrayBuffer>) => {
    const form = new FormData()
    form.set('avatar', new File([bytes], 'fixture.png', { type: 'image/png' }))
    return fetch(origin + '/account/avatar', { method: 'POST', redirect: 'manual', headers: { origin, cookie: owner }, body: form })
  }
  assert.equal((await avatar(new TextEncoder().encode('invalid'))).status, 422)
  assert.equal((await avatar(new Uint8Array(png))).status, 303)
  assert.deepEqual(Buffer.from(await (await request('/account/avatar', owner)).arrayBuffer()), png)
  assert.equal((await request('/account/avatar', other)).status, 404)
  assert.equal((await post('/account', { action: 'remove-avatar' }, owner)).status, 303)
  assert.equal((await request('/account/avatar', owner)).status, 404)

  const change = (email: string) => post('/account', { action: 'email', email, password }, owner)
  assert.equal((await change('editor@example.test')).status, 409)
  assert.equal((await change('owner@outside.test')).status, 403)
  assert.equal((await change('updated@example.test')).status, 202)
  assert.equal(mail[0]?.recipient, 'updated@example.test')
  assert.equal((await (await request('/api/v1/session', owner)).json()).account.email, 'owner@example.test')
  const proofPath = mail[0]!.link.pathname + mail[0]!.link.search
  const unrelated = cookie(await request(proofPath, other))
  assert.equal((await post('/account/confirm-email', { password }, other + '; ' + unrelated)).status, 422)
  const proof = cookie(await request(proofPath, owner))
  assert.equal((await post('/account/confirm-email', { password }, owner + '; ' + proof)).status, 303)
  assert.equal((await request('/api/v1/session', owner)).status, 401)
  assert.equal((await post('/signin', { email: 'owner@example.test', password })).status, 401)
  const replacement = cookie(await post('/signin', { email: 'updated@example.test', password }))
  assert.ok(replacement)
  assert.equal((await post('/account/confirm-email', { password }, replacement + '; ' + proof)).status, 422)

  const personal = (await (await post('/api/v1/canvas', { title: 'Private canvas' }, replacement)).json()).canvas.id
  const shared = (await (await post('/api/v1/canvas', { title: 'Shared canvas' }, replacement)).json()).canvas.id
  const team = (await (await post('/api/v1/workspace', { name: 'Shared team' }, replacement)).json()).workspace.id
  const teamCanvas = (await (await post('/api/v1/workspace/' + team + '/canvases', { title: 'Team canvas' }, replacement)).json()).canvas.id
  assert.equal((await post('/api/v1/canvas/' + shared + '/access', { action: 'grant', email: 'editor@example.test', role: 'view' }, replacement)).status, 200)
  assert.equal((await post('/api/v1/workspace/' + team + '/members', { action: 'invite', email: 'editor@example.test', role: 'admin' }, replacement)).status, 200)
  assert.equal((await post('/account', { action: 'delete', confirm: 'delete', password: 'incorrect' }, replacement)).status, 401)
  assert.equal((await post('/account', { action: 'delete', confirm: 'delete', password }, replacement)).status, 409)
  assert.equal((await request('/api/v1/canvas/' + personal, replacement)).status, 200)
  assert.equal((await (await request('/api/v1/workspace/' + team, replacement)).json()).workspace.role, 'owner')
  assert.equal((await post('/api/v1/canvas/' + shared + '/access', { action: 'grant', email: 'editor@example.test', role: 'edit' }, replacement)).status, 200)
  assert.equal((await post('/account', { action: 'delete', confirm: 'delete', password }, replacement)).status, 303)
  assert.equal((await request('/api/v1/session', replacement)).status, 401)
  assert.equal((await request('/api/v1/canvas/' + personal, other)).status, 404)
  assert.equal((await (await request('/api/v1/canvas/' + shared, other)).json()).canvas.role, 'owner')
  assert.equal((await (await request('/api/v1/canvas/' + teamCanvas, other)).json()).canvas.role, 'owner')
  assert.equal((await (await request('/api/v1/workspace/' + team, other)).json()).workspace.role, 'owner')
})
