import type { Sql } from 'postgres'
import { getCanvas } from './canvases.js'

export function readCanvasActivity(pool: Sql, actor: string, canvas: string) {
  return pool.begin('isolation level repeatable read read only', async sql => {
    const design = await getCanvas(sql, actor, canvas)
    const editor = design.role === 'owner' || design.role === 'edit'
    const rows = await sql<{ kind: string, target: string | null, revision: number, action: string, timestamp: string, author: string | null }[]>`
      SELECT events.kind, events.target, events.revision, events.action, events.timestamp, a.name AS author FROM (
        SELECT 'comment' AS kind, coalesce(c.parent_id, c.id)::text AS target, c.id AS revision,
          CASE WHEN c.parent_id IS NULL THEN 'add' ELSE 'reply' END AS action, c.created_at AS timestamp, c.author_id
        FROM designdesk.canvas_comments c WHERE c.canvas_id = ${canvas}
        UNION ALL
        SELECT 'frame', f.id::text, v.revision, v.operation, v.timestamp, v.author_id
        FROM designdesk.frame_versions v JOIN designdesk.frames f ON f.id = v.frame_id
        JOIN designdesk.pages p ON p.canvas_id = f.canvas_id AND p.id = f.page_id
        WHERE f.canvas_id = ${canvas} AND NOT f.archived AND NOT p.archived
          AND (${editor} OR (NOT f.hidden AND coalesce(v.snapshot->>'hidden', '0') = '0'))
      ) events LEFT JOIN designdesk.accounts a ON a.id = events.author_id
      ORDER BY events.timestamp DESC, events.kind, events.target, events.revision DESC LIMIT 100`
    return { activity: rows.map(event => ({ ...event, timestamp: Number(event.timestamp) })) }
  })
}
