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

test('page writes are revision checked and canvas copies remain independent after source deletion', async t => {
  const folder = mkdtempSync(join(tmpdir(), 'designdesk-design-'))
  const path = join(folder, 'design.sqlite')
  const config = readConfig({})
  let database = openDatabase(path)
  let server = createApp(database, config)

  async function start() {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    config.origin = new URL('http://127.0.0.1:' + (server.address() as AddressInfo).port)
  }
  async function stop() {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    database.close()
  }
  await start()
  t.after(async () => {
    await stop()
    rmSync(folder, { force: true, recursive: true })
  })

  const password = 'design fixture passphrase'
  const request = (route: string, cookie = '', fields?: object) => fetch(config.origin.origin + route, {
    method: fields ? 'POST' : 'GET',
    redirect: 'manual',
    headers: { cookie, origin: config.origin.origin, 'content-type': 'application/json' },
    body: fields ? JSON.stringify(fields) : undefined,
  })
  const session = (response: Response) => response.headers.getSetCookie()[0]?.split(';')[0] ?? ''
  async function register(email: string) {
    const response = await request('/register', '', { email, name: 'Design fixture', password })
    assert.equal(response.status, 303)
    return session(response)
  }
  const owner = await register('owner@example.test')
  const editor = await register('editor@example.test')
  const outsider = await register('outsider@example.test')
  const { canvas } = await (await request('/api/v1/canvas', owner, { title: 'Source' })).json()
  const { canvas: unrelated } = await (await request('/api/v1/canvas', outsider, { title: 'Private' })).json()
  const source = '/api/v1/canvas/' + canvas.id
  const pagePath = source + '/pages'
  const first = canvas.pages[0].id
  assert.equal((await request(source + '/access', owner, { action: 'grant', email: 'editor@example.test', role: 'edit' })).status, 200)
  assert.equal((await request(source + '/duplicate', outsider, {})).status, 404)
  assert.equal((await request(pagePath, editor, { action: 'delete', page: first, revision: 0, confirm: true })).status, 409)

  const createdPage = await request(pagePath, owner, { action: 'add', title: 'Overview', revision: 0 })
  assert.equal(createdPage.status, 200)
  const { active: second } = await createdPage.json()
  assert.equal((await request(pagePath, editor, { action: 'order', pages: [second, first], revision: 0 })).status, 409)
  assert.equal((await request(pagePath, editor, { action: 'order', pages: [second, unrelated.pages[0].id], revision: 1 })).status, 422)
  const reordered = await request(pagePath, editor, { action: 'order', pages: [second, first], revision: 1 })
  assert.equal(reordered.status, 200)
  const { pages: ordered } = await reordered.json()
  assert.deepEqual(ordered.map((page: { id: string }) => page.id), [second, first])
  assert.equal((await request(pagePath, owner, { action: 'background', page: second, background: '#323641', revision: 2 })).status, 200)
  assert.equal((await request(pagePath, outsider, { action: 'add', title: 'Denied', revision: 3 })).status, 404)
  const stale = await (await request(source + '?page=' + unrelated.pages[0].id, owner)).json()
  assert.equal(stale.unavailableTarget, true)
  assert.equal(stale.page.id, second)
  const deep = '/canvas/' + canvas.id + '?page=' + first + '&element=' + unrelated.pages[0].id
  const signedOut = await request(deep)
  const login = new URL(signedOut.headers.get('location')!, config.origin)
  assert.equal(login.searchParams.get('next'), deep)
  const resumed = await request('/signin', '', { email: 'owner@example.test', password, next: deep })
  assert.equal(resumed.headers.get('location'), deep)

  assert.equal((await request(source + '/comments', editor, { body: 'Do not copy discussion' })).status, 201)
  const copied = await request(source + '/duplicate', editor, {})
  assert.equal(copied.status, 201)
  const { canvas: copy } = await copied.json()
  const copyPath = '/api/v1/canvas/' + copy.id
  assert.equal(copy.workspace_id, null)
  assert.notEqual(copy.pages[0].id, second)
  assert.equal(copy.pages[0].background, '#323641')
  assert.equal((await request(copyPath, owner)).status, 404)
  assert.deepEqual(await (await request(copyPath + '/comments', editor)).json(), { comments: [] })
  assert.equal((await request(copyPath + '/pages', editor, { action: 'rename', page: copy.pages[0].id, title: 'Independent edit', revision: 0 })).status, 200)
  assert.equal((await (await request(pagePath, owner)).json()).pages[0].title, 'Overview')
  assert.equal((await request(source + '/delete', editor, { confirm: true })).status, 403)
  assert.equal((await request(source + '/delete', owner, {})).status, 422)
  assert.equal((await request(source + '/delete', owner, { confirm: true })).status, 200)

  await stop()
  database = openDatabase(path)
  server = createApp(database, config)
  await start()
  assert.equal((await request(source, owner)).status, 404)
  const persisted = await (await request(copyPath, editor)).json()
  assert.equal(persisted.canvas.pages[0].title, 'Independent edit')
  assert.equal(persisted.canvas.pages[0].background, '#323641')
})
