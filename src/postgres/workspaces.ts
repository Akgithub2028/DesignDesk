import { randomUUID } from 'node:crypto'
import type { Sql, TransactionSql } from 'postgres'
import type { Workspace } from '../workspaces.js'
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
