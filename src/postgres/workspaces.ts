import { randomUUID } from 'node:crypto'
import type { Sql, TransactionSql } from 'postgres'
import type { Workspace, WorkspaceMember, WorkspaceInvite } from '../workspaces.js'
import { readAccountEmail } from '../passwords.js'
import { RequestError } from '../http.js'

export function accessibleWorkspaces(sql: Sql | TransactionSql, actor: string) {
  return sql`
    SELECT w.id, w.name, w.allow_links::integer, w.library_publishers,
      CASE WHEN w.owner_id = ${actor} THEN 'owner' ELSE m.role END AS role,
      (w.owner_id = ${actor} OR m.role = 'admin' OR (m.role = 'member' AND w.library_publishers = 'members'))::integer
        AS can_publish_library
    FROM designdesk.workspaces AS w
    LEFT JOIN designdesk.workspace_members AS m ON m.workspace_id = w.id AND m.account_id = ${actor}
    WHERE w.owner_id = ${actor} OR m.account_id IS NOT NULL
  `
}

export function lockWorkspaceRecipient(sql: TransactionSql, email: string) {
  return sql`SELECT pg_advisory_xact_lock(hashtextextended(${email}, 8501))`
}

export async function applyWorkspaceInvites(sql: TransactionSql, id: string, email: string) {
  await sql`SELECT w.id FROM designdesk.workspaces w
    JOIN designdesk.workspace_invitations i ON i.workspace_id = w.id
    WHERE i.email = ${email} ORDER BY w.id FOR UPDATE OF w`
  await sql`INSERT INTO designdesk.workspace_members (workspace_id, account_id, role)
    SELECT workspace_id, ${id}, role FROM designdesk.workspace_invitations WHERE email = ${email}
    ON CONFLICT (workspace_id, account_id) DO NOTHING`
  await sql`DELETE FROM designdesk.workspace_invitations WHERE email = ${email}`
}

async function manager(sql: TransactionSql, actor: string, id: string, write = false) {
  if (write) await sql`SELECT id FROM designdesk.workspaces WHERE id = ${id} FOR UPDATE`
  const [workspace] = await sql<Workspace[]>`
    SELECT * FROM (${accessibleWorkspaces(sql, actor)}) AS permitted WHERE id = ${id}`
  if (!workspace) throw new RequestError(404, 'WORKSPACE_UNAVAILABLE', 'This workspace is unavailable.')
  if (workspace.role === 'member') {
    throw new RequestError(403, 'WORKSPACE_MANAGE_REQUIRED', 'Only workspace managers can make this change.')
  }
  return workspace
}

async function roster(sql: TransactionSql, id: string) {
  const members = await sql<WorkspaceMember[]>`
    SELECT a.id, a.name, a.email, m.role FROM designdesk.workspace_members m
    JOIN designdesk.accounts a ON a.id = m.account_id WHERE m.workspace_id = ${id} ORDER BY a.email`
  const invitations = await sql<WorkspaceInvite[]>`
    SELECT email, role FROM designdesk.workspace_invitations WHERE workspace_id = ${id} ORDER BY email`
  return { members: [...members], invitations: [...invitations] }
}

