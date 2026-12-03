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

test('private canvas survives restart, authenticated deep links resume and sessions revoke', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'designdesk-workspace-'))
  const path = join(directory, 'workspace.sqlite')
  const origin = 'http://localhost'
  const config = readConfig({ APP_ORIGIN: origin, SIGNUP_DOMAINS: 'example.test' })
  let database = openDatabase(path)
  let server = createApp(database, config)
  function close() {
    return new Promise<void>((resolve, reject) => server.close(error => {
      database.close()
      if (error) reject(error)
      else resolve()
    }))
  }
  t.after(async () => {
    try {
      await close()
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })

  async function listen() {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  }

  let url = await listen()
  function get(route: string, cookie?: string) {
    return fetch(url + route, { redirect: 'manual', headers: cookie ? { cookie } : {} })
  }
  function post(route: string, fields: object, cookie?: string, source = origin) {
    return fetch(url + route, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        'content-type': 'application/json',
        origin: source,
        ...(cookie ? { cookie } : {}),
      },
      body: JSON.stringify(fields),
    })
  }
  function cookie(response: Response) {
    const header = response.headers.get('set-cookie')
    assert.ok(header)
    assert.match(header, /HttpOnly; SameSite=Lax/)
    return header.split(';')[0]!
  }

  const owner = { name: 'Taylor', email: 'taylor@example.test', password: 'synthetic passphrase 1' }
  assert.equal((await post('/register', { ...owner, email: 'taylor@another.test' })).status, 403)
  assert.equal((await post('/register', owner, undefined, 'http://another.test')).status, 403)
  const registration = await post('/register', { ...owner, next: '//another.test' })
  assert.equal(registration.status, 303)
  assert.equal(registration.headers.get('location'), '/')
  const ownerCookie = cookie(registration)
  const digest = database.prepare('SELECT token_digest FROM sessions').get()?.token_digest
  assert.equal(typeof digest, 'string')
  assert.notEqual(digest, ownerCookie.split('=')[1])
  assert.equal((await post('/register', owner)).status, 409)

  const created = await post('/api/v1/canvas', { title: '  Journey sketch  ' }, ownerCookie)
  assert.equal(created.status, 201)
  const { canvas } = await created.json()
  assert.equal(canvas.title, 'Journey sketch')
  assert.equal(canvas.pages.length, 1)
  assert.equal(canvas.pages[0].title, 'Page 1')
  const route = '/canvas/' + canvas.id
  const api = '/api/v1' + route
  assert.equal((await get(api)).status, 401)
  const gate = await get(route)
  assert.equal(gate.headers.get('location'), '/signin?next=' + encodeURIComponent(route))
  assert.equal((await post(api, { title: 'cross origin' }, ownerCookie, 'http://another.test')).status, 403)
  const rejected = await post(api, { title: 'x'.repeat(9000) }, ownerCookie)
  assert.equal(rejected.status, 413)

  const outsiderCookie = cookie(await post('/register', { ...owner, email: 'outsider@example.test' }))
  assert.equal((await get(api, outsiderCookie)).status, 404)
  assert.equal((await post(api, { title: 'Outsider edit' }, outsiderCookie)).status, 404)
  assert.deepEqual(await (await get('/api/v1/canvas?q=Journey', outsiderCookie)).json(), { canvases: [] })
  assert.equal((await post(api, { title: 'Updated sketch <draft>' }, ownerCookie)).status, 200)
  assert.match(await (await get(route, ownerCookie)).text(), /Updated sketch &lt;draft&gt;/)
  assert.equal((await get('/api/v1/canvas?q=Updated', ownerCookie)).status, 200)

  const siblingResult = await post('/api/v1/canvas', { title: 'Undisclosed sibling' }, ownerCookie)
  const sibling = '/api/v1/canvas/' + (await siblingResult.json()).canvas.id
  const access = api + '/access'
  const invitedEmail = 'outsider@example.test'
  const changeRole = (role: string) => post(access, { action: 'grant', email: invitedEmail, role }, ownerCookie)
  assert.equal((await get(access)).status, 401)
  assert.equal((await get(access, outsiderCookie)).status, 404)
  assert.equal((await changeRole('owner')).status, 422)
  const granted = await changeRole('comment')
  assert.equal(granted.status, 200)
  const { members } = await granted.json()
  assert.equal(members.length, 1)
  assert.equal(members[0].role, 'comment')
  const reader = await get(api, outsiderCookie)
  assert.equal(reader.status, 200)
  assert.equal((await reader.json()).canvas.role, 'comment')
  assert.equal((await get(sibling, outsiderCookie)).status, 404)
  assert.equal((await get(access, outsiderCookie)).status, 403)
  assert.equal((await post(access, { action: 'grant', email: invitedEmail, role: 'edit' }, outsiderCookie)).status, 403)
  assert.equal((await post(api, { title: 'Commenter edit' }, outsiderCookie)).status, 403)
  const search = await (await get('/api/v1/canvas?q=Updated', outsiderCookie)).json()
  assert.deepEqual(search.canvases.map((visible: { id: string }) => visible.id), [canvas.id])

  assert.equal((await changeRole('edit')).status, 200)
  assert.equal((await post(api, { title: 'Editor sketch' }, outsiderCookie)).status, 200)
  assert.equal((await changeRole('view')).status, 200)
  assert.equal((await post(api, { title: 'Viewer edit' }, outsiderCookie)).status, 403)
  assert.equal((await post(sibling + '/access', { action: 'revoke', member: members[0].id }, ownerCookie)).status, 404)
  assert.equal((await get(api, outsiderCookie)).status, 200)

  const linkSettings = api + '/share'
  const linkCookie = cookie(await post('/register', { ...owner, email: 'link-visitor@example.test' }))
  assert.deepEqual(await (await get(linkSettings, ownerCookie)).json(), { role: null })
  assert.equal((await get(linkSettings, outsiderCookie)).status, 403)
  assert.equal((await post(linkSettings, { action: 'generate', role: 'owner' }, ownerCookie)).status, 422)
  assert.equal((await post(linkSettings, { action: 'generate', role: 'edit' }, outsiderCookie)).status, 403)

  const commentLink = await post(linkSettings, { action: 'generate', role: 'comment' }, ownerCookie)
  assert.equal(commentLink.status, 201)
  const commentPath = new URL((await commentLink.json()).link).pathname
  assert.equal((await post(commentPath, { title: 'Comment-only edit' }, linkCookie)).status, 403)
  assert.match(await (await get(commentPath, linkCookie)).text(), /Commenter/)

  const editLink = await post(linkSettings, { action: 'generate', role: 'edit' }, ownerCookie)
  assert.equal(editLink.status, 201)
  assert.equal(editLink.headers.get('cache-control'), 'no-store')
  const editPath = new URL((await editLink.json()).link).pathname
  assert.equal((await get(commentPath)).status, 404)
  assert.deepEqual(await (await get(linkSettings, ownerCookie)).json(), { role: 'edit' })
  assert.notEqual(database.prepare('SELECT token_digest FROM canvas_share_links').get()?.token_digest, editPath.split('/').at(-1))
  const guest = await get(editPath)
  assert.equal(guest.status, 200)
  const guestPage = await guest.text()
  assert.match(guestPage, /Editor sketch/)
  assert.doesNotMatch(guestPage, /Save title|Manage access|outsider@example.test/)
  assert.equal((await post(editPath, { title: 'Guest edit' })).status, 401)
  assert.equal((await post(editPath, { title: 'Durable Viewer edit' }, outsiderCookie)).status, 403)
  assert.equal((await post(editPath, { title: 'Cross-origin edit' }, linkCookie, 'http://another.test')).status, 403)
  assert.equal((await post(editPath, { title: 'Link editor sketch' }, linkCookie)).status, 303)
  assert.equal((await get(api, linkCookie)).status, 404)
  assert.deepEqual(await (await get('/api/v1/canvas?q=Link editor', linkCookie)).json(), { canvases: [] })

  await close()
  database = openDatabase(path)
  server = createApp(database, config)
  url = await listen()
  const saved = await (await get(api, ownerCookie)).json()
  assert.equal(saved.canvas.title, 'Link editor sketch')
  assert.equal((await get(editPath)).status, 200)
  assert.equal((await post(linkSettings, { action: 'revoke' }, ownerCookie)).status, 200)
  assert.equal((await get(editPath)).status, 404)
  assert.equal((await post(editPath, { title: 'Revoked link edit' }, linkCookie)).status, 404)
  const fresh = await post(linkSettings, { action: 'generate', role: 'view' }, ownerCookie)
  assert.equal(fresh.status, 201)
  assert.equal((await get(editPath)).status, 404)
  assert.equal((await get(api, outsiderCookie)).status, 200)
  assert.equal((await post(access, { action: 'revoke', member: members[0].id }, ownerCookie)).status, 200)
  assert.equal((await get(api, outsiderCookie)).status, 404)
  assert.equal((await post(api, { title: 'Revoked edit' }, outsiderCookie)).status, 404)
  assert.deepEqual(await (await get('/api/v1/canvas?q=Editor', outsiderCookie)).json(), { canvases: [] })
  assert.equal(saved.canvas.pages[0].id, canvas.pages[0].id)

  const denied = await post('/signin', { ...owner, password: 'incorrect password' })
  const missing = await post('/signin', { ...owner, email: 'missing@example.test', password: 'incorrect password' })
  assert.equal(denied.status, 401)
  assert.equal(missing.status, 401)
  assert.match(await denied.text(), /Email or password is incorrect/)
  assert.match(await missing.text(), /Email or password is incorrect/)

  const restored = await post('/signin', { ...owner, next: route }, ownerCookie)
  assert.equal(restored.headers.get('location'), route)
  const current = cookie(restored)
  assert.notEqual(current, ownerCookie)
  assert.equal((await get(api, ownerCookie)).status, 401)
  assert.equal((await get(route, current)).status, 200)
  assert.equal((await post('/signout', {}, current)).status, 303)
  assert.equal((await get(api, current)).status, 401)

  const stale = cookie(await post('/signin', owner))
  database.prepare('UPDATE sessions SET expires_at = ?').run(0)
  assert.equal((await get(api, stale)).status, 401)
})
