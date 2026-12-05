import { createHash, randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { writeTransaction } from './database.js'
import { RequestError } from './http.js'
import { requireWorkspaceGrowth } from './workspace-entitlements.js'
import type { Frame } from './frames.js'

const supportLifetime = 15 * 60_000
const idPattern = /^[a-f0-9-]{36}$/
const pageSize = 25
const digest = (token: string) => createHash('sha256').update(token).digest('hex')

type Support = { canvas: string, title: string, expires: number }
type Named = { id: string, name: string }
type AdminUser = Named & { email: string, verified: number }
type AdminCanvas = { id: string, title: string, workspace: string | null }
type Feedback = { id: string, category: string, body: string, created_at: number }
type Audit = { action: string, actor: string, target: string, detail: string, created_at: number }

function requiredId(value: unknown) {
  if (typeof value !== 'string' || !idPattern.test(value)) throw new RequestError(422, 'ADMIN_ID_REQUIRED', 'Choose a valid record.')
  return value
}

export function createInstanceAdmin(database: DatabaseSync, allowedEmails: ReadonlySet<string>, now = Date.now) {
  function allowed(actor: string | undefined) {
    if (!actor || !allowedEmails.size) return false
    const record = database.prepare(`
      SELECT email FROM accounts WHERE id = ? AND email_verified_at IS NOT NULL
    `).get(actor)
    return typeof record?.email === 'string' && allowedEmails.has(record.email)
  }

  function requireAdmin(actor: string | undefined) {
    if (!actor || !allowed(actor)) throw new RequestError(404, 'ADMIN_UNAVAILABLE', 'This administration page is unavailable.')
    return actor
  }

  function audit(actor: string, action: string, target: string, detail: string) {
    database.prepare('INSERT INTO instance_audit (id, actor, action, target, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(randomUUID(), actor, action, target, detail, now())
  }

  function support(token: string | undefined) {
    if (!token) return undefined
    return database.prepare(`
      SELECT c.id AS canvas, c.title, s.expires_at AS expires
      FROM instance_support AS s JOIN canvases AS c ON c.id = s.canvas_id
      JOIN sessions AS login ON login.token_digest = s.session_digest
      WHERE s.session_digest = ? AND s.expires_at > ? AND login.expires_at > ?
    `).get(digest(token), now(), now()) as Support | undefined
  }

  return {
    allowed,
    requireAdmin,
    audit,
    support,
    overview(query: string | null, page: string | null) {
      const search = (query ?? '').trim().slice(0, 120)
      const pageNumber = page && /^\d{1,4}$/.test(page) ? Math.max(1, Number(page)) : 1
      const params = { search, limit: pageSize + 1, offset: (pageNumber - 1) * pageSize }
      const people = database.prepare(`
        SELECT id, name, email, email_verified_at IS NOT NULL AS verified FROM accounts
        WHERE instr(lower(name), lower(@search)) > 0 OR instr(lower(email), lower(@search)) > 0
        ORDER BY id LIMIT @limit OFFSET @offset
      `).all(params) as AdminUser[]
      const canvases = database.prepare(`
        SELECT c.id, c.title, w.name AS workspace FROM canvases AS c LEFT JOIN workspaces AS w ON w.id = c.workspace_id
        WHERE instr(lower(c.title), lower(@search)) > 0 OR c.id = @search
        ORDER BY c.id LIMIT @limit OFFSET @offset
      `).all(params) as AdminCanvas[]
      const workspaces = database.prepare(`
        SELECT id, name FROM workspaces WHERE instr(lower(name), lower(@search)) > 0 OR id = @search
        ORDER BY id LIMIT @limit OFFSET @offset
      `).all(params) as Named[]
      const feedback = database.prepare(`
        SELECT request_id AS id, category, body, created_at FROM product_feedback
        WHERE instr(lower(category), lower(@search)) > 0 OR instr(lower(body), lower(@search)) > 0
        ORDER BY created_at DESC, account_id, request_id LIMIT @limit OFFSET @offset
      `).all(params) as Feedback[]
      const actions = database.prepare(`
        SELECT action, actor, target, detail, created_at FROM instance_audit
        ORDER BY created_at DESC, id LIMIT ? OFFSET ?
      `).all(params.limit, params.offset) as Audit[]
      return { search, page: pageNumber, next: pageNumber < 9999 &&
        [people, canvases, workspaces, feedback, actions].some(records => records.length > pageSize),
      people: people.slice(0, pageSize), workspaces: workspaces.slice(0, pageSize), canvases: canvases.slice(0, pageSize),
      feedback: feedback.slice(0, pageSize), actions: actions.slice(0, pageSize) }
    },
    addMember(actor: string, fields: Record<string, unknown>) {
      const workspace = requiredId(fields.workspace)
      const email = typeof fields.email === 'string' ? fields.email.trim().toLowerCase() : ''
      return writeTransaction(database, () => {
        requireAdmin(actor)
        const team = database.prepare('SELECT owner_id FROM workspaces WHERE id = ?').get(workspace)
        const member = database.prepare('SELECT id FROM accounts WHERE email = ? AND email_verified_at IS NOT NULL').get(email)
        if (!team || typeof member?.id !== 'string') {
          throw new RequestError(404, 'ADMIN_MEMBER_UNAVAILABLE', 'Choose an existing workspace and a verified account.')
        }
        if (member.id === team.owner_id || database.prepare(
          'SELECT 1 FROM workspace_members WHERE workspace_id = ? AND account_id = ?').get(workspace, member.id)) return false
        const invited = database.prepare('SELECT 1 FROM workspace_invitations WHERE workspace_id = ? AND email = ?').get(workspace, email)
        requireWorkspaceGrowth(database, workspace, invited ? 0 : 1)
        database.prepare("INSERT INTO workspace_members VALUES (?, ?, 'member')").run(workspace, member.id)
        database.prepare('DELETE FROM workspace_invitations WHERE workspace_id = ? AND email = ?').run(workspace, email)
        audit(actor, 'workspace_member_added', workspace, member.id)
        return true
      })
    },
    beginSupport(actor: string, token: string, fields: Record<string, unknown>) {
      const canvas = requiredId(fields.canvas)
      const reason = typeof fields.reason === 'string' ? fields.reason.trim() : ''
      if (!reason || reason.length > 240) throw new RequestError(422, 'SUPPORT_REASON_REQUIRED', 'Enter a support reason of 1–240 characters.')
      return writeTransaction(database, () => {
        requireAdmin(actor)
        if (support(token)) throw new RequestError(409, 'SUPPORT_ACTIVE', 'Exit the active support view first.')
        if (!database.prepare('SELECT 1 FROM canvases WHERE id = ?').get(canvas)) {
          throw new RequestError(404, 'CANVAS_UNAVAILABLE', 'This canvas is unavailable.')
        }
        const expires = now() + supportLifetime
        database.prepare('INSERT OR REPLACE INTO instance_support VALUES (?, ?, ?)').run(digest(token), canvas, expires)
        audit(actor, 'support_started', canvas, reason)
        return expires
      })
    },
    endSupport(actor: string, token: string, session: Support) {
      writeTransaction(database, () => {
        database.prepare('DELETE FROM instance_support WHERE session_digest = ?').run(digest(token))
        audit(actor, 'support_ended', session.canvas, '')
      })
    },
    frames(canvas: string) {
      return database.prepare(`
        SELECT f.id, f.title, p.title AS page FROM frames AS f JOIN pages AS p ON p.id = f.page_id
        WHERE f.canvas_id = ? ORDER BY p.position, f.id LIMIT 100
      `).all(canvas) as { id: string, title: string, page: string }[]
    },
    frame(canvas: string, id: string | null) {
      const checkedId = requiredId(id)
      const frame = database.prepare('SELECT * FROM frames WHERE canvas_id = ? AND id = ?').get(canvas, checkedId) as Frame | undefined
      if (!frame) throw new RequestError(404, 'FRAME_UNAVAILABLE', 'This frame is unavailable.')
      return frame
    },
  }
}

export type AdminOverview = ReturnType<ReturnType<typeof createInstanceAdmin>['overview']>
