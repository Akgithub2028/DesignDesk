import { randomUUID } from 'node:crypto'
import type { Sql } from 'postgres'
import { RequestError } from '../http.js'
import { copyLayerDocument, frameLayers } from '../layers.js'
import { getCanvas, lockCanvas, lockCanvasForEdit } from './canvases.js'
import { isEditorId } from './editor-ids.js'
import { copyFrames } from './frames.js'
import { insertGuide, readGuides } from './guides.js'
import { reserveMediaStorage } from './media.js'
import { accessibleWorkspaces } from './workspaces.js'

export function createCanvasLifecycle(pool: Sql) {
  return {
    copy(actor: string, source: string) {
      return pool.begin(async sql => {
        const original = await lockCanvas(sql, actor, source)
        const id = randomUUID()
        await sql`INSERT INTO designdesk.canvases (id, owner_id, title, updated_at)
          VALUES (${id}, ${actor}, ${original.title.slice(0, 113) + ' (copy)'}, ${Date.now()})`
        const files = await sql<{ id: string, size: number }[]>`SELECT id, octet_length(bytes) AS size
          FROM designdesk.canvas_media WHERE canvas_id = ${source}`
        await reserveMediaStorage(sql, files.reduce((total, file) => total + file.size, 0))
        const assets = new Map<string, string>()
        for (const file of files) {
          const copy = randomUUID()
          await sql`INSERT INTO designdesk.canvas_media (id, canvas_id, name, kind, mime, width, height, bytes, checksum)
            SELECT ${copy}, ${id}, name, kind, mime, width, height, bytes, checksum
            FROM designdesk.canvas_media WHERE canvas_id = ${source} AND id = ${file.id}`
          assets.set(file.id, copy)
        }

        const pages = await sql<{ id: string, title: string, position: number, background: string | null, layers: string }[]>`
          SELECT id, title, position, background, layer_document::text AS layers
          FROM designdesk.pages WHERE canvas_id = ${source} AND NOT archived ORDER BY position`
        for (const originalPage of pages) {
          const page = randomUUID()
          const layers = copyLayerDocument(frameLayers(originalPage.layers))
          await sql`INSERT INTO designdesk.pages (id, canvas_id, title, position, background, layer_document)
            VALUES (${page}, ${id}, ${originalPage.title}, ${originalPage.position}, ${originalPage.background}, ${layers}::text::jsonb)`
          await copyFrames(sql, { canvas: source, page: originalPage.id, includeHidden: original.role === 'owner' || original.role === 'edit' },
            { canvas: id, page }, actor, assets)
          for (const guide of await readGuides(sql, source, originalPage.id)) {
            await insertGuide(sql, id, page, { ...guide, id: randomUUID() })
          }
        }
        return getCanvas(sql, actor, id)
      })
    },

    move(actor: string, id: string, target: unknown) {
      const workspace = target === '' || target === undefined ? null : target
      if (workspace !== null && !isEditorId(workspace)) {
        throw new RequestError(422, 'INVALID_WORKSPACE', 'Choose a valid workspace.')
      }
      return pool.begin(async sql => {
        const design = await lockCanvasForEdit(sql, actor, id)
        if (design.role !== 'owner') throw new RequestError(403, 'CANVAS_OWNER_REQUIRED', 'Only the canvas owner can move it.')
        if (workspace) {
          await sql`SELECT id FROM designdesk.workspaces WHERE id = ${workspace} FOR SHARE`
          if (!(await sql`SELECT id FROM (${accessibleWorkspaces(sql, actor)}) w WHERE id = ${workspace}`).length) {
            throw new RequestError(404, 'WORKSPACE_UNAVAILABLE', 'This workspace is unavailable.')
          }
        }
        if (workspace) await sql`DELETE FROM designdesk.canvas_share_links WHERE canvas_id = ${id}
          AND EXISTS (SELECT 1 FROM designdesk.workspaces WHERE id = ${workspace} AND NOT allow_links)`
        await sql`UPDATE designdesk.canvases SET workspace_id = ${workspace}, updated_at = ${Date.now()} WHERE id = ${id}`
        return getCanvas(sql, actor, id)
      })
    },

    remove(actor: string, id: string, confirm: unknown) {
      return pool.begin(async sql => {
        const design = await lockCanvasForEdit(sql, actor, id)
        if (design.role !== 'owner') throw new RequestError(403, 'CANVAS_OWNER_REQUIRED', 'Only the canvas owner can remove it.')
        if (confirm !== true && confirm !== 'delete') {
          throw new RequestError(422, 'CONFIRM_CANVAS_DELETE', 'Confirm that you want to delete this canvas.')
        }
        await sql`DELETE FROM designdesk.canvases WHERE id = ${id}`
        return { ok: true }
      })
    },
  }
}
