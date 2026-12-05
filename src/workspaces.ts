import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { RequestError } from './http.js'
import { writeTransaction } from './database.js'
import { billableStates, requireWorkspaceBillingClosed, requireWorkspaceGrowth } from './workspace-entitlements.js'

type TeamRole = 'admin' | 'member'
export type WorkspaceRole = 'owner' | TeamRole
export type Workspace = {
  id: string, name: string, role: WorkspaceRole, allow_links: number, library_publishers: 'managers' | 'members',
  can_publish_library: number,
}
export type WorkspaceMember = { id: string, name: string, email: string, role: TeamRole }
export type WorkspaceInvite = { email: string, role: TeamRole }

export function canManageWorkspace(role: WorkspaceRole) {
  return role === 'owner' || role === 'admin'
}

export function applyVerifiedWorkspaceInvites(database: DatabaseSync, accountId: string, email: string) {
  // Called in the same transaction that accepts email proof.
  database.prepare(`
    INSERT INTO workspace_members (workspace_id, account_id, role)
    SELECT i.workspace_id, ?, i.role FROM workspace_invitations AS i
    JOIN workspaces AS w ON w.id = i.workspace_id
    LEFT JOIN workspace_billing AS b ON b.workspace_id = i.workspace_id AND b.subscription IS NOT NULL
    WHERE i.email = ? AND w.owner_id <> ?
      AND (b.workspace_id IS NULL OR (b.state IN (${billableStates.map(() => '?').join(',')})
        AND 1 + (SELECT count(*) FROM workspace_members WHERE workspace_id = i.workspace_id)
          + (SELECT count(*) FROM workspace_invitations WHERE workspace_id = i.workspace_id) <= b.seats))
    ON CONFLICT(workspace_id, account_id) DO NOTHING
  `).run(accountId, email, accountId, ...billableStates)
  database.prepare(`
    DELETE FROM workspace_invitations WHERE email = ? AND workspace_id IN (
      SELECT id FROM workspaces WHERE owner_id = ?
      UNION SELECT workspace_id FROM workspace_members WHERE account_id = ?
    )
  `).run(email, accountId, accountId)
}

