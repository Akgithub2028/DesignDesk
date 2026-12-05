import type { Sql, TransactionSql } from 'postgres'
import type { Publication } from '../gallery.js'
import { RequestError } from '../http.js'
import { lockCanvas } from './canvases.js'

function listings(sql: Sql | TransactionSql) {
  return sql`
    SELECT c.id, c.title, g.include_content::integer AS content, g.published_at
    FROM designdesk.gallery_listings g
    JOIN designdesk.canvases c ON c.id = g.canvas_id
    LEFT JOIN designdesk.workspaces w ON w.id = c.workspace_id
    WHERE coalesce(w.allow_links, true)`
}

export async function requirePublishedDesign(sql: TransactionSql, id: string) {
  const [published] = await sql<Publication[]>`SELECT id, title, content FROM (${listings(sql)}) available
    WHERE id = ${id} AND content = 1`
  if (!published) throw new RequestError(404, 'PUBLICATION_UNAVAILABLE', 'This gallery design is unavailable.')
  return published
}

export function createPostgresGallery(pool: Sql) {
  return {
    async list() {
      const rows = await pool<Publication[]>`SELECT id, title, content FROM (${listings(pool)}) available
        ORDER BY published_at DESC, id LIMIT 100`
      return { publications: [...rows] }
    },
    preview(id: string) {
      return pool.begin('isolation level repeatable read read only', async sql => {
        await requirePublishedDesign(sql, id)
        const [frame] = await sql<{ source: string, fill: string, layers: string }[]>`
          SELECT f.source, f.fill, f.layer_document::text AS layers FROM designdesk.frames f
          JOIN designdesk.pages p ON p.canvas_id = f.canvas_id AND p.id = f.page_id
          WHERE f.canvas_id = ${id} AND NOT f.hidden AND NOT f.archived AND NOT p.archived
          ORDER BY p.position, f.created_order LIMIT 1`
        return frame
      })
    },
    change(actor: string, id: string, fields: Record<string, unknown>) {
      const { action } = fields
      if (action !== 'publish' && action !== 'unpublish') {
        throw new RequestError(422, 'INVALID_PUBLICATION', 'Choose whether to publish or unpublish this canvas.')
      }
      return pool.begin(async sql => {
        const canvas = await lockCanvas(sql, actor, id)
        if (canvas.role !== 'owner') throw new RequestError(404, 'NOT_FOUND', 'This canvas is unavailable.')
        if (action === 'unpublish') {
          await sql`DELETE FROM designdesk.gallery_listings WHERE canvas_id = ${id}`
          return { published: false }
        }
        if (canvas.workspace_id && !(await sql`SELECT 1 FROM designdesk.workspaces
          WHERE id = ${canvas.workspace_id} AND allow_links`).length) {
          throw new RequestError(403, 'WORKSPACE_LINKS_DISABLED', 'This workspace disables public canvas listings.')
        }
        const includeContent = fields.includeContent === true || fields.includeContent === 'on'
        await sql`INSERT INTO designdesk.gallery_listings (canvas_id, published_at, include_content)
          VALUES (${id}, ${Date.now()}, ${includeContent})
          ON CONFLICT (canvas_id) DO UPDATE SET include_content = excluded.include_content`
        return { published: true }
      })
    },
  }
}
