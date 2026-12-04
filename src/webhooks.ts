import { createHmac, randomUUID } from 'node:crypto'
import { request } from 'node:https'
import type { DatabaseSync } from 'node:sqlite'
import { publicLookup } from './asset-import.js'
import type { createCanvases } from './canvases.js'
import { RequestError } from './http.js'

export const webhookEvents = new Map([
  ['comment.created', 'Comment created'], ['comment.replied', 'Comment replied'], ['comment.resolved', 'Thread resolved'],
  ['frame.created', 'Frame created'], ['task.completed', 'My task completed'], ['task.failed', 'My task failed'],
])
const delays = [15_000, 60_000, 300_000]
type Subscription = {
  id: string, url: string, enabled: number, event_types: string, nonce: string, revision: number, dropped: number,
  account_id: string, canvas_id: string, grant_id: string | null,
}
type Job = Subscription & {
  delivery: string, event: string, kind: string, body: string, created_at: number, attempts: number,
}
export type DeliverWebhook = (url: URL, body: string, headers: Record<string, string>, signal: AbortSignal) => Promise<number>

const postWebhook: DeliverWebhook = (url, body, headers, signal) => new Promise((resolve, reject) => {
  const outgoing = request(url, { method: 'POST', agent: false, family: 4, lookup: publicLookup, signal, maxHeaderSize: 8192,
    headers: { ...headers, 'content-length': Buffer.byteLength(body) } }, response => {
    resolve(response.statusCode ?? 0)
    response.destroy()
  })
  outgoing.once('error', reject)
  outgoing.end(body)
})

function invalid(message: string) {
  return new RequestError(422, 'INVALID_WEBHOOK', message)
}
function missing() {
  return new RequestError(404, 'WEBHOOK_UNAVAILABLE', 'This webhook subscription is unavailable.')
}

