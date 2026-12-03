import assert from 'node:assert/strict'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { readConfig } from '../src/config.js'
import { openDatabase } from '../src/database.js'
import { createApp } from '../src/server.js'

test('verified workspace invitations, role isolation and link policies survive real HTTP requests', async t => {
  const db = openDatabase(':memory:')
  const config = readConfig({})
  const mail = new Map<string, URL>()
  const server = createApp(db, config, { sendVerification: async (to, url) => { mail.set(to, url) } })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  config.origin = new URL(origin)
  t.after(async () => {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    db.close()
  })
  const password = 'team fixture passphrase'
  function request(path: string, cookie?: string, body?: object) {
    return fetch(origin + path, {
      redirect: 'manual',
      method: body ? 'POST' : 'GET',
      headers: { origin, 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    })
  }
  async function register(email: string) {
    const result = await request('/register', undefined, { email, password, name: email.split('@')[0] })
    assert.equal(result.status, 200)
    assert.equal(result.headers.get('set-cookie'), null)
  }
  async function verify(email: string) {
    const link = mail.get(email)
    assert.ok(link)
    const response = await request(link.pathname + link.search)
    const proof = response.headers.getSetCookie().find(value => value.startsWith('designdesk-proof='))
    assert.ok(proof)
    const verified = await request('/verify-email', proof.split(';')[0], { password })
    assert.equal(verified.status, 303)
    const session = verified.headers.getSetCookie().find(value => value.startsWith('designdesk='))
    assert.ok(session)
    return session.split(';')[0]!
  }

  const ownerEmail = 'owner@example.test'
  const adminEmail = 'admin@example.test'
  const visitorEmail = 'visitor@example.test'
  await register(ownerEmail)
  await register(adminEmail)
  const owner = await verify(ownerEmail)
  const admin = await verify(adminEmail)
  const created = await request('/api/v1/workspace', owner, { name: 'Pilot team' })
  assert.equal(created.status, 201)
  const { workspace } = await created.json()
  const team = `/api/v1/workspace/${workspace.id}`
  const invite = (cookie: string, email: string, role: string) => request(team + '/members', cookie, { email, role, action: 'invite' })
  const remove = (cookie: string, email: string) => request(team + '/members', cookie, { email, action: 'remove' })
  assert.equal((await request(team, admin)).status, 404)
  assert.equal((await invite(owner, adminEmail, 'admin')).status, 200)
  assert.equal((await invite(admin, 'future-admin@example.test', 'admin')).status, 403)
  assert.equal((await remove(admin, ownerEmail)).status, 403)
  assert.equal((await request(team + '/delete', admin, { confirm: true })).status, 403)

  assert.equal((await invite(admin, 'Visitor@Example.Test', 'member')).status, 200)
  assert.equal((await invite(admin, visitorEmail, 'member')).status, 200)
  const roster = await (await request(team + '/members', owner)).json()
  assert.deepEqual(roster.invitations, [{ email: visitorEmail, role: 'member' }])
  await register(visitorEmail)
  assert.equal(db.prepare('SELECT count(*) AS count FROM workspace_members').get()?.count, 1)
  const visitor = await verify(visitorEmail)
  assert.deepEqual((await (await request(team + '/members', owner)).json()).invitations, [])
  assert.equal((await request(team, visitor)).status, 200)
  assert.equal((await request(team + '/members', visitor)).status, 403)

  const owned = await request(team + '/canvases', owner, { title: 'Team concept' })
  assert.equal(owned.status, 201)
  const { canvas } = await owned.json()
  const canvasApi = '/api/v1/canvas/' + canvas.id
  assert.equal((await request(canvasApi, visitor, { title: 'Team member edit' })).status, 200)
  assert.equal((await request(canvasApi + '/access', admin)).status, 200)
  assert.equal((await request(canvasApi + '/share', admin, { action: 'generate', role: 'view' })).status, 403)
  const createdLink = await request(canvasApi + '/share', owner, { action: 'generate', role: 'edit' })
  assert.equal(createdLink.status, 201)
  const link = new URL((await createdLink.json()).link).pathname
  assert.equal((await request(link)).status, 200)

  const listings = async (cookie: string) => (await (await request('/api/v1/gallery', cookie)).json()).publications
  assert.equal((await request('/api/v1/gallery')).status, 401)
  assert.equal((await (await request(team, visitor)).json()).workspace.can_publish_library, 0)
  assert.equal((await (await request(team, admin)).json()).workspace.can_publish_library, 1)
  assert.equal((await request(team + '/policy', admin, { allowLinks: true, libraryPublishers: 'members' })).status, 200)
  assert.equal((await (await request(team, visitor)).json()).workspace.can_publish_library, 1)
  assert.equal((await request(canvasApi + '/publication', admin, { action: 'publish' })).status, 404)
  assert.equal((await request(canvasApi + '/publication', owner, { action: 'publish' })).status, 200)
  assert.deepEqual((await listings(visitor)).map((item: { id: string }) => item.id), [canvas.id])

  const setPolicy = (cookie: string, allowLinks: boolean) =>
    request(team + '/policy', cookie, { allowLinks, libraryPublishers: 'managers' })
  assert.equal((await setPolicy(visitor, false)).status, 403)
  assert.equal((await setPolicy(admin, false)).status, 200)
  assert.equal((await request(link)).status, 404)
  assert.deepEqual(await listings(visitor), [])
  assert.equal((await (await request(team, visitor)).json()).workspace.can_publish_library, 0)
  assert.equal((await request(canvasApi + '/publication', owner, { action: 'publish' })).status, 403)
  assert.equal((await request(canvasApi, visitor)).status, 200)
  assert.equal((await request(canvasApi + '/share', owner, { action: 'generate', role: 'view' })).status, 403)

  const privateResult = await request('/api/v1/canvas', owner, { title: 'Moving concept' })
  const moving = '/api/v1/canvas/' + (await privateResult.json()).canvas.id
  assert.equal((await request(moving, visitor)).status, 404)
  assert.equal((await request(moving + '/publication', owner, { action: 'publish' })).status, 200)
  assert.equal((await listings(visitor)).length, 1)
  const movingLink = await request(moving + '/share', owner, { action: 'generate', role: 'view' })
  const movingPath = new URL((await movingLink.json()).link).pathname
  assert.equal((await request(movingPath)).status, 200)
  assert.equal((await request(moving + '/move', owner, { workspace: workspace.id })).status, 200)
  assert.equal((await request(movingPath)).status, 404)
  assert.deepEqual(await listings(visitor), [])
  assert.equal((await setPolicy(owner, true)).status, 200)
  assert.deepEqual(await listings(visitor), [])
  assert.equal((await request(canvasApi + '/publication', owner, { action: 'publish' })).status, 200)
  assert.equal((await listings(visitor)).length, 1)
  assert.equal((await request(canvasApi + '/publication', owner, { action: 'unpublish' })).status, 200)
  assert.deepEqual(await listings(visitor), [])
  assert.equal((await request(link)).status, 404)
  assert.equal((await request(movingPath)).status, 404)

  const direct = await request(canvasApi + '/access', admin, {
    action: 'grant', email: visitorEmail, role: 'view',
  })
  assert.equal(direct.status, 200)
  const { members } = await direct.json()
  assert.equal((await remove(admin, visitorEmail)).status, 200)
  assert.equal((await request(team, visitor)).status, 404)
  assert.equal((await request(moving, visitor)).status, 404)
  const remaining = await request(canvasApi, visitor)
  assert.equal(remaining.status, 200)
  assert.equal((await remaining.json()).canvas.role, 'view')
  assert.equal((await request(canvasApi + '/access', admin, { action: 'revoke', member: members[0].id })).status, 200)
  assert.equal((await request(canvasApi, visitor)).status, 404)
  assert.equal((await request(team + '/delete', owner, { confirm: true })).status, 200)
  const released = await (await request(canvasApi, owner)).json()
  assert.equal(released.canvas.workspace_id, null)
  assert.equal(released.canvas.pages[0].title, 'Page 1')
  assert.equal((await request(canvasApi, admin)).status, 404)
})
