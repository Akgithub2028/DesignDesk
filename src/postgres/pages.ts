import { randomUUID } from 'node:crypto'
import type { Sql, TransactionSql } from 'postgres'
import { RequestError } from '../http.js'
import { changeLayerDocument, copyLayerDocument, frameLayers } from '../layers.js'
import { pageBackground, pageTitle } from '../pages.js'
import { getCanvas, lockCanvasForEdit } from './canvases.js'
import { copyFrames, requirePage, transferPageFrames } from './frames.js'

async function layerDocument(sql: TransactionSql, canvas: string, page: string) {
  const [row] = await sql<{ layers: string }[]>`
    SELECT layer_document::text AS layers FROM designdesk.pages WHERE canvas_id = ${canvas} AND id = ${page}
  `
  return row?.layers ?? '[]'
}

async function nextPosition(sql: TransactionSql, canvas: string) {
  const [row] = await sql<{ position: number }[]>`
    SELECT coalesce(max(position) + 1, 0) AS position FROM designdesk.pages WHERE canvas_id = ${canvas}
  `
  return row?.position ?? 0
}

export function createPostgresPages(pool: Sql) {
  return {
    read(actor: string, canvas: string, active: string | null) {
      return pool.begin('isolation level repeatable read read only', async sql => {
        const { pages, pageRevision: revision } = await getCanvas(sql, actor, canvas)
        if (active === null) return { pages, revision }
        await requirePage(sql, canvas, active)
        return { pages, revision, layerDocument: await layerDocument(sql, canvas, active) }
      })
    },

    write(actor: string, canvas: string, fields: Record<string, unknown>) {
      return pool.begin(async sql => {
        const { pages, pageRevision } = await lockCanvasForEdit(sql, actor, canvas)
        if (fields.revision !== pageRevision && fields.revision !== String(pageRevision)) {
          throw new RequestError(409, 'STALE_PAGES', 'Pages changed in another session. Reload and try again.')
        }
        const action = fields.action
        const index = pages.findIndex(page => page.id === fields.page)
        const selected = pages[index]
        let active = selected?.id ?? pages[0]?.id
        let before: Record<string, string | number | boolean | null> | null
        let after: Record<string, string | number | boolean | null>
        let changedLayers: string | undefined
        if (action === 'add' || action === 'duplicate') {
          if (pages.length >= 100) throw new RequestError(409, 'PAGE_LIMIT', 'This canvas already has 100 pages.')
          const template = action === 'duplicate' ? await requirePage(sql, canvas, fields.page) : null
          const name = template && selected ? selected.title.slice(0, 113) + ' (copy)' : pageTitle(fields.title)
          const layers = template ? copyLayerDocument(frameLayers(await layerDocument(sql, canvas, template))) : '[]'
          active = randomUUID()
          const position = await nextPosition(sql, canvas)
          await sql`INSERT INTO designdesk.pages (id, canvas_id, title, position, background, layer_document)
            VALUES (${active}, ${canvas}, ${name}, ${position}, ${template ? selected?.background ?? null : null}, ${layers}::text::jsonb)`
          if (template) await copyFrames(sql, canvas, template, active, actor)
          before = null
          after = { page: active, position }
        } else {
          const page = await requirePage(sql, canvas, fields.page)
          if (!selected) throw new RequestError(404, 'PAGE_UNAVAILABLE', 'This page is unavailable.')
          switch (action) {
            case 'rename': {
              const title = pageTitle(fields.title)
              await sql`UPDATE designdesk.pages SET title = ${title} WHERE canvas_id = ${canvas} AND id = ${page}`
              before = { page, title: selected.title }
              after = { page, title }
              break
            }
            case 'background': {
              const background = pageBackground(fields.background)
              await sql`UPDATE designdesk.pages SET background = ${background} WHERE canvas_id = ${canvas} AND id = ${page}`
              before = { page, background: selected.background }
              after = { page, background }
              break
            }
            case 'layer': {
              const original = await layerDocument(sql, canvas, page)
              changedLayers = changeLayerDocument(original, fields)
              if (changedLayers === original) return { pages, active, revision: pageRevision, layerDocument: original }
              await sql`UPDATE designdesk.pages SET layer_document = ${changedLayers}::text::jsonb WHERE canvas_id = ${canvas} AND id = ${page}`
              before = { page, layers: original }
              after = { page, layers: changedLayers }
              break
            }
            case 'move': {
              const target = fields.direction === 'up' ? index - 1 : fields.direction === 'down' ? index + 1 : -1
              const peer = pages[target]
              if (!peer) throw new RequestError(422, 'INVALID_PAGE_ORDER', 'This page cannot move farther in that direction.')
              const temporary = await nextPosition(sql, canvas)
              await sql`UPDATE designdesk.pages SET position = ${temporary} WHERE canvas_id = ${canvas} AND id = ${peer.id}`
              await sql`UPDATE designdesk.pages SET position = ${peer.position} WHERE canvas_id = ${canvas} AND id = ${page}`
              await sql`UPDATE designdesk.pages SET position = ${selected.position} WHERE canvas_id = ${canvas} AND id = ${peer.id}`
              before = { page, position: selected.position, peer: peer.id, peerPosition: peer.position }
              after = { page, position: peer.position, peer: peer.id, peerPosition: selected.position }
              break
            }
            case 'delete': {
              if (pages.length <= 1) throw new RequestError(409, 'LAST_PAGE', 'Keep at least one page in the canvas.')
              if (fields.confirm !== true && fields.confirm !== 'delete') {
                throw new RequestError(422, 'CONFIRM_PAGE_DELETE', 'Confirm that you want to delete this page.')
              }
              await transferPageFrames(sql, canvas, page, fields.destination, actor)
              const position = await nextPosition(sql, canvas)
              await sql`UPDATE designdesk.pages SET archived = true, position = ${position}
                WHERE canvas_id = ${canvas} AND id = ${page}`
              before = { page, position: selected.position, archived: false }
              after = { page, position, archived: true }
              active = (pages[index + 1] ?? pages[index - 1])?.id
              break
            }
            default:
              throw new RequestError(422, 'INVALID_PAGE_ACTION', 'Choose a valid page action.')
          }
        }
        const revision = pageRevision + 1
        await sql`UPDATE designdesk.canvases SET pages_revision = ${revision}, updated_at = ${Date.now()} WHERE id = ${canvas}`
        await sql`INSERT INTO designdesk.page_versions VALUES
          (${canvas}, ${revision}, ${actor}, ${action}, ${JSON.stringify(before)}::text::jsonb, ${sql.json(after)})`
        await sql`DELETE FROM designdesk.page_versions WHERE canvas_id = ${canvas} AND revision <= ${revision - 50}`
        const saved = await getCanvas(sql, actor, canvas)
        return { pages: saved.pages, active, revision, layerDocument: changedLayers }
      })
    },
  }
}
