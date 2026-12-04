import { createCipheriv, createDecipheriv, createHmac, randomBytes, randomUUID } from 'node:crypto'
import { request } from 'node:https'
import type { DatabaseSync } from 'node:sqlite'
import { publicLookup } from './asset-import.js'
import type { createCanvases } from './canvases.js'
import { RequestError } from './http.js'

export const webhookEvents = ['comment.created', 'comment.replied', 'comment.resolved', 'frame.created', 'task.completed', 'task.failed']
type Access = { canvas: string, account: string, grant?: string }
type Subscription = { id: string, canvas_id: string, account_id: string, grant_id: string | null, target: string,
  events: string, secret: Uint8Array, enabled: number, dropped: number }
type Delivery = { id: string, subscription_id: string, event_id: string, event: string, resource_id: string,
  occurred_at: number, attempts: number }
export type WebhookSend = (url: URL, body: string, headers: Record<string, string>, signal: AbortSignal) => Promise<number>

const deliverHttps: WebhookSend = (url, body, headers, signal) => new Promise((resolve, reject) => {
  const outgoing = request(url, { method: 'POST', agent: false, family: 4, lookup: publicLookup, signal,
    maxHeaderSize: 8192, headers: { ...headers, 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(body)) },
  }, incoming => {
    const status = incoming.statusCode ?? 0
    incoming.destroy()
    resolve(status)
  })
  outgoing.on('error', reject)
  outgoing.end(body)
})

function invalid(message: string): never {
  throw new RequestError(422, 'INVALID_WEBHOOK', message)
}

