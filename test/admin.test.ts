import assert from 'node:assert/strict'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { createAccounts } from '../src/accounts.js'
import { readConfig } from '../src/config.js'
import { openDatabase } from '../src/database.js'
import { createApp } from '../src/server.js'

test('verified instance admins enter a scoped, audited support view with no write or token access', async t => {
  const database = openDatabase(':memory:')
  const config = readConfig({ ADMIN_EMAILS: 'unverified@example.test,admin@example.test',
    SMTP_URL: 'smtps://localhost', EMAIL_FROM: 'mail@example.test' })
  let clock = Date.now()
  const bootstrap = createAccounts(database, readConfig({}))
  const pass = 'operator fixture passphrase'
  const unverified = await bootstrap.register({ name: 'Unverified claimant', email: 'unverified@example.test', password: pass }, 'local')
  const unverifiedCookie = bootstrap.begin(unverified.id, undefined).split(';')[0]
  const mail = new Map<string, URL>()
  const server = createApp(database, config, { now: () => clock, sendVerification: async (email, url) => { mail.set(email, url) } })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  config.origin = new URL(origin)
  t.after(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()))
    database.close()
  })
  const request = (path: string, cookie?: string, fields?: object, source = origin) => fetch(origin + path, {
    method: fields ? 'POST' : 'GET', redirect: 'manual',
    headers: { origin: source, 'content-type': 'application/json', cookie: cookie ?? '' },
    body: fields && JSON.stringify(fields),
  })
  async function verified(email: string) {
    assert.equal((await request('/register', undefined, { name: email.split('@')[0], email, password: pass })).status, 200)
    const link = mail.get(email)!
    const verification = await request(link.pathname + link.search)
    const proof = verification.headers.getSetCookie().find(value => value.startsWith('designdesk-proof='))?.split(';')[0]
    assert.ok(proof)
    const reply = await request('/verify-email', proof, { password: pass })
    assert.equal(reply.status, 303)
    const session = reply.headers.getSetCookie().find(value => value.startsWith('designdesk='))?.split(';')[0]
    assert.ok(session)
    return session
  }
  const admin = await verified('admin@example.test')
  const owner = await verified('owner@example.test')
  const reader = await verified('reader@example.test')
  assert.equal((await request('/api/v1/admin', unverifiedCookie)).status, 404)
  assert.equal((await request('/api/v1/admin', owner)).status, 404)
  assert.equal((await request('/api/v1/admin', undefined)).status, 404)
  const workspace = (await (await request('/api/v1/workspace', owner, { name: 'Support workspace' })).json()).workspace
  const policyPath = '/api/v1/admin/settings'
  const disabled = { action: 'save', passwordSignup: false, automaticOidc: false, defaultWorkspace: workspace.id }
  assert.equal((await request(policyPath, owner, disabled)).status, 404)
  assert.equal((await request(policyPath, admin, { ...disabled, paymentKey: 'unexpected' })).status, 422)
  assert.equal((await request(policyPath, admin, { ...disabled, defaultWorkspace: 'a'.repeat(36) })).status, 422)
  assert.equal((await request(policyPath, admin, disabled)).status, 200)
  assert.equal((await request('/register')).status, 403)
  assert.equal((await request('/register', undefined, { name: 'Blocked', email: 'blocked@example.test', password: pass })).status, 403)
  assert.equal((await request(policyPath, admin, { ...disabled, passwordSignup: true })).status, 200)
  const enrolled = await verified('new-member@example.test')
  assert.equal((await request('/api/v1/workspace/' + workspace.id, enrolled)).status, 200)
  assert.equal((await request(policyPath, admin, { action: 'reset' })).status, 200)
  const independent = await verified('outside@example.test')
  assert.equal((await request('/api/v1/workspace/' + workspace.id, independent)).status, 404)
  const privateCanvas = (await (await request('/api/v1/canvas', owner, { title: 'Private support target' })).json()).canvas
  const otherCanvas = (await (await request('/api/v1/canvas', owner, { title: 'Outside support scope' })).json()).canvas
  const frame = async (canvas: { id: string, pages: { id: string }[] }, label: string) => {
    const result = await request('/api/v1/canvas/' + canvas.id + '/frames', owner, {
      action: 'create', page: canvas.pages[0]!.id, title: label, source: '<main>' + label + '</main>',
    })
    assert.equal(result.status, 201)
    return (await result.json()).frame
  }
  const target = await frame(privateCanvas, 'Private preview fixture')
  const other = await frame(otherCanvas, 'Other private frame')
  const addMember = (email: string, by = admin) => request('/api/v1/admin', by, { action: 'add-member', workspace: workspace.id, email })
  assert.equal((await addMember('reader@example.test', owner)).status, 404)
  assert.equal((await addMember('unverified@example.test')).status, 404)
  assert.deepEqual(await (await addMember('reader@example.test')).json(), { added: true })
  assert.deepEqual(await (await addMember('reader@example.test')).json(), { added: false })
  assert.equal((await request('/api/v1/workspace/' + workspace.id, reader)).status, 200)
  assert.equal((await request('/api/v1/canvas/' + privateCanvas.id, admin)).status, 404)
  const records = await (await request('/api/v1/admin?q=Private', admin)).json()
  assert.equal(records.canvases.length, 1)
  assert.equal(records.canvases[0].title, 'Private support target')
  assert.doesNotMatch(JSON.stringify(records), /password_hash|token_digest|Private preview fixture/)

  const enter = { action: 'enter', canvas: privateCanvas.id, reason: 'Inspect the reported layout' }
  assert.equal((await request('/api/v1/admin/support', admin, enter, 'https://outside.example.test')).status, 403)
  assert.equal((await request('/api/v1/admin/support', admin, { ...enter, reason: '' })).status, 422)
  assert.equal((await request('/api/v1/admin/support', admin, enter)).status, 201)
  assert.equal((await request('/api/v1/admin/support', admin, enter)).status, 403)
  const view = await request('/admin/support', admin)
  assert.match(await view.text(), /Read-only support view/)
  const preview = await request('/admin/support/preview?frame=' + target.id, admin)
  assert.match(preview.headers.get('content-security-policy') ?? '', /sandbox; default-src 'none'/)
  assert.match(await preview.text(), /Private preview fixture/)
  assert.equal((await request('/admin/support/preview?frame=' + other.id, admin)).status, 404)
  assert.equal((await request('/api/v1/canvas/' + privateCanvas.id, admin, { title: 'Blocked edit' })).status, 403)
  assert.equal((await request('/api/v1/native/challenges', admin, { scope: 'edit' })).status, 403)
  assert.equal((await request('/api/v1/admin', admin)).status, 403)
  assert.equal((await request(policyPath, admin, disabled)).status, 403)
  assert.equal((await request('/api/v1/admin/support', admin, { action: 'exit' }, 'https://outside.example.test')).status, 403)
  assert.equal((await request('/api/v1/admin/support', admin, { action: 'exit' })).status, 200)
  assert.equal((await request('/api/v1/admin', admin)).status, 200)
  assert.equal((await request('/admin/support/preview?frame=' + target.id, admin)).status, 404)
  assert.equal((await request('/api/v1/admin/support', admin, enter)).status, 201)
  clock += 15 * 60_000 + 1
  assert.equal((await request('/api/v1/admin', admin)).status, 200)
  const audit = database.prepare('SELECT action, actor, target, detail FROM instance_audit ORDER BY created_at, action').all()
  assert.equal(audit.filter(item => item.action === 'support_started').length, 2)
  assert.equal(audit.filter(item => item.action === 'support_ended').length, 1)
  assert.equal(audit.filter(item => item.action === 'workspace_member_added').length, 1)
  assert.equal(audit.filter(item => item.action === 'instance_policy_changed').length, 3)
  assert.ok(audit.some(item => item.target === privateCanvas.id && item.detail === enter.reason))
})