export function createPostgresWorkspaces(pool: Sql) {
  async function get(actor: string, id: string) {
    const [workspace] = await pool<Workspace[]>`
      SELECT * FROM (${accessibleWorkspaces(pool, actor)}) AS permitted WHERE id = ${id}
    `
    if (!workspace) throw new RequestError(404, 'WORKSPACE_UNAVAILABLE', 'This workspace is unavailable.')
    return workspace
  }

  return {
    get,
    async list(actor: string) {
      return [...await pool<Workspace[]>`
        ${accessibleWorkspaces(pool, actor)} ORDER BY w.name, w.id LIMIT 100
      `]
    },
    roster(actor: string, id: string) {
      return pool.begin('isolation level repeatable read read only', async sql => {
        await manager(sql, actor, id)
        return roster(sql, id)
      })
    },
    changeMembers(actor: string, id: string, fields: Record<string, unknown>) {
      const email = readAccountEmail(fields.email)
      const role = fields.role
      const action = fields.action
      if (action !== 'remove' && (action !== 'invite' || (role !== 'admin' && role !== 'member'))) {
        throw new RequestError(422, 'INVALID_WORKSPACE_MEMBER_ACTION', 'Choose a valid membership change.')
      }
      return pool.begin(async sql => {
        await lockWorkspaceRecipient(sql, email)
        const workspace = await manager(sql, actor, id, true)
        const [member] = await sql<{ id: string, owner: boolean, role: string | null }[]>`
          SELECT a.id, w.owner_id = a.id AS owner, m.role FROM designdesk.accounts a
          JOIN designdesk.workspaces w ON w.id = ${id}
          LEFT JOIN designdesk.workspace_members m ON m.workspace_id = w.id AND m.account_id = a.id
          WHERE a.email = ${email}`
        const [pending] = await sql<WorkspaceInvite[]>`
          SELECT role FROM designdesk.workspace_invitations WHERE workspace_id = ${id} AND email = ${email}`
        if (member?.owner || (workspace.role !== 'owner' &&
            (role === 'admin' || member?.role === 'admin' || pending?.role === 'admin'))) {
          throw new RequestError(403, 'WORKSPACE_ROLE_FORBIDDEN', 'Your role cannot manage this workspace member.')
        }
        if (action === 'remove') {
          if (!member?.role && !pending) throw new RequestError(404, 'INVITATION_UNAVAILABLE', 'This membership or invitation is unavailable.')
          if (member) await sql`DELETE FROM designdesk.workspace_members WHERE workspace_id = ${id} AND account_id = ${member.id}`
          await sql`DELETE FROM designdesk.workspace_invitations WHERE workspace_id = ${id} AND email = ${email}`
        } else if (member) {
          await sql`INSERT INTO designdesk.workspace_members VALUES (${id}, ${member.id}, ${role as string})
            ON CONFLICT (workspace_id, account_id) DO UPDATE SET role = excluded.role`
          await sql`DELETE FROM designdesk.workspace_invitations WHERE workspace_id = ${id} AND email = ${email}`
        } else {
          await sql`INSERT INTO designdesk.workspace_invitations VALUES (${id}, ${email}, ${role as string})
            ON CONFLICT (workspace_id, email) DO UPDATE SET role = excluded.role`
        }
        return roster(sql, id)
      })
    },
    setPolicy(actor: string, id: string, fields: Record<string, unknown>) {
      const { allowLinks, libraryPublishers } = fields
      if ((allowLinks !== true && allowLinks !== false && allowLinks !== 'on' && allowLinks !== 'off') ||
          (libraryPublishers !== 'managers' && libraryPublishers !== 'members')) {
        throw new RequestError(422, 'INVALID_WORKSPACE_POLICY', 'Choose a valid sharing and publishing policy.')
      }
      return pool.begin(async sql => {
        await manager(sql, actor, id, true)
        await sql`UPDATE designdesk.workspaces SET allow_links = ${allowLinks === true || allowLinks === 'on'},
          library_publishers = ${libraryPublishers} WHERE id = ${id}`
        if (allowLinks === false || allowLinks === 'off') {
          await sql`DELETE FROM designdesk.canvas_share_links WHERE canvas_id IN (
            SELECT id FROM designdesk.canvases WHERE workspace_id = ${id})`
          await sql`DELETE FROM designdesk.gallery_listings WHERE canvas_id IN (
            SELECT id FROM designdesk.canvases WHERE workspace_id = ${id})`
        }
        return manager(sql, actor, id)
      })
    },
    remove(actor: string, id: string, confirm: unknown) {
      return pool.begin(async sql => {
        const workspace = await manager(sql, actor, id, true)
        if (workspace.role !== 'owner') throw new RequestError(403, 'WORKSPACE_OWNER_REQUIRED', 'Only the workspace owner can delete it.')
        if (confirm !== true && confirm !== 'delete') {
          throw new RequestError(422, 'CONFIRM_WORKSPACE_DELETE', 'Confirm that you want to delete this workspace.')
        }
        try {
          await sql`SELECT id FROM designdesk.canvases WHERE workspace_id = ${id} FOR UPDATE NOWAIT`
        } catch (error) {
          if (typeof error === 'object' && error !== null && 'code' in error && error.code === '55P03') {
            throw new RequestError(409, 'WORKSPACE_BUSY', 'Wait for the current workspace edits to finish and retry.')
          }
          throw error
        }
        await sql`DELETE FROM designdesk.workspaces WHERE id = ${id}`
        return { ok: true }
      })
    },
    async create(actor: string, value: unknown) {
      const name = typeof value === 'string' ? value.trim() : ''
      if (!name || name.length > 120) {
        throw new RequestError(422, 'INVALID_WORKSPACE_NAME', 'Enter a workspace name of 1–120 characters.')
      }
      const id = randomUUID()
      await pool`INSERT INTO designdesk.workspaces (id, owner_id, name) VALUES (${id}, ${actor}, ${name})`
      return get(actor, id)
    },
  }
}