export function createWebhooks(database: DatabaseSync, canvases: ReturnType<typeof createCanvases>,
  config: { webhookHosts: Set<string>, webhookKey?: Buffer, agentOAuthClients: ReadonlyMap<string, unknown> },
  options: { send?: WebhookSend, now?: () => number, shutdown?: AbortSignal } = {}) {
  const { webhookHosts: hosts, webhookKey: root } = config
  const now = options.now ?? Date.now
  const send = options.send ?? deliverHttps
  const shutdown = new AbortController()
  const shutdownSignal = options.shutdown ? AbortSignal.any([shutdown.signal, options.shutdown]) : shutdown.signal
  let active = false
  const enabled = Boolean(root && hosts.size)

  function ensureAccess(access: Access) {
    const canvas = canvases.getSummary(access.account, access.canvas)
    if (!access.grant && canvas.role === 'owner') return
    if (access.grant && (canvas.role === 'edit' || canvas.role === 'owner')) {
      const key = database.prepare(`SELECT r.client_id FROM agent_grants g
        LEFT JOIN agent_oauth_refresh r ON r.grant_id = g.id
        WHERE g.id = ? AND g.account_id = ? AND g.canvas_id = ? AND g.scope = 'edit'
          AND g.expires_at > ? AND g.allow_tasks = 0 AND g.allow_intake = 0`)
        .get(access.grant, access.account, access.canvas, now())
      if (key && (key.client_id === null || config.agentOAuthClients.has(String(key.client_id)))) return
    }
    throw new RequestError(403, 'WEBHOOK_ACCESS_REQUIRED', 'A canvas owner or active scoped edit connection is required.')
  }

  function destination(value: unknown) {
    let url
    try {
      if (typeof value !== 'string' || value.length > 2048) return invalid('Enter an approved HTTPS webhook endpoint.')
      url = new URL(value)
    } catch {
      return invalid('Enter an approved HTTPS webhook endpoint.')
    }
    if (url.protocol !== 'https:' || url.port || url.username || url.password || url.hash || url.search || !hosts.has(url.hostname)) {
      return invalid('Use an approved HTTPS webhook host without credentials, ports, query strings or fragments.')
    }
    return url
  }

  function newSecret(id: string) {
    const secret = randomBytes(32).toString('hex')
    const nonce = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', root!, nonce).setAAD(Buffer.from(id))
    const ciphertext = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()])
    return { secret, encrypted: Buffer.concat([nonce, cipher.getAuthTag(), ciphertext]) }
  }

  function signingSecret(subscription: Subscription) {
    const blob = Buffer.from(subscription.secret)
    const decipher = createDecipheriv('aes-256-gcm', root!, blob.subarray(0, 12)).setAAD(Buffer.from(subscription.id))
    decipher.setAuthTag(blob.subarray(12, 28))
    return Buffer.concat([decipher.update(blob.subarray(28)), decipher.final()])
  }

  function selectedEvents(input: unknown) {
    const requested = Array.isArray(input) ? input : typeof input === 'string' ? input.split(',').map(value => value.trim()) : []
    if (!requested.length || requested.length > webhookEvents.length || new Set(requested).size !== requested.length ||
        requested.some(value => typeof value !== 'string' || !webhookEvents.includes(value))) {
      return invalid('Choose one or more supported webhook events.')
    }
    return JSON.stringify(requested)
  }

  function list(access: Access) {
    ensureAccess(access)
    const subscriptions = database.prepare(`SELECT id, target, events, enabled, dropped FROM webhook_subscriptions
      WHERE canvas_id = ? AND account_id = ? AND grant_id IS ? ORDER BY id`).all(access.canvas, access.account, access.grant ?? null)
    const recent = database.prepare(`SELECT event_id, event, attempts, state, detail FROM webhook_deliveries
      WHERE subscription_id = ? ORDER BY occurred_at DESC, id LIMIT 5`)
    return subscriptions.map(item => ({ id: String(item.id), target: String(item.target),
      events: JSON.parse(String(item.events)) as string[], enabled: item.enabled === 1, dropped: Number(item.dropped),
      deliveries: recent.all(item.id as string).map(entry => ({ eventId: String(entry.event_id), event: String(entry.event),
        attempts: Number(entry.attempts), state: String(entry.state), detail: typeof entry.detail === 'string' ? entry.detail : undefined })),
    }))
  }

  function prune(id: string) {
    database.prepare(`DELETE FROM webhook_deliveries WHERE id IN (SELECT id FROM webhook_deliveries
      WHERE subscription_id = ? AND state <> 'queued' ORDER BY occurred_at DESC, id LIMIT -1 OFFSET 25)`).run(id)
  }

  function manage(access: Access, fields: Record<string, unknown>) {
    ensureAccess(access)
    if (!enabled) throw new RequestError(503, 'WEBHOOKS_DISABLED', 'Configure an approved webhook host and signing key first.')
    if (fields.action === 'create') {
      const target = destination(fields.target).href
      const events = selectedEvents(fields.events)
      const id = randomUUID()
      const { secret, encrypted } = newSecret(id)
      const changed = database.prepare(`INSERT INTO webhook_subscriptions (id, canvas_id, account_id, grant_id, target, events, secret)
        SELECT ?, ?, ?, ?, ?, ?, ? WHERE (SELECT count(*) FROM webhook_subscriptions WHERE canvas_id = ?) < 8`)
        .run(id, access.canvas, access.account, access.grant ?? null, target, events, encrypted, access.canvas)
      if (!changed.changes) throw new RequestError(429, 'WEBHOOK_CAPACITY', 'Remove an existing subscription before adding another.')
      return { id, secret }
    }
    const item = typeof fields.id === 'string' ? database.prepare(`SELECT * FROM webhook_subscriptions
      WHERE id = ? AND canvas_id = ? AND account_id = ? AND grant_id IS ?`)
      .get(fields.id, access.canvas, access.account, access.grant ?? null) as Subscription | undefined : undefined
    if (!item) throw new RequestError(404, 'WEBHOOK_UNAVAILABLE', 'This subscription is unavailable.')
    if (fields.action === 'delete') {
      database.prepare('DELETE FROM webhook_subscriptions WHERE id = ?').run(item.id)
    } else if (fields.action === 'rotate') {
      const { secret, encrypted } = newSecret(item.id)
      database.prepare('UPDATE webhook_subscriptions SET secret = ? WHERE id = ?').run(encrypted, item.id)
      return { id: item.id, secret }
    } else if (fields.action === 'update') {
      const target = fields.target === undefined ? item.target : destination(fields.target).href
      const events = fields.events === undefined ? item.events : selectedEvents(fields.events)
      if (fields.enabled !== undefined && typeof fields.enabled !== 'boolean' && fields.enabled !== 'on' && fields.enabled !== 'off') {
        return invalid('Choose whether this subscription is active or paused.')
      }
      const enabled = fields.enabled === undefined ? item.enabled : Number(fields.enabled === true || fields.enabled === 'on')
      database.exec('BEGIN IMMEDIATE')
      try {
        database.prepare('UPDATE webhook_subscriptions SET target = ?, events = ?, enabled = ? WHERE id = ?')
          .run(target, events, enabled, item.id)
        database.prepare(`UPDATE webhook_deliveries SET state = 'cancelled', detail = 'Subscription changed'
          WHERE subscription_id = ? AND state = 'queued' AND (? = 0 OR ? <> ? OR
            (event <> 'webhook.test' AND NOT EXISTS (SELECT 1 FROM json_each(?) WHERE value = webhook_deliveries.event)))`)
          .run(item.id, enabled, target, item.target, events)
        prune(item.id)
        database.exec('COMMIT')
      } catch (failure) {
        database.exec('ROLLBACK')
        throw failure
      }
    } else if (fields.action === 'test' && item.enabled) {
      destination(item.target)
      const eventId = randomUUID(), timestamp = now()
      const inserted = database.prepare(`INSERT INTO webhook_deliveries (id, event_id, subscription_id, event, resource_id, occurred_at, available_at)
        SELECT ?, ?, ?, 'webhook.test', ?, ?, ? WHERE
        (SELECT count(*) FROM webhook_deliveries WHERE subscription_id = ? AND state = 'queued') < 64`)
        .run(randomUUID(), eventId, item.id, item.id, timestamp, timestamp, item.id)
      if (!inserted.changes) throw new RequestError(429, 'WEBHOOK_DELIVERY_LIMIT', 'Wait for pending deliveries before sending a test.')
      return { id: item.id, eventId }
    } else return invalid('Choose an action for this subscription.')
    return { id: item.id }
  }

  async function tick() {
    if (!enabled || active || shutdownSignal.aborted) return
    const time = now()
    // A retryable lease survives a worker restart. The event and delivery IDs stay fixed.
    const queued = database.prepare(`UPDATE webhook_deliveries SET attempts = attempts + 1, available_at = ?
      WHERE id = (SELECT id FROM webhook_deliveries WHERE state = 'queued' AND available_at <= ? ORDER BY available_at, id LIMIT 1)
      RETURNING *`).get(time + 15_000, time) as Delivery | undefined
    if (!queued) return
    const item = database.prepare('SELECT * FROM webhook_subscriptions WHERE id = ?').get(queued.subscription_id) as Subscription | undefined
    if (!item) return
    const finish = (state: string, detail: string | null, availableAt = time) => {
      database.prepare("UPDATE webhook_deliveries SET state = ?, detail = ?, available_at = ? WHERE id = ? AND state = 'queued'")
        .run(state, detail, availableAt, queued.id)
      prune(item.id)
    }
    active = true
    try {
      let target
      try {
        if (!item.enabled) throw new Error('Subscription disabled')
        ensureAccess({ account: item.account_id, canvas: item.canvas_id, grant: item.grant_id ?? undefined })
        target = destination(item.target)
      } catch {
        finish('cancelled', 'Access or destination unavailable')
        return
      }
      if (queued.attempts > 4) {
        finish('failed', 'Retry limit reached')
        return
      }
      let secret
      try { secret = signingSecret(item) } catch {
        finish('failed', 'Signing key unavailable')
        return
      }
      const timestamp = String(Math.floor(time / 1000))
      const body = JSON.stringify({ id: queued.event_id, type: queued.event, canvas: item.canvas_id,
        resource: queued.resource_id, occurredAt: queued.occurred_at })
      const signature = createHmac('sha256', secret).update(timestamp + '.' + body).digest('hex')
      let detail = 'Destination unreachable'
      try {
        const status = await send(target, body, { 'x-designdesk-event-id': queued.event_id, 'x-designdesk-delivery-id': queued.id,
          'x-designdesk-timestamp': timestamp, 'x-designdesk-signature': 'sha256=' + signature },
        AbortSignal.any([shutdownSignal, AbortSignal.timeout(8000)]))
        if (shutdownSignal.aborted) return
        if (status >= 200 && status < 300) {
          finish('delivered', null)
          return
        }
        detail = 'HTTP ' + status
      } catch {
        if (shutdownSignal.aborted) return
      }
      const retry = queued.attempts < 4
      finish(retry ? 'queued' : 'failed', detail, now() + 30_000 * 2 ** (queued.attempts - 1))
    } finally {
      active = false
    }
  }

  return { enabled, list, manage, tick, stop: () => shutdown.abort() }
}
