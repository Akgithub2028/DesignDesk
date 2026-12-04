import type { DatabaseSync } from 'node:sqlite'
import { RequestError } from './http.js'

export type Publication = { id: string, title: string, content: number }

const listings = `
  SELECT c.id, c.title, g.include_content AS content FROM gallery_listings AS g
  JOIN canvases AS c ON c.id = g.canvas_id
  LEFT JOIN workspaces AS w ON w.id = c.workspace_id
  WHERE coalesce(w.allow_links, 1) = 1
`

export function listedDesign(database: DatabaseSync, id: string) {
  const canvas = database.prepare(listings + ' AND c.id = ? AND g.include_content = 1').get(id)
  if (!canvas) throw new RequestError(404, 'PUBLICATION_UNAVAILABLE', 'This gallery design is unavailable.')
  return canvas as Publication
}

export function createGallery(database: DatabaseSync) {
  return {
    list() {
      return database.prepare(listings + ' ORDER BY g.published_at DESC, c.id LIMIT 100').all() as Publication[]
    },
    preview(id: string) {
      listedDesign(database, id)
      return database.prepare(`
        SELECT f.source, f.fill, f.layer_document FROM frames f JOIN pages p ON p.id = f.page_id
        WHERE f.canvas_id = ? AND f.hidden = 0 AND p.archived = 0 ORDER BY p.position, f.rowid LIMIT 1
      `).get(id) as { source: string, fill: string, layer_document: string } | undefined
    },
    isPublished(id: string) {
      return Boolean(database.prepare('SELECT 1 FROM gallery_listings WHERE canvas_id = ?').get(id))
    },
    change(owner: string, id: string, action: unknown, includeContent = false) {
      if (action !== 'publish' && action !== 'unpublish') {
        throw new RequestError(422, 'INVALID_PUBLICATION', 'Choose whether to publish or unpublish this canvas.')
      }
      database.exec('BEGIN IMMEDIATE')
      try {
        const canvas = database.prepare(`
          SELECT coalesce(w.allow_links, 1) AS allowed FROM canvases AS c
          LEFT JOIN workspaces AS w ON w.id = c.workspace_id
          WHERE c.id = ? AND c.owner_id = ?
        `).get(id, owner)
        if (!canvas) throw new RequestError(404, 'NOT_FOUND', 'This canvas is unavailable.')
        if (action === 'unpublish') {
          database.prepare('DELETE FROM gallery_listings WHERE canvas_id = ?').run(id)
        } else {
          if (!canvas.allowed) throw new RequestError(403, 'WORKSPACE_LINKS_DISABLED', 'This workspace disables public canvas listings.')
          database.prepare(`
            INSERT INTO gallery_listings (canvas_id, published_at, include_content) VALUES (?, ?, ?)
            ON CONFLICT(canvas_id) DO UPDATE SET include_content = excluded.include_content
          `).run(id, Date.now(), Number(includeContent))
        }
        database.exec('COMMIT')
      } catch (error) {
        database.exec('ROLLBACK')
        throw error
      }
    },
  }
}
