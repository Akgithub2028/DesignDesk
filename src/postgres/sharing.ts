import { randomBytes } from 'node:crypto'
import type { Sql, TransactionSql } from 'postgres'
import { RequestError } from '../http.js'
import { digest, readAccountEmail } from '../passwords.js'
import { canvasTitle, getCanvas, lockCanvas, lockCanvasRow } from './canvases.js'
import { isEditorId } from './editor-ids.js'

function memberRole(role: unknown): role is 'view' | 'comment' | 'edit' {
  return role === 'view' || role === 'comment' || role === 'edit'
}

export function readSharedCanvas(sql: Sql | TransactionSql, token: string, actor?: string) {
  return getCanvas(sql, actor ?? null, null, digest(token))
}

export async function lockSharedCanvas(sql: TransactionSql, token: string, actor: string) {
  const shared = await readSharedCanvas(sql, token, actor)
  await lockCanvasRow(sql, shared.id)
  return readSharedCanvas(sql, token, actor)
}

async function members(sql: TransactionSql, canvas: string) {
  const list = await sql`SELECT a.id, a.email, a.name, m.role FROM designdesk.canvas_members m
    JOIN designdesk.accounts a ON a.id = m.account_id WHERE m.canvas_id = ${canvas} ORDER BY a.email`
  return { members: [...list] }
}

export function createPostgresSharing(pool: Sql) {
  return {
    access(actor: string, canvas: string, fields?: Record<string, unknown>) {
      return pool.begin(async sql => {
        const current = await lockCanvas(sql, actor, canvas)
        if (!current.manage_members) throw new RequestError(403, 'CANVAS_MANAGE_REQUIRED', 'Only a canvas manager can manage access.')
        if (!fields) return members(sql, canvas)
        const action = fields.action
        if (action === 'revoke') {
          if (!isEditorId(fields.member)) throw new RequestError(422, 'INVALID_COLLABORATOR', 'Choose a collaborator.')
          await sql`DELETE FROM designdesk.canvas_members WHERE canvas_id = ${canvas} AND account_id = ${fields.member}`
        } else if (action === 'grant' && memberRole(fields.role)) {
          const email = readAccountEmail(fields.email)
          const inserted = await sql`
            INSERT INTO designdesk.canvas_members (canvas_id, account_id, role)
              SELECT ${canvas}::uuid, a.id, ${fields.role}
              FROM designdesk.accounts a JOIN designdesk.canvases c ON c.id = ${canvas}
              WHERE a.email = ${email} AND a.id <> c.owner_id
                AND NOT EXISTS (SELECT 1 FROM designdesk.pending_email_verification p WHERE p.account_id = a.id)
            ON CONFLICT (canvas_id, account_id) DO UPDATE SET role = excluded.role RETURNING account_id`
          if (!inserted.length) throw new RequestError(422, 'COLLABORATOR_UNAVAILABLE', 'Choose an active DesignDesk account.')
        } else {
          throw new RequestError(422, 'INVALID_SHARE_ROLE', 'Choose a valid access change.')
        }
        return members(sql, canvas)
      })
    },
    link(actor: string, canvas: string, fields?: Record<string, unknown>) {
      return pool.begin(async sql => {
        const current = await lockCanvas(sql, actor, canvas)
        if (current.role !== 'owner') throw new RequestError(403, 'CANVAS_OWNER_REQUIRED', 'Only the canvas owner can manage its link.')
        if (!fields) {
          const [link] = await sql<{ role: string }[]>`SELECT role FROM designdesk.canvas_share_links WHERE canvas_id = ${canvas}`
          return { role: link?.role ?? null }
        }
        if (fields.action === 'revoke') {
          await sql`DELETE FROM designdesk.canvas_share_links WHERE canvas_id = ${canvas}`
          return { role: null }
        }
        if (fields.action !== 'generate' || !memberRole(fields.role)) {
          throw new RequestError(422, 'INVALID_SHARE_ROLE', 'Choose a valid link role.')
        }
        const token = randomBytes(32).toString('hex')
        const rows = await sql`INSERT INTO designdesk.canvas_share_links (canvas_id, token_digest, role)
          SELECT ${canvas}::uuid, ${digest(token)}, ${fields.role}
          WHERE NOT EXISTS (SELECT 1 FROM designdesk.workspaces WHERE id = ${current.workspace_id} AND NOT allow_links)
          ON CONFLICT (canvas_id) DO UPDATE SET token_digest = excluded.token_digest, role = excluded.role
          RETURNING canvas_id`
        if (!rows.length) throw new RequestError(403, 'WORKSPACE_LINKS_DISABLED', 'This workspace has disabled canvas links.')
        return { token, role: fields.role }
      })
    },
    rename(actor: string, token: string, title: unknown) {
      return pool.begin(async sql => {
        const current = await lockSharedCanvas(sql, token, actor)
        if (current.role !== 'owner' && current.role !== 'edit') {
          throw new RequestError(403, 'CANVAS_EDIT_REQUIRED', 'Your link role cannot edit this canvas.')
        }
        await sql`UPDATE designdesk.canvases SET title = ${canvasTitle(title)}, updated_at = ${Date.now()} WHERE id = ${current.id}`
        return readSharedCanvas(sql, token, actor)
      })
    },
  }
}
