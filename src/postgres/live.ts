import type { Sql } from 'postgres'
import { readCanvasPresence } from '../canvas-presence.js'
import type { CanvasPresence } from '../canvas-presence.js'
import { RequestError } from '../http.js'
import { getCanvas, lockCanvasForEdit } from './canvases.js'

export function createPostgresLive(pool: Sql) {
  return {
    async publish(actor: { id: string, name: string }, sessionDigest: string, canvas: string, fields: Record<string, unknown>) {
      return pool.begin(async sql => {
        const design = await lockCanvasForEdit(sql, actor.id, canvas)
        const page = design.pages.find(item => item.id === fields.page)
        if (!page) throw new RequestError(404, 'PAGE_UNAVAILABLE', 'This page is unavailable.')
        const presence = readCanvasPresence(actor, page.id, fields)
        await sql`SELECT pg_advisory_xact_lock(1482534691, 8503)`
        const now = Date.now()
        await sql`DELETE FROM designdesk.canvas_presence WHERE expires_at <= ${now}`
        const updates = await sql`
          INSERT INTO designdesk.canvas_presence (canvas_id, account_id, session_digest, page_id, display, expires_at)
          SELECT ${canvas}::uuid, ${actor.id}::uuid, session.token_digest, ${page.id}::uuid, ${sql.json(presence)}, ${now + 12_000}
          FROM designdesk.sessions session
          WHERE token_digest = ${sessionDigest} AND account_id = ${actor.id} AND session.expires_at > ${now}
            AND (EXISTS (SELECT 1 FROM designdesk.canvas_presence WHERE canvas_id = ${canvas} AND account_id = ${actor.id})
              OR (SELECT count(*) FROM designdesk.canvas_presence) < 256)
          ON CONFLICT (canvas_id, account_id) DO UPDATE SET session_digest = excluded.session_digest,
            page_id = excluded.page_id, display = excluded.display, expires_at = excluded.expires_at
          RETURNING account_id`
        if (!updates.length) throw new RequestError(409, 'PRESENCE_UNAVAILABLE', 'Presence is temporarily unavailable.')
        return { acknowledged: true }
      })
    },
    snapshot(actor: string, canvas: string, requested: string | null) {
      return pool.begin('isolation level repeatable read read only', async sql => {
        const design = await getCanvas(sql, actor, canvas)
        const page = design.pages.find(item => item.id === requested) ?? design.pages[0]
        const editor = design.role === 'owner' || design.role === 'edit'
        const frames = page ? await sql<{ id: string, revision: number }[]>`
          SELECT id, revision FROM designdesk.frames WHERE canvas_id = ${canvas} AND page_id = ${page.id}
            AND NOT archived AND (${editor} OR NOT hidden) ORDER BY created_order` : []
        const now = Date.now()
        const current = await sql<{ display: CanvasPresence }[]>`
          SELECT p.display FROM designdesk.canvas_presence p
          JOIN designdesk.canvases c ON c.id = p.canvas_id
          JOIN designdesk.sessions s ON s.token_digest = p.session_digest AND s.account_id = p.account_id
          JOIN designdesk.pages page ON page.canvas_id = p.canvas_id AND page.id = p.page_id AND NOT page.archived
          LEFT JOIN designdesk.workspaces w ON w.id = c.workspace_id
          LEFT JOIN designdesk.workspace_members wm ON wm.workspace_id = w.id AND wm.account_id = p.account_id
          LEFT JOIN designdesk.canvas_members cm ON cm.canvas_id = c.id AND cm.account_id = p.account_id
          WHERE p.canvas_id = ${canvas} AND p.account_id <> ${actor} AND p.expires_at > ${now} AND s.expires_at > ${now}
            AND (p.account_id = c.owner_id OR p.account_id = w.owner_id OR wm.account_id IS NOT NULL OR cm.role = 'edit')
          ORDER BY p.account_id`
        const revision = JSON.stringify([page?.id ?? '', design.pageRevision, design.commentsRevision, ...frames.map(frame => [frame.id, frame.revision])])
        return { ...design, activePage: page?.id ?? null, frames: [...frames], revision, presence: current.map(row => row.display) }
      })
    },
  }
}
