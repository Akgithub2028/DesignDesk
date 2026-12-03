import { createHash, randomBytes, randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { RequestError } from './http.js'

export type MemberRole = 'view' | 'comment' | 'edit'
export type CanvasRole = 'owner' | MemberRole
export type Canvas = { id: string, title: string, updated_at: number, role: CanvasRole }
export type CanvasMember = { id: string, name: string, email: string, role: MemberRole }
export type Page = { id: string, title: string }

function isMemberRole(value: unknown): value is MemberRole {
  return value === 'view' || value === 'comment' || value === 'edit'
}

function shareDigest(token: string) {
  return createHash('sha256').update(token).digest('hex')
}

export function createCanvases(database: DatabaseSync) {
  const accessibleCanvases = `
    SELECT c.id, c.title, c.updated_at, CASE WHEN c.owner_id = ? THEN 'owner' ELSE m.role END AS role
    FROM canvases AS c LEFT JOIN canvas_members AS m ON m.canvas_id = c.id AND m.account_id = ?
    WHERE (c.owner_id = ? OR m.role IS NOT NULL)
  `

  function get(accountId: string, id: string) {
    const canvas = database.prepare(accessibleCanvases + ' AND c.id = ?')
      .get(accountId, accountId, accountId, id) as Canvas | undefined
    if (!canvas) throw new RequestError(404, 'NOT_FOUND', 'This canvas is unavailable.')
    const pages = database.prepare('SELECT id, title FROM pages WHERE canvas_id = ? ORDER BY position')
      .all(id) as Page[]
    return { ...canvas, pages }
  }

  function requireOwner(accountId: string, canvasId: string) {
    const canvas = get(accountId, canvasId)
    if (canvas.role !== 'owner') {
      throw new RequestError(403, 'CANVAS_MANAGE_REQUIRED', 'Only the canvas owner can manage access.')
    }
  }

  function listMembers(accountId: string, canvasId: string) {
    requireOwner(accountId, canvasId)
    return database.prepare(`
      SELECT a.id, a.name, a.email, m.role FROM canvas_members AS m
      JOIN accounts AS a ON a.id = m.account_id
      WHERE m.canvas_id = ? ORDER BY a.email
    `).all(canvasId) as CanvasMember[]
  }

  function getShareRole(accountId: string, canvasId: string) {
    requireOwner(accountId, canvasId)
    const link = database.prepare('SELECT role FROM canvas_share_links WHERE canvas_id = ?')
      .get(canvasId) as { role: MemberRole } | undefined
    return link?.role ?? null
  }

  function getShared(token: string, accountId: string | undefined) {
    const canvas = database.prepare(`
      SELECT c.id, c.title, c.updated_at,
        CASE WHEN ? IS NULL THEN 'view'
             WHEN c.owner_id = ? THEN 'owner'
             ELSE coalesce(m.role, l.role) END AS role
      FROM canvas_share_links AS l JOIN canvases AS c ON c.id = l.canvas_id
      LEFT JOIN canvas_members AS m ON m.canvas_id = c.id AND m.account_id = ?
      WHERE l.token_digest = ?
    `).get(accountId ?? null, accountId ?? null, accountId ?? null, shareDigest(token)) as Canvas | undefined
    if (!canvas) throw new RequestError(404, 'SHARE_UNAVAILABLE', 'This canvas link is unavailable.')
    const pages = database.prepare('SELECT id, title FROM pages WHERE canvas_id = ? ORDER BY position')
      .all(canvas.id) as Page[]
    return { ...canvas, pages }
  }

  function title(value: unknown) {
    const clean = typeof value === 'string' ? value.trim() : ''
    if (!clean || clean.length > 120) throw new RequestError(422, 'INVALID_TITLE', 'Enter a title of 1–120 characters.')
    return clean
  }

  return {
    list(accountId: string, query: string) {
      if (query.length > 120) throw new RequestError(422, 'INVALID_QUERY', 'Enter a shorter search term.')
      return database.prepare(accessibleCanvases + `
        AND instr(lower(c.title), lower(?)) > 0
        ORDER BY c.updated_at DESC, c.id LIMIT 100
      `).all(accountId, accountId, accountId, query) as Canvas[]
    },
    get,
    listMembers,
    getShareRole,
    getShared,
    changeShare(accountId: string, canvasId: string, fields: Record<string, unknown>) {
      database.exec('BEGIN IMMEDIATE')
      try {
        requireOwner(accountId, canvasId)
        if (fields.action === 'revoke') {
          database.prepare('DELETE FROM canvas_share_links WHERE canvas_id = ?').run(canvasId)
          database.exec('COMMIT')
          return null
        }
        if (fields.action !== 'generate' || !isMemberRole(fields.role)) {
          throw new RequestError(422, 'INVALID_SHARE_ROLE', 'Choose a valid link role.')
        }
        const token = randomBytes(32).toString('hex')
        database.prepare(`
          INSERT INTO canvas_share_links (canvas_id, token_digest, role) VALUES (?, ?, ?)
          ON CONFLICT(canvas_id) DO UPDATE SET token_digest = excluded.token_digest, role = excluded.role
        `).run(canvasId, shareDigest(token), fields.role)
        database.exec('COMMIT')
        return { token, role: fields.role }
      } catch (error) {
        database.exec('ROLLBACK')
        throw error
      }
    },
    renameShared(token: string, accountId: string, value: unknown) {
      // Recheck the link and direct membership in the same write transaction.
      database.exec('BEGIN IMMEDIATE')
      try {
        const canvas = getShared(token, accountId)
        if (canvas.role !== 'owner' && canvas.role !== 'edit') {
          throw new RequestError(403, 'CANVAS_EDIT_REQUIRED', 'Your canvas role cannot edit the title.')
        }
        database.prepare('UPDATE canvases SET title = ?, updated_at = ? WHERE id = ?')
          .run(title(value), Date.now(), canvas.id)
        database.exec('COMMIT')
      } catch (error) {
        database.exec('ROLLBACK')
        throw error
      }
    },
    changeAccess(accountId: string, canvasId: string, fields: Record<string, unknown>) {
      database.exec('BEGIN IMMEDIATE')
      try {
        requireOwner(accountId, canvasId)
        if (fields.action === 'grant') {
          const email = typeof fields.email === 'string' ? fields.email.trim().toLowerCase() : ''
          const role = fields.role
          if (!email || email.length > 254 || !isMemberRole(role)) {
            throw new RequestError(422, 'INVALID_GRANT', 'Enter an account email and choose a role.')
          }
          const change = database.prepare(`
            INSERT INTO canvas_members (canvas_id, account_id, role)
            SELECT ?, a.id, ? FROM accounts AS a WHERE a.email = ? AND a.id <> ?
              AND NOT EXISTS (SELECT 1 FROM pending_email_verification WHERE account_id = a.id)
            ON CONFLICT(canvas_id, account_id) DO UPDATE SET role = excluded.role
          `).run(canvasId, role, email, accountId)
          if (!change.changes) {
            throw new RequestError(422, 'MEMBER_UNAVAILABLE', 'Choose an active account other than the owner.')
          }
        } else if (fields.action === 'revoke' && typeof fields.member === 'string') {
          const removed = database.prepare('DELETE FROM canvas_members WHERE canvas_id = ? AND account_id = ?')
            .run(canvasId, fields.member)
          if (!removed.changes) throw new RequestError(404, 'MEMBER_NOT_FOUND', 'This canvas grant is unavailable.')
        } else {
          throw new RequestError(422, 'INVALID_GRANT', 'Choose a valid access action.')
        }
        const members = listMembers(accountId, canvasId)
        database.exec('COMMIT')
        return members
      } catch (error) {
        database.exec('ROLLBACK')
        throw error
      }
    },
    create(owner: string, value: unknown) {
      const name = title(value)
      const id = randomUUID()
      database.exec('BEGIN IMMEDIATE')
      try {
        database.prepare('INSERT INTO canvases VALUES (?, ?, ?, ?)').run(id, owner, name, Date.now())
        database.prepare('INSERT INTO pages VALUES (?, ?, ?, 0)').run(randomUUID(), id, 'Page 1')
        database.exec('COMMIT')
      } catch (error) {
        database.exec('ROLLBACK')
        throw error
      }
      return get(owner, id)
    },
    rename(accountId: string, id: string, value: unknown) {
      const canvas = get(accountId, id)
      if (canvas.role !== 'owner' && canvas.role !== 'edit') {
        throw new RequestError(403, 'CANVAS_EDIT_REQUIRED', 'Your canvas role cannot edit the title.')
      }
      const result = database.prepare(`
        UPDATE canvases SET title = ?, updated_at = ? WHERE id = ? AND (
          owner_id = ? OR EXISTS (
            SELECT 1 FROM canvas_members WHERE canvas_id = canvases.id AND account_id = ? AND role = 'edit'
          )
        )
      `).run(title(value), Date.now(), id, accountId, accountId)
      if (!result.changes) throw new RequestError(404, 'NOT_FOUND', 'This canvas is unavailable.')
      return get(accountId, id)
    },
  }
}
