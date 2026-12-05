import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { writeTransaction } from './database.js'
import { RequestError } from './http.js'
import { billableStates, occupiedSeats } from './workspace-entitlements.js'
import { applyVerifiedWorkspaceInvites } from './workspaces.js'

const API = 'https://api.stripe.com/v1'
const API_VERSION = '2026-11-18.endive'
export const billingWebhookLimit = 256 * 1024
export const maxWorkspaceSeats = 100

export function readBillingConfig(values: NodeJS.ProcessEnv) {
  const { STRIPE_TEST_KEY: key, STRIPE_TEST_PRICE: price, STRIPE_TEST_WEBHOOK_SECRET: secret,
    STRIPE_TEST_PORTAL: portal, STRIPE_TEST_WORKSPACES: list } = values
  if (!key && !price && !secret && !portal && !list) return undefined
  const workspaces = new Set(list?.split(',').map(id => id.trim()))
  if (!key || !/^sk_test_[a-z0-9]+$/i.test(key) || !price || !/^price_[a-z0-9]+$/i.test(price) ||
    !secret || !/^whsec_[a-z0-9]+$/i.test(secret) || !portal || !/^bpc_[a-z0-9]+$/i.test(portal) ||
    !workspaces.size || [...workspaces].some(id => !/^[a-f0-9-]{36}$/.test(id))) {
    throw new Error('Stripe test billing requires a test key, price, webhook secret, portal configuration and workspace allowlist.')
  }
  return { key, price, secret, portal, workspaces }
}

type Fields = Record<string, unknown>
type BillingRow = {
  workspace_id: string, customer: string | null, subscription: string | null, subscription_item: string | null,
  state: string, seats: number, checkout_key: string | null, checkout_seats: number | null, checkout_at: number | null,
  checkout_session: string | null, revision: number,
}

function object(value: unknown): Fields {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Fields : {}
}

function stripeId(value: unknown, prefix: string): string | undefined {
  return typeof value === 'string' && value.startsWith(prefix + '_') && /^[a-zA-Z0-9_]{4,128}$/.test(value)
    ? value : undefined
}

function providerError() {
  return new RequestError(502, 'STRIPE_UNAVAILABLE', 'Stripe did not confirm the billing operation. Please retry.')
}

function sessionUrl(raw: unknown, host: string) {
  if (typeof raw !== 'string' || raw.length > 2048) throw providerError()
  const url = URL.parse(raw)
  if (url?.origin !== 'https://' + host || url.username || url.password) throw providerError()
  return url.href
}

function validateSignature(bytes: Buffer, header: string | undefined, secret: string, now: number) {
  const fields = header?.slice(0, 1024).split(',') ?? []
  const timestamp = fields.find(field => /^t=\d{1,13}$/.test(field))?.slice(2)
  if (!timestamp || Math.abs(Math.floor(now / 1000) - Number(timestamp)) > 300) {
    throw new RequestError(401, 'STRIPE_SIGNATURE_INVALID', 'The Stripe event signature is invalid or expired.')
  }
  const correct = createHmac('sha256', secret).update(timestamp + '.').update(bytes).digest()
  if (!fields.some(field => /^v1=[a-f0-9]{64}$/.test(field) && timingSafeEqual(correct, Buffer.from(field.slice(3), 'hex')))) {
    throw new RequestError(401, 'STRIPE_SIGNATURE_INVALID', 'The Stripe event signature is invalid or expired.')
  }
}