export function createWebhooks(database: DatabaseSync, canvases: ReturnType<typeof createCanvases>, hosts: Set<string>,
  master: Buffer | undefined, now = Date.now, deliver: DeliverWebhook = postWebhook, shutdown?: AbortSignal) {
  const ready = Boolean(master && hosts.size)
  const lifecycle = new AbortController()
  const signal = shutdown ? AbortSignal.any([lifecycle.signal, shutdown]) : lifecycle.signal
  let sending = false

  function destination(value: unknown) {
    if (typeof value !== 'string' || value.length > 2048) throw invalid('Enter an approved HTTPS webhook URL.')
    let url: URL
    try {
      url = new URL(value)
    } catch {
      throw invalid('Enter an approved HTTPS webhook URL.')
    }
    if (url.protocol !== 'https:' || url.port || url.username || url.password || url.hash || !hosts.has(url.hostname)) {
      throw invalid('Enter an approved HTTPS webhook URL without credentials, a fragment or a custom port.')
    }
    return url
  }

  function signingSecret(id: string, nonce: string) {
    if (!master) throw new RequestError(503, 'WEBHOOK_DISABLED', 'Webhook signing is not configured.')
    return createHmac('sha256', master).update('DesignDesk webhook ' + id + ' ' + nonce).digest('base64url')
  }

  function subscriptions(account: string, canvas: string, grant: string | null) {
    return database.prepare(`
      SELECT * FROM webhook_subscriptions WHERE account_id = ? AND canvas_id = ? AND (? IS NULL OR grant_id = ?) ORDER BY id
    `).all(account, canvas, grant, grant) as Subscription[]
  }

  function list(account: string, canvas: string, grant: string | null = null) {
    canvases.getSummary(account, canvas)
    const history = database.prepare(`
      SELECT d.id, e.kind, d.state, d.attempts, d.status, d.error FROM webhook_deliveries d
      JOIN webhook_events e ON d.event_id = e.id WHERE d.subscription_id = ?
      ORDER BY e.created_at DESC, d.id DESC LIMIT 15
    `)
    return { enabled: ready, subscriptions: subscriptions(account, canvas, grant).map(hook => ({
      id: hook.id, url: hook.url, events: JSON.parse(hook.event_types) as string[], enabled: Boolean(hook.enabled),
      revision: hook.revision, dropped: hook.dropped, deliveries: history.all(hook.id) as
        { id: string, kind: string, state: string, attempts: number, status: number | null, error: string | null }[],
    })) }
  }

  function configuration(fields: Record<string, unknown>) {
    const events = fields.events
    if (!Array.isArray(events) || !events.length || events.length > webhookEvents.size ||
        new Set(events).size !== events.length || events.some(event => typeof event !== 'string' || !webhookEvents.has(event))) {
      throw invalid('Choose one or more supported webhook event types.')
    }
    return { url: destination(fields.url).href, events: JSON.stringify(events) }
  }

  function manage(account: string, canvas: string, fields: Record<string, unknown>, grant: string | null = null) {
    canvases.getSummary(account, canvas)
    if (!ready && fields.action !== 'remove') throw new RequestError(503, 'WEBHOOK_DISABLED', 'Webhook delivery is not configured.')
    database.exec('BEGIN IMMEDIATE')
    try {
      const existing = subscriptions(account, canvas, grant)
      let result: { id: string, secret?: string, delivery?: string }
      if (fields.action === 'create') {
        if (existing.length >= 6 || Number(database.prepare(
          'SELECT count(*) AS total FROM webhook_subscriptions WHERE account_id = ?',
        ).get(account)?.total) >= 24) throw invalid('Remove a subscription before creating another.')
        const config = configuration(fields)
        const id = randomUUID(), nonce = randomUUID()
        database.prepare(`
          INSERT INTO webhook_subscriptions (id, account_id, canvas_id, grant_id, url, event_types, nonce) VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(id, account, canvas, grant, config.url, config.events, nonce)
        result = { id, secret: signingSecret(id, nonce) }
      } else {
        const hook = existing.find(item => item.id === fields.id)
        if (!hook) throw missing()
        if (fields.action !== 'test' && String(fields.revision) !== String(hook.revision)) {
          throw new RequestError(409, 'WEBHOOK_STALE', 'This webhook changed. Reload it before editing.')
        }
        result = { id: hook.id }
        switch (fields.action) {
          case 'test': {
            if (!hook.enabled) throw invalid('Enable the subscription before sending a test.')
            if (Number(database.prepare(`
              SELECT count(*) AS total FROM webhook_deliveries WHERE subscription_id = ?
              AND state IN ('queued', 'retrying', 'delivering')
            `).get(hook.id)?.total) >= 50) throw invalid('Wait for queued webhook deliveries before testing.')
            const event = randomUUID(), delivery = randomUUID()
            database.prepare("INSERT INTO webhook_events VALUES (?, ?, ?, 'test', '{}', ?)").run(event, canvas, account, now())
            database.prepare('INSERT INTO webhook_deliveries (id, event_id, subscription_id) VALUES (?, ?, ?)').run(delivery, event, hook.id)
            result.delivery = delivery
            break
          }
          case 'update': {
            const config = configuration(fields)
            const enabled = fields.enabled === true || fields.enabled === 'on'
            database.prepare('UPDATE webhook_subscriptions SET url = ?, event_types = ?, enabled = ?, revision = revision + 1 WHERE id = ?')
              .run(config.url, config.events, Number(enabled), hook.id)
            if (!enabled || config.url !== hook.url) {
              database.prepare(`
                UPDATE webhook_deliveries SET state = 'cancelled', error = 'The subscription changed.' WHERE subscription_id = ?
                AND state IN ('queued', 'retrying', 'delivering')
              `).run(hook.id)
            }
            break
          }
          case 'rotate': {
            const nonce = randomUUID()
            database.prepare('UPDATE webhook_subscriptions SET nonce = ?, revision = revision + 1 WHERE id = ?').run(nonce, hook.id)
            result.secret = signingSecret(hook.id, nonce)
            break
          }
          case 'remove':
            database.prepare('DELETE FROM webhook_subscriptions WHERE id = ?').run(hook.id)
            break
          default:
            throw invalid('Choose a webhook subscription action.')
        }
      }
      database.exec('COMMIT')
      return result
    } catch (error) {
      database.exec('ROLLBACK')
      throw error
    }
  }

  function claim(time: number) {
    database.prepare(`
      UPDATE webhook_deliveries SET state = 'failed', error = 'Final delivery outcome was unconfirmed.'
      WHERE state = 'delivering' AND due_at <= ? AND attempts >= 4
    `).run(time)
    const claimed = database.prepare(`
      UPDATE webhook_deliveries SET state = 'delivering', attempts = attempts + 1, due_at = ?
      WHERE id = (SELECT id FROM webhook_deliveries WHERE state IN ('queued', 'retrying', 'delivering')
        AND due_at <= ? ORDER BY due_at, rowid LIMIT 1) RETURNING id
    `).get(time + 30_000, time)
    if (!claimed) return
    return database.prepare(`
      SELECT s.*, d.id AS delivery, d.attempts, e.id AS event, e.kind, e.body, e.created_at FROM webhook_deliveries d
      JOIN webhook_subscriptions s ON s.id = d.subscription_id JOIN webhook_events e ON e.id = d.event_id WHERE d.id = ?
    `).get(String(claimed.id)) as Job | undefined
  }

  function complete(job: Job, state: string, status: number | null, error: string | null, due = 0) {
    database.prepare(`
      UPDATE webhook_deliveries SET state = ?, status = ?, error = ?, due_at = ?
      WHERE id = ? AND state = 'delivering' AND attempts = ?
    `).run(state, status, error, due, job.delivery, job.attempts)
  }

  async function flush() {
    if (sending || !ready || signal.aborted) return
    const job = claim(now())
    if (!job) return
    sending = true
    try {
      let url
      const data = JSON.parse(job.body) as { frame?: string }
      try {
        const canvas = canvases.getSummary(job.account_id, job.canvas_id)
        if (!job.enabled || (job.kind !== 'test' && !(JSON.parse(job.event_types) as string[]).includes(job.kind))) throw missing()
        if (job.grant_id && (!database.prepare(`
          SELECT 1 FROM agent_grants WHERE id = ? AND account_id = ? AND canvas_id = ? AND allow_webhooks = 1 AND expires_at > ?
        `).get(job.grant_id, job.account_id, job.canvas_id, now()) || (canvas.role !== 'owner' && canvas.role !== 'edit'))) throw missing()
        if (data.frame) canvases.frame(job.account_id, job.canvas_id, data.frame)
        url = destination(job.url)
      } catch (error) {
        if (!(error instanceof RequestError)) throw error
        complete(job, 'cancelled', null, 'The subscription, event access or destination is no longer available.')
        return
      }
      const body = JSON.stringify({ id: job.event, delivery: job.delivery, type: job.kind, canvas: job.canvas_id, at: job.created_at, data })
      const timestamp = String(Math.floor(now() / 1_000))
      const signature = createHmac('sha256', signingSecret(job.id, job.nonce)).update(timestamp + '.' + body).digest('hex')
      let status: number | null = null
      try {
        status = await deliver(url, body, { 'content-type': 'application/json', 'x-designdesk-event': job.event,
          'x-designdesk-delivery': job.delivery, 'x-designdesk-timestamp': timestamp, 'x-designdesk-signature': 'sha256=' + signature },
        AbortSignal.any([signal, AbortSignal.timeout(5000)]))
      } catch {
        // An ambiguous transport failure can be retried with the same delivery ID.
      }
      if (signal.aborted) return
      if (status !== null && status >= 200 && status < 300) {
        complete(job, 'delivered', status, null)
      } else {
        const retry = delays[job.attempts - 1]
        const detail = status === null ? 'The approved destination did not respond.' : 'The destination rejected the delivery.'
        if (retry !== undefined && (status === null || status === 429 || status >= 500)) {
          complete(job, 'retrying', status, detail, now() + retry)
        } else {
          complete(job, 'failed', status, detail)
        }
      }
    } finally {
      sending = false
      if (!signal.aborted) {
        database.prepare(`
          DELETE FROM webhook_deliveries WHERE id IN (
            SELECT d.id FROM webhook_deliveries d JOIN webhook_events e ON d.event_id = e.id
            WHERE d.subscription_id = ? AND d.state IN ('delivered', 'failed', 'cancelled')
            ORDER BY e.created_at DESC, d.id DESC LIMIT -1 OFFSET 40
          )
        `).run(job.id)
        database.exec('DELETE FROM webhook_events WHERE NOT EXISTS (SELECT 1 FROM webhook_deliveries WHERE event_id = webhook_events.id)')
      }
    }
  }

  return { enabled: ready, list, manage, flush, stop: () => lifecycle.abort() }
}
