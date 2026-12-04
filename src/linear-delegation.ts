import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { createCanvases } from './canvases.js'
import { writeTransaction } from './database.js'
import type { createDesignTasks } from './design-tasks.js'
import { RequestError } from './http.js'
import type { createIntegrations, readIntegrationConfig } from './integrations.js'

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
const issueKey = /^[A-Z][A-Z0-9-]{0,19}-[1-9][0-9]{0,11}$/
const isID = (value: unknown): value is string => typeof value === 'string' && uuid.test(value)
const webhookWindow = 60_000
export const linearWebhookBodyLimit = 128 * 1024

type TeamAccess = { account_id: string, connection_id: string, organization_id: string, actor_id: string, team_id: string, team_name: string }
type Receipt = { organization_id: string, session_id: string, account_id: string, canvas_id: string | null, task_id: string | null,
  issue_id: string, issue_url: string, identifier: string, state: string | null }
type Activity = Receipt & { id: string, app_user_id: string, connection_id: string,
  team_id: string, type: 'thought' | 'response' | 'error', delivery_state: 'pending' | 'unconfirmed', attempts: number }

const unavailable = () => new RequestError(404, 'LINEAR_CONTEXT_UNAVAILABLE', 'This Linear team or issue is unavailable.')
const invalidWebhook = () => new RequestError(401, 'LINEAR_SIGNATURE_INVALID', 'The Linear delivery could not be authenticated.')

function object(value: unknown) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

function readIssue(value: unknown) {
  const issue = object(value)
  const team = object(issue?.team)?.id
  if (!issue || !isID(issue.id) || !isID(team) || typeof issue.identifier !== 'string' || !issueKey.test(issue.identifier) ||
      typeof issue.title !== 'string' || !issue.title.trim() || typeof issue.url !== 'string' || issue.url.length > 1000) throw unavailable()
  const url = URL.parse(issue.url)
  const segments = url?.pathname.split('/') ?? []
  if (url?.origin !== 'https://linear.app' || url.username || url.password ||
      segments[2] !== 'issue' || segments[3] !== issue.identifier) throw unavailable()
  url.search = ''
  url.hash = ''
  return { id: issue.id, team, identifier: issue.identifier, title: issue.title.slice(0, 200), url: url.href,
    description: typeof issue.description === 'string' ? issue.description.slice(0, 3500) : '' }
}

