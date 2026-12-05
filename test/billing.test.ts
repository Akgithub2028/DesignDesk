import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { readConfig } from '../src/config.js'
import { openDatabase } from '../src/database.js'
import { createApp } from '../src/server.js'

test('Stripe test pilot reconciles signed events and limits workspace growth without removing access', async t => {
  const secret = 'whsec_fixture'
  const env = {
    STRIPE_TEST_KEY: 'sk_test_fixture', STRIPE_TEST_PRICE: 'price_fixture', STRIPE_TEST_WEBHOOK_SECRET: secret,
    STRIPE_TEST_PORTAL: 'bpc_fixture', STRIPE_TEST_WORKSPACES: '00000000-0000-4000-8000-000000000000',
  }
  assert.throws(() => readConfig({ ...env, STRIPE_TEST_KEY: 'sk_live_fixture' }), /Stripe test billing/)
  const config = readConfig(env)
  const db = openDatabase(':memory:')
  const clock = Date.now()
  let key: string | undefined
  let status = 'active'
  let seats = 2
  let loads = 0
  let checkoutAttempts = 0
  let portalFields: URLSearchParams | undefined
  const mail = new Map<string, URL>()
  const fetchStripe: typeof fetch = async (path, options) => {
    assert.equal(new Headers(options?.headers).get('authorization'), 'Bearer sk_test_fixture')
    assert.equal(options?.redirect, 'error')
    if (path === 'https://api.stripe.com/v1/checkout/sessions') {
      const fields = new URLSearchParams(String(options.body))
      const postedKey = fields.get('metadata[designdesk_checkout]')
      assert.ok(postedKey)
      assert.equal(fields.get('metadata[designdesk_workspace]'), workspace)
      assert.equal(fields.get('line_items[0][quantity]'), '2')
      assert.equal(fields.get('line_items[0][price]'), 'price_fixture')
      assert.equal(new Headers(options.headers).get('idempotency-key'), 'designdesk-' + postedKey)
      key ??= postedKey
      assert.equal(postedKey, key)
      if (++checkoutAttempts === 1) return new Response(null, { status: 503 })
      return Response.json({ id: 'cs_test_fixture', status: 'open', livemode: false,
        url: 'https://checkout.stripe.com/c/pay/fixture',
        metadata: { designdesk_workspace: workspace, designdesk_checkout: key } })
    }
    if (path === 'https://api.stripe.com/v1/billing_portal/sessions') {
      portalFields = new URLSearchParams(String(options.body))
      return Response.json({ url: 'https://billing.stripe.com/p/session/fixture' })
    }
    assert.equal(path, 'https://api.stripe.com/v1/subscriptions/sub_fixture')
    loads++
    return Response.json({ id: 'sub_fixture', customer: 'cus_fixture', status, livemode: false,
      metadata: { designdesk_workspace: workspace },
      items: { has_more: false, data: [{ id: 'si_fixture', quantity: seats, price: { id: 'price_fixture' } }] } })
  }
  const server = createApp(db, config, { fetchStripe, now: () => clock,
    sendVerification: async (email, link) => { mail.set(email, link) } })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  config.origin = new URL(origin)
  t.after(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()))
    db.close()
  })
  function request(path: string, cookie?: string, body?: object) {
    return fetch(origin + path, {
      redirect: 'manual', method: body ? 'POST' : 'GET',
      headers: { origin, 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    })
  }
  async function register(email: string, verify = true) {
    const registration = await request('/register', undefined, { email, name: email, password: 'test workspace password' })
    assert.equal(registration.status, 200)
    return verify ? finishRegistration(email) : undefined
  }
  async function finishRegistration(email: string) {
    const link = mail.get(email)
    assert.ok(link)
    const proof = await request(link.pathname + link.search)
    const verified = await request('/verify-email', proof.headers.getSetCookie()[0]?.split(';')[0],
      { password: 'test workspace password' })
    assert.equal(verified.status, 303)
    const cookie = verified.headers.getSetCookie().find(header => header.startsWith('designdesk='))?.split(';')[0]
    assert.ok(cookie)
    return cookie
  }
  const email = { owner: 'owner@example.test', admin: 'admin@example.test', invite: 'invite@example.test' }
  const owner = await register(email.owner)
  const admin = await register(email.admin)
  const created = await request('/api/v1/workspace', owner, { name: 'Stripe fixture' })
  assert.equal(created.status, 201)
  const workspace = (await created.json()).workspace.id as string
  const path = '/api/v1/workspace/' + workspace
  const invite = (email: string, role = 'member') => request(path + '/members', owner, { action: 'invite', email, role })
  const billing = (action: string, seats?: number, by = owner) => request(path + '/billing', by, { action, seats })
  const summary = async () => (await (await request(path, owner)).json()).billing
  const canvas = (title: string) => request(path + '/canvases', owner, { title })
  assert.equal((await billing('checkout', 2)).status, 404)
  assert.equal((await canvas('Existing design')).status, 201)
  config.stripe!.workspaces.add(workspace)
  assert.equal((await invite(email.admin, 'admin')).status, 200)
  assert.equal((await billing('checkout', 2, admin)).status, 403)
  assert.equal((await billing('checkout', 1)).status, 422)
  assert.equal((await billing('checkout', 2)).status, 502)
  assert.equal((await billing('checkout', 3)).status, 409)
  const session = await billing('checkout', 2)
  assert.equal(session.status, 200)
  assert.match((await session.json()).destination, /^https:\/\/checkout.stripe.com\//)
  assert.equal(checkoutAttempts, 2)

  function event(id: string, type: string, eventObject: object, signed = true, offset = 0) {
    const body = JSON.stringify({ id, type, livemode: false, data: { object: eventObject } })
    const timestamp = Math.floor(clock / 1000) + offset
    const mac = createHmac('sha256', secret).update(timestamp + '.' + body).digest('hex')
    return fetch(origin + '/api/v1/integrations/stripe/webhook', {
      method: 'POST', headers: { 'stripe-signature': `t=${timestamp},v1=${signed ? mac : '0'.repeat(64)}` }, body,
    })
  }
  const completed = { id: 'cs_test_fixture', subscription: 'sub_fixture', customer: 'cus_fixture',
    metadata: { designdesk_workspace: workspace, designdesk_checkout: key } }
  const subscription = { id: 'sub_fixture', customer: 'cus_fixture', metadata: { designdesk_workspace: workspace } }
  assert.equal((await event('evt_checkout', 'checkout.session.completed', completed, false)).status, 401)
  assert.equal((await event('evt_checkout', 'checkout.session.completed', completed, true, -301)).status, 401)
  assert.equal((await event('evt_checkout', 'checkout.session.completed', { ...completed, id: 'cs_test_other' })).status, 200)
  assert.equal(loads, 0)
  assert.equal((await event('evt_checkout', 'checkout.session.completed', completed)).status, 200)
  assert.equal((await event('evt_checkout', 'checkout.session.completed', completed)).status, 200)
  assert.equal(loads, 1)
  assert.equal((await summary()).seats, 2)
  assert.equal((await invite(email.invite)).status, 409)
  assert.equal((await billing('seats', 1)).status, 422)
  assert.equal((await billing('seats', 3)).status, 200)
  assert.equal(portalFields?.get('flow_data[subscription_update_confirm][items][0][quantity]'), '3')
  assert.equal((await summary()).seats, 2)
  assert.equal((await billing('portal')).status, 200)
  assert.equal(portalFields?.get('customer'), 'cus_fixture')

  seats = 3
  assert.equal((await event('evt_new', 'customer.subscription.updated', subscription)).status, 200)
  // An older event includes the previous quantity. It must not overwrite current Stripe state.
  assert.equal((await event('evt_older', 'customer.subscription.updated', { ...subscription, quantity: 2 })).status, 200)
  assert.equal((await summary()).seats, 3)
  assert.equal((await invite(email.invite)).status, 200)
  assert.equal((await summary()).occupied, 3)
  assert.equal((await invite('extra@example.test')).status, 409)
  assert.equal((await request(path + '/delete', owner, { confirm: true })).status, 409)

  status = 'unpaid'
  assert.equal((await event('evt_unpaid', 'customer.subscription.updated', subscription)).status, 200)
  assert.equal((await canvas('Denied growth')).status, 409)
  assert.equal((await invite('extra@example.test')).status, 409)
  const pending = await register(email.invite, false)
  assert.equal(pending, undefined)
  const verified = await finishRegistration(email.invite)
  assert.equal((await request(path, verified)).status, 404)
  assert.equal((await request(path, admin)).status, 200)
  assert.equal((await (await request(path, admin)).json()).canvases[0].title, 'Existing design')
  assert.equal((await summary()).occupied, 3)
  status = 'active'
  assert.equal((await event('evt_restored', 'customer.subscription.updated', subscription)).status, 200)
  assert.equal((await request(path, verified)).status, 200)
  assert.equal((await summary()).occupied, 3)
})