export function createWorkspaceBilling(database: DatabaseSync, config: ReturnType<typeof readBillingConfig>,
  origin: () => URL, send = fetch, now = Date.now) {
  const row = (id: string) => database.prepare('SELECT * FROM workspace_billing WHERE workspace_id = ?')
    .get(id) as BillingRow | undefined
  const enabled = (id: string) => config?.workspaces.has(id) ?? false

  async function stripe(path: string, fields?: Record<string, string>, idempotencyKey?: string) {
    if (!config) throw providerError()
    const headers: Record<string, string> = { Authorization: 'Bearer ' + config.key, 'Stripe-Version': API_VERSION }
    if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey
    try {
      const response = await send(API + path, {
        method: fields ? 'POST' : 'GET', headers, body: fields && new URLSearchParams(fields),
        signal: AbortSignal.timeout(12_000), redirect: 'error',
      })
      if (!response.ok) throw providerError()
      const result = object(await response.json())
      if (result.livemode === true) throw providerError()
      return result
    } catch {
      throw providerError()
    }
  }

  function summary(workspace: string) {
    if (!enabled(workspace)) return undefined
    const existing = row(workspace)
    return { state: existing?.state ?? 'self-hosted', seats: existing?.seats ?? 0,
      occupied: occupiedSeats(database, workspace), subscribed: Boolean(existing?.subscription),
      checkoutSeats: existing?.checkout_seats ?? undefined }
  }

  async function checkout(workspace: string, quantity: number, confirmOwner: () => void) {
    if (!config) throw providerError()
    const checkout = writeTransaction(database, () => {
      confirmOwner()
      database.prepare('INSERT OR IGNORE INTO workspace_billing (workspace_id) VALUES (?)').run(workspace)
      const current = row(workspace)!
      if (current.subscription && !['canceled', 'incomplete_expired'].includes(current.state)) {
        throw new RequestError(409, 'STRIPE_SUBSCRIPTION_EXISTS', 'Manage the existing subscription from its billing portal.')
      }
      if (current.checkout_key) {
        if (current.checkout_seats !== quantity) {
          throw new RequestError(409, 'STRIPE_CHECKOUT_PENDING', 'Resume checkout with its original seat quantity.')
        }
        return current
      }
      database.prepare(`
        UPDATE workspace_billing SET checkout_key = ?, checkout_seats = ?, checkout_at = ?, revision = revision + 1
        WHERE workspace_id = ?
      `).run(randomUUID(), quantity, now(), workspace)
      return row(workspace)!
    })
    const key = checkout.checkout_key!
    if (!checkout.checkout_session && now() - checkout.checkout_at! >= 23 * 60 * 60_000) {
      throw new RequestError(409, 'STRIPE_CHECKOUT_UNCONFIRMED', 'Ask the operator to reconcile the previous checkout in Stripe.')
    }
    const returnUrl = new URL('/workspace/' + workspace, origin()).href
    const result = checkout.checkout_session
      ? await stripe('/checkout/sessions/' + checkout.checkout_session)
      : await stripe('/checkout/sessions', {
        mode: 'subscription', success_url: returnUrl, cancel_url: returnUrl,
        'line_items[0][price]': config.price, 'line_items[0][quantity]': String(quantity),
        'metadata[designdesk_workspace]': workspace, 'metadata[designdesk_checkout]': key,
        'subscription_data[metadata][designdesk_workspace]': workspace,
        ...(checkout.customer ? { customer: checkout.customer } : {}),
      }, 'designdesk-' + key)
    confirmOwner()
    const session = stripeId(result.id, 'cs')
    const metadata = object(result.metadata)
    if (!session || metadata.designdesk_workspace !== workspace || metadata.designdesk_checkout !== key) throw providerError()
    if (result.status === 'expired') {
      clearCheckout(workspace, key)
      throw new RequestError(409, 'STRIPE_CHECKOUT_EXPIRED', 'The previous checkout expired. Start checkout again.')
    }
    database.prepare('UPDATE workspace_billing SET checkout_session = ? WHERE workspace_id = ? AND checkout_key = ?')
      .run(session, workspace, key)
    if (result.status !== 'open') {
      throw new RequestError(409, 'STRIPE_CHECKOUT_PROCESSING', 'Stripe is processing the checkout. Refresh the workspace later.')
    }
    return sessionUrl(result.url, 'checkout.stripe.com')
  }

  function clearCheckout(workspace: string, key: string) {
    database.prepare(`
      UPDATE workspace_billing SET checkout_key = NULL, checkout_seats = NULL, checkout_at = NULL,
        checkout_session = NULL, revision = revision + 1 WHERE workspace_id = ? AND checkout_key = ?
    `).run(workspace, key)
  }

  async function begin(workspace: string, fields: Fields, confirmOwner: () => void) {
    if (!config || !enabled(workspace)) throw new RequestError(404, 'BILLING_DISABLED', 'Billing is disabled for this workspace.')
    confirmOwner()
    const value = fields.seats
    const quantity = typeof value === 'number' || (typeof value === 'string' && /^\d{1,3}$/.test(value)) ? Number(value) : 0
    const action = fields.action
    if (action === 'checkout' || action === 'seats') {
      if (!Number.isInteger(quantity) || quantity > maxWorkspaceSeats || quantity < occupiedSeats(database, workspace)) {
        throw new RequestError(422, 'INVALID_SEATS', 'Choose a seat count that covers members and invitations, up to 100.')
      }
      if (action === 'checkout') return checkout(workspace, quantity, confirmOwner)
    } else if (action !== 'portal') {
      throw new RequestError(422, 'INVALID_BILLING_ACTION', 'Choose a billing action.')
    }
    const current = row(workspace)
    if (!current?.customer || !current.subscription || (action === 'seats' && !current.subscription_item)) {
      throw new RequestError(409, 'STRIPE_SUBSCRIPTION_REQUIRED', 'Complete checkout before managing the subscription.')
    }
    const fieldsForPortal: Record<string, string> = {
      customer: current.customer, configuration: config.portal, return_url: new URL('/workspace/' + workspace, origin()).href,
    }
    if (action === 'seats') {
      fieldsForPortal['flow_data[type]'] = 'subscription_update_confirm'
      fieldsForPortal['flow_data[subscription_update_confirm][subscription]'] = current.subscription
      fieldsForPortal['flow_data[subscription_update_confirm][items][0][id]'] = current.subscription_item!
      fieldsForPortal['flow_data[subscription_update_confirm][items][0][quantity]'] = String(quantity)
    }
    const result = await stripe('/billing_portal/sessions', fieldsForPortal)
    confirmOwner()
    return sessionUrl(result.url, 'billing.stripe.com')
  }

  async function accept(bytes: Buffer, signature: string | undefined) {
    if (!config) throw new RequestError(404, 'BILLING_DISABLED', 'Billing is disabled.')
    validateSignature(bytes, signature, config.secret, now())
    let event: Fields
    try {
      event = object(JSON.parse(bytes.toString('utf8')))
    } catch {
      throw new RequestError(400, 'STRIPE_EVENT_INVALID', 'The Stripe event body is invalid.')
    }
    const id = stripeId(event.id, 'evt')
    if (!id || event.livemode !== false) throw new RequestError(400, 'STRIPE_EVENT_INVALID', 'Expected a Stripe test event.')
    const received = () => database.prepare('SELECT 1 FROM stripe_billing_receipts WHERE event_id = ?').get(id)
    if (received()) return { received: true }
    const supplied = object(object(event.data).object)
    const metadata = object(supplied.metadata)
    const type = event.type
    const checkoutEvent = type === 'checkout.session.completed' || type === 'checkout.session.expired'
    if (!checkoutEvent && type !== 'customer.subscription.updated' && type !== 'customer.subscription.deleted') return { received: true }
    const workspace = metadata.designdesk_workspace
    if (typeof workspace !== 'string' || !enabled(workspace)) return { received: true }
    const current = row(workspace)
    if (!current) return { received: true }
    const key = current.checkout_key
    if (checkoutEvent && (!key || metadata.designdesk_checkout !== key ||
      (current.checkout_session && current.checkout_session !== supplied.id))) return { received: true }
    const subscription = stripeId(checkoutEvent ? supplied.subscription : supplied.id, 'sub')
    if (type === 'checkout.session.expired') {
      clearCheckout(workspace, key!)
      return { received: true }
    }
    if (!subscription || (!checkoutEvent && subscription !== current.subscription)) return { received: true }

    // Event payloads can arrive out of order. Read the current provider object before applying any state.
    const live = await stripe('/subscriptions/' + subscription)
    const customer = stripeId(live.customer, 'cus')
    const suppliedCustomer = stripeId(supplied.customer, 'cus')
    const items = object(live.items)
    const item = Array.isArray(items.data) && items.data.length === 1 ? object(items.data[0]) : {}
    const itemId = stripeId(item.id, 'si')
    const state = live.status
    const quantity = item.quantity
    if (live.id !== subscription || object(live.metadata).designdesk_workspace !== workspace ||
      !customer || customer !== suppliedCustomer || (current.customer && current.customer !== customer) ||
      typeof state !== 'string' || !['incomplete', 'incomplete_expired', 'trialing', 'active', 'past_due', 'canceled', 'unpaid', 'paused'].includes(state)) {
      throw providerError()
    }
    // An out-of-policy price or quantity suspends growth until the provider plan is corrected.
    const validPlan = itemId && object(item.price).id === config.price && typeof quantity === 'number' &&
      Number.isInteger(quantity) && quantity >= 1 && quantity <= maxWorkspaceSeats && items.has_more === false
    writeTransaction(database, () => {
      if (received() || !row(workspace)) return
      const result = database.prepare(`
        UPDATE workspace_billing SET subscription = ?, subscription_item = ?, customer = ?, state = ?, seats = ?,
          revision = revision + 1 WHERE workspace_id = ? AND revision = ?
      `).run(subscription, itemId ?? null, customer, validPlan ? state : 'plan_mismatch', validPlan ? quantity as number : 0,
        workspace, current.revision)
      if (!result.changes) throw new RequestError(503, 'STRIPE_RECONCILE_RETRY', 'Billing changed during reconciliation. Retry this event.')
      if (checkoutEvent) clearCheckout(workspace, key!)
      if (validPlan && billableStates.some(value => value === state)) {
        const verified = database.prepare(`
          SELECT a.id, a.email FROM workspace_invitations AS i JOIN accounts AS a ON a.email = i.email
          LEFT JOIN pending_email_verification AS p ON p.account_id = a.id
          WHERE i.workspace_id = ? AND p.account_id IS NULL ORDER BY i.email
        `).all(workspace) as { id: string, email: string }[]
        for (const account of verified) applyVerifiedWorkspaceInvites(database, account.id, account.email)
      }
      database.prepare('INSERT INTO stripe_billing_receipts (event_id, workspace_id, received_at) VALUES (?, ?, ?)')
        .run(id, workspace, now())
      database.prepare('DELETE FROM stripe_billing_receipts WHERE received_at < ?').run(now() - 31 * 86_400_000)
    })
    return { received: true }
  }

  return { summary, begin, accept }
}

export type WorkspaceBillingSummary = NonNullable<ReturnType<ReturnType<typeof createWorkspaceBilling>['summary']>>