export function createWorkspaces(database: DatabaseSync) {
  const permitted = `
    SELECT w.id, w.name, w.allow_links, w.library_publishers,
      CASE WHEN w.owner_id = @viewer THEN 'owner' ELSE m.role END AS role,
      CASE WHEN w.owner_id = @viewer OR m.role = 'admin' OR (m.role = 'member' AND w.library_publishers = 'members')
        THEN 1 ELSE 0 END AS can_publish_library
    FROM workspaces AS w LEFT JOIN workspace_members AS m
      ON m.workspace_id = w.id AND m.account_id = @viewer
    WHERE (w.owner_id = @viewer OR m.role IS NOT NULL)
  `

  function get(accountId: string, workspaceId: string) {
    const workspace = database.prepare(permitted + ' AND w.id = @id')
      .get({ viewer: accountId, id: workspaceId }) as Workspace | undefined
    if (!workspace) throw new RequestError(404, 'WORKSPACE_UNAVAILABLE', 'This workspace is unavailable.')
    return workspace
  }

  function requireManager(accountId: string, workspaceId: string) {
    const workspace = get(accountId, workspaceId)
    if (!canManageWorkspace(workspace.role)) {
      throw new RequestError(403, 'WORKSPACE_MANAGE_REQUIRED', 'Only workspace managers can make this change.')
    }
    return workspace
  }

  function changeMembers(manager: string, id: string, fields: Record<string, unknown>) {
    database.exec('BEGIN IMMEDIATE')
    try {
      const workspace = requireManager(manager, id)
      const email = typeof fields.email === 'string' ? fields.email.trim().toLowerCase() : ''
      if (!email || email.length > 254 || !/^[^\s@]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(email)) {
        throw new RequestError(422, 'INVALID_INVITE_EMAIL', 'Enter a valid email address.')
      }
      const existing = database.prepare(`
        SELECT a.id, m.role, w.owner_id = a.id AS owner, p.account_id IS NOT NULL AS pending
        FROM accounts AS a JOIN workspaces AS w ON w.id = ?
        LEFT JOIN workspace_members AS m ON m.workspace_id = w.id AND m.account_id = a.id
        LEFT JOIN pending_email_verification AS p ON p.account_id = a.id
        WHERE a.email = ?
      `).get(id, email) as { id: string, role: TeamRole | null, owner: number, pending: number } | undefined
      const invite = database.prepare('SELECT role FROM workspace_invitations WHERE workspace_id = ? AND email = ?')
        .get(id, email) as { role: TeamRole } | undefined
      if (existing?.owner || (workspace.role !== 'owner' &&
        (fields.role === 'admin' || existing?.role === 'admin' || invite?.role === 'admin'))) {
        throw new RequestError(403, 'WORKSPACE_ROLE_FORBIDDEN', 'Your role cannot manage this workspace member.')
      }

      if (fields.action === 'remove') {
        const member = existing ? database.prepare('DELETE FROM workspace_members WHERE workspace_id = ? AND account_id = ?')
          .run(id, existing.id).changes : 0
        const invitation = database.prepare('DELETE FROM workspace_invitations WHERE workspace_id = ? AND email = ?')
          .run(id, email).changes
        if (!member && !invitation) throw new RequestError(404, 'INVITATION_UNAVAILABLE', 'This membership or invitation is unavailable.')
      } else if (fields.action === 'invite' && (fields.role === 'member' || fields.role === 'admin')) {
        if (!existing?.role && (!invite || (existing && !existing.pending))) {
          requireWorkspaceGrowth(database, id, invite ? 0 : 1)
        }
        if (existing && !existing.pending) {
          database.prepare(`
            INSERT INTO workspace_members VALUES (?, ?, ?)
            ON CONFLICT(workspace_id, account_id) DO UPDATE SET role = excluded.role
          `).run(id, existing.id, fields.role)
          database.prepare('DELETE FROM workspace_invitations WHERE workspace_id = ? AND email = ?').run(id, email)
        } else {
          database.prepare(`
            INSERT INTO workspace_invitations VALUES (?, ?, ?)
            ON CONFLICT(workspace_id, email) DO UPDATE SET role = excluded.role
          `).run(id, email, fields.role)
        }
      } else {
        throw new RequestError(422, 'INVALID_INVITATION', 'Choose a valid invitation action and role.')
      }
      database.exec('COMMIT')
    } catch (error) {
      database.exec('ROLLBACK')
      throw error
    }
  }

  return {
    get,
    list(accountId: string) {
      return database.prepare(permitted + ' ORDER BY w.name, w.id LIMIT 100')
        .all({ viewer: accountId }) as Workspace[]
    },
    create(accountId: string, value: unknown) {
      const name = typeof value === 'string' ? value.trim() : ''
      if (!name || name.length > 120) throw new RequestError(422, 'INVALID_WORKSPACE_NAME', 'Enter a workspace name of 1–120 characters.')
      const id = randomUUID()
      database.prepare('INSERT INTO workspaces (id, owner_id, name) VALUES (?, ?, ?)').run(id, accountId, name)
      return get(accountId, id)
    },
    roster(accountId: string, id: string) {
      requireManager(accountId, id)
      return {
        members: database.prepare(`
          SELECT a.id, a.name, a.email, m.role FROM workspace_members AS m
          JOIN accounts AS a ON a.id = m.account_id WHERE m.workspace_id = ? ORDER BY a.email
        `).all(id) as WorkspaceMember[],
        invitations: database.prepare('SELECT email, role FROM workspace_invitations WHERE workspace_id = ? ORDER BY email')
          .all(id) as WorkspaceInvite[],
      }
    },
    changeMembers,
    setPolicy(accountId: string, id: string, fields: Record<string, unknown>) {
      const allow = fields.allowLinks
      const publishers = fields.libraryPublishers
      if ((allow !== true && allow !== false && allow !== 'on' && allow !== 'off') ||
        (publishers !== 'managers' && publishers !== 'members')) {
        throw new RequestError(422, 'INVALID_WORKSPACE_POLICY', 'Choose a valid sharing and publishing policy.')
      }
      const allowLinks = allow === true || allow === 'on'
      database.exec('BEGIN IMMEDIATE')
      try {
        requireManager(accountId, id)
        database.prepare('UPDATE workspaces SET allow_links = ?, library_publishers = ? WHERE id = ?')
          .run(Number(allowLinks), publishers, id)
        if (!allowLinks) {
          for (const table of ['canvas_share_links', 'gallery_listings']) {
            database.prepare(`DELETE FROM ${table} WHERE canvas_id IN (SELECT id FROM canvases WHERE workspace_id = ?)`).run(id)
          }
        }
        database.exec('COMMIT')
      } catch (error) {
        database.exec('ROLLBACK')
        throw error
      }
    },
    delete(accountId: string, id: string) {
      if (get(accountId, id).role !== 'owner') {
        throw new RequestError(403, 'WORKSPACE_OWNER_REQUIRED', 'Only the workspace owner can delete it.')
      }
      writeTransaction(database, () => {
        requireWorkspaceBillingClosed(database, id)
        database.prepare('DELETE FROM workspaces WHERE id = ? AND owner_id = ?').run(id, accountId)
      })
    },
  }
}