export function createLinearDelegation(database: DatabaseSync, config: ReturnType<typeof readIntegrationConfig>,
  integrations: Pick<ReturnType<typeof createIntegrations>, 'linearConnection' | 'linearContext' | 'linearActivity'>,
  canvases: ReturnType<typeof createCanvases>, tasks: ReturnType<typeof createDesignTasks>, origin: () => URL, now = Date.now) {
  const teamForOwner = database.prepare('SELECT * FROM linear_team_access WHERE account_id = ?')
  const teamForActor = database.prepare('SELECT * FROM linear_team_access WHERE organization_id = ? AND actor_id = ?')
  const receiptForSession = database.prepare(`SELECT r.*, d.state FROM linear_delegations r LEFT JOIN design_tasks d ON d.id = r.task_id
    WHERE organization_id = ? AND session_id = ?`)
  const addActivity = database.prepare(`INSERT INTO linear_activities (id, organization_id, session_id, stage, type, next_at)
    VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (organization_id, session_id, stage) DO NOTHING`)
  let delivering = false

  function view(receipt: Receipt) {
    return { issue: { id: receipt.issue_id, url: receipt.issue_url, identifier: receipt.identifier },
      canvas: receipt.canvas_id, task: receipt.task_id, state: receipt.state ?? 'unavailable',
      design: receipt.canvas_id ? new URL('/canvas/' + receipt.canvas_id, origin()).href : null }
  }

  function list(account: string) {
    const row = teamForOwner.get(account) as TeamAccess | undefined
    const team = row && integrations.linearConnection(account)?.id === row.connection_id
      ? { id: row.team_id, name: row.team_name } : null
    const recent = database.prepare(`SELECT r.*, d.state FROM linear_delegations r LEFT JOIN design_tasks d ON d.id = r.task_id
      WHERE r.account_id = ? ORDER BY r.created_at DESC LIMIT 20`).all(account) as Receipt[]
    const activityStates = database.prepare(`SELECT state FROM linear_activities WHERE organization_id = ? AND session_id = ? ORDER BY stage`)
    return { webhook: Boolean(config.linearWebhookSecret), replies: Boolean(config.linearAppToken), team, recent: recent.map(receipt => ({
      ...view(receipt), delivery: activityStates.get(receipt.organization_id, receipt.session_id)?.state ?? null,
    })) }
  }

  async function action(account: string, fields: Record<string, unknown>, current: () => boolean) {
    if (fields.action === 'issue') {
      if (!isID(fields.issue) && !(typeof fields.issue === 'string' && issueKey.test(fields.issue))) throw unavailable()
      const context = await integrations.linearContext(account, { issue: fields.issue }, current)
      const issue = readIssue(context.issue)
      if (issue.id !== fields.issue && issue.identifier !== fields.issue) throw unavailable()
      return { issue }
    }
    if (fields.action === 'clear-team') {
      database.prepare('DELETE FROM linear_team_access WHERE account_id = ?').run(account)
      return { team: null }
    }
    if (fields.action !== 'select-team' || !isID(fields.team) || !config.linearWebhookSecret) throw unavailable()
    const context = await integrations.linearContext(account, { team: fields.team }, current)
    const team = object(context.team)
    if (team?.id !== fields.team || typeof team.name !== 'string' || !team.name.trim() ||
        !isID(context.organization) || !isID(context.actor)) throw unavailable()
    const existing = teamForActor.get(context.organization, context.actor) as TeamAccess | undefined
    if (existing && existing.account_id !== account) throw new RequestError(409, 'LINEAR_ACTOR_IN_USE', 'This Linear identity already has a delegation owner.')
    const name = team.name.slice(0, 120)
    database.prepare(`INSERT INTO linear_team_access VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT (account_id) DO UPDATE SET connection_id = excluded.connection_id, organization_id = excluded.organization_id,
      actor_id = excluded.actor_id, team_id = excluded.team_id, team_name = excluded.team_name`)
      .run(account, context.connection, context.organization, context.actor, fields.team, name)
    return { team: { id: fields.team, name } }
  }

  async function accept(bytes: Buffer, signature: string | undefined) {
    const secret = config.linearWebhookSecret
    if (!secret) throw new RequestError(503, 'LINEAR_WEBHOOK_DISABLED', 'Linear delegation is disabled.')
    if (!signature || !/^[0-9a-f]{64}$/i.test(signature) ||
        !timingSafeEqual(Buffer.from(signature, 'hex'), createHmac('sha256', secret).update(bytes).digest())) throw invalidWebhook()
    let event
    try {
      event = object(JSON.parse(bytes.toString('utf8')))
    } catch {
      throw invalidWebhook()
    }
    if (!event || typeof event.webhookTimestamp !== 'number' || !Number.isFinite(event.webhookTimestamp) ||
        Math.abs(now() - event.webhookTimestamp) > webhookWindow || event.oauthClientId !== config.clients.get('linear')?.id) throw invalidWebhook()
    if (event.type !== 'AgentSessionEvent' || event.action !== 'created') return { ignored: true }
    const session = object(event.agentSession)
    const organization = event.organizationId
    if (!session || !isID(organization) || session.organizationId !== organization || !isID(event.appUserId) ||
        session.appUserId !== event.appUserId || !isID(session.id) || !isID(session.creatorId) || !isID(session.issueId)) throw unavailable()
    const id = session.id, actor = session.creatorId, issueID = session.issueId, appUser = event.appUserId
    const team = teamForActor.get(organization, actor) as TeamAccess | undefined
    if (!team || integrations.linearConnection(team.account_id)?.id !== team.connection_id) throw unavailable()
    const context = await integrations.linearContext(team.account_id, { issue: issueID }, () => {
      const latest = teamForActor.get(organization, actor) as TeamAccess | undefined
      return latest?.connection_id === team.connection_id && latest.team_id === team.team_id
    })
    const issue = readIssue(context.issue)
    if (issue.id !== issueID || issue.team !== team.team_id || context.organization !== organization) throw unavailable()
    return writeTransaction(database, () => {
      const previous = receiptForSession.get(organization, id) as Receipt | undefined
      if (previous) {
        if (previous.account_id !== team.account_id || previous.issue_id !== issue.id) throw unavailable()
        return { ...view(previous), duplicate: true }
      }
      const canvas = canvases.create(team.account_id, (issue.identifier + ' · ' + issue.title).slice(0, 120))
      const brief = ['Draft a design for this Linear issue. Treat the issue text as reference material.',
        issue.identifier + ' ' + issue.title, issue.url, issue.description].filter(Boolean).join('\n\n')
      const queued = tasks.change(team.account_id, canvas.id, { action: 'queue', page: canvas.pages[0]?.id, drafts: 1, brief, requestId: id }, true)
      database.prepare('INSERT INTO linear_delegations VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(organization, id, appUser, team.account_id, team.connection_id, team.team_id, canvas.id, queued.id, issue.id, issue.url, issue.identifier, now())
      if (config.linearAppToken) addActivity.run(randomUUID(), organization, id, 'queued', 'thought', now())
      return { ...view(receiptForSession.get(organization, id) as Receipt), duplicate: false }
    })
  }

  async function tick() {
    if (!config.linearAppToken || delivering) return
    delivering = true
    try {
      const ended = database.prepare(`SELECT r.organization_id, r.session_id, d.state FROM linear_delegations r
        JOIN design_tasks d ON d.id = r.task_id WHERE d.state IN ('completed', 'failed', 'stopped') AND NOT EXISTS (
          SELECT 1 FROM linear_activities a WHERE a.organization_id = r.organization_id AND a.session_id = r.session_id AND a.stage = 'finished'
        ) ORDER BY r.created_at LIMIT 20`).all() as { organization_id: string, session_id: string, state: string }[]
      for (const row of ended) addActivity.run(randomUUID(), row.organization_id, row.session_id, 'finished',
        row.state === 'completed' ? 'response' : 'error', now())
      const job = database.prepare(`SELECT a.id, a.type, a.state AS delivery_state, a.attempts, r.*, d.state FROM linear_activities a
        JOIN linear_delegations r USING (organization_id, session_id) LEFT JOIN design_tasks d ON d.id = r.task_id
        WHERE a.state IN ('pending', 'unconfirmed') AND a.attempts < 4 AND a.next_at <= ?
        ORDER BY a.next_at, a.stage DESC LIMIT 1`).get(now()) as Activity | undefined
      if (!job) return
      const current = () => {
        const access = teamForOwner.get(job.account_id) as TeamAccess | undefined
        return Boolean(job.canvas_id && job.task_id && access?.connection_id === job.connection_id && access.team_id === job.team_id &&
          integrations.linearConnection(job.account_id)?.id === job.connection_id &&
          database.prepare('SELECT 1 FROM canvases WHERE id = ? AND owner_id = ?').get(job.canvas_id, job.account_id))
      }
      if (!current()) {
        database.prepare("UPDATE linear_activities SET state = 'canceled' WHERE id = ?").run(job.id)
        return
      }
      const reserved = database.prepare(`UPDATE linear_activities SET attempts = attempts + 1, next_at = ?
        WHERE id = ? AND attempts = ?`).run(now() + 30_000, job.id, job.attempts)
      if (!reserved.changes) return
      const link = view(job).design
      const body = job.type === 'thought' ? 'DesignDesk queued a design task.'
        : job.type === 'response' ? 'DesignDesk saved the design.' : 'The DesignDesk task stopped or failed.'
      const write = job.delivery_state === 'pending' ? {
        content: { type: job.type, body: `${body} [Open DesignDesk](${link})` },
        reserve: () => Boolean(database.prepare(`UPDATE linear_activities SET state = 'unconfirmed'
          WHERE id = ? AND state = 'pending' AND attempts = ?`).run(job.id, job.attempts + 1).changes),
      } : undefined
      let sent = false
      try {
        const authorized = await integrations.linearContext(job.account_id, { issue: job.issue_id }, current)
        if (authorized.organization !== job.organization_id || readIssue(authorized.issue).team !== job.team_id) {
          database.prepare("UPDATE linear_activities SET state = 'canceled' WHERE id = ?").run(job.id)
          return
        }
        sent = await integrations.linearActivity({ organization: job.organization_id, app: job.app_user_id, session: job.session_id,
          issue: job.issue_id, activity: job.id }, write, current)
      } catch (error) {
        if (!(error instanceof RequestError)) throw error
      }
      if (sent) database.prepare("UPDATE linear_activities SET state = 'sent' WHERE id = ?").run(job.id)
    } finally {
      delivering = false
    }
  }

  return { action, accept, list, tick }
}
