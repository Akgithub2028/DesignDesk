import { randomUUID } from 'node:crypto'
import type { Sql, TransactionSql } from 'postgres'
import { readMediaAttachment } from '../frame-media.js'
import { readDesign } from '../frames.js'
import type { Frame } from '../frames.js'
import { RequestError } from '../http.js'
import { changeLayerDocument, copyLayerDocument, frameLayers } from '../layers.js'
import { getCanvas, lockCanvasForEdit } from './canvases.js'
import { isEditorId } from './editor-ids.js'

function unavailable() {
  return new RequestError(404, 'FRAME_UNAVAILABLE', 'This frame is unavailable.')
}

export async function requirePage(sql: Sql | TransactionSql, canvas: string, page: unknown) {
  if (!isEditorId(page) || !(await sql`
    SELECT id FROM designdesk.pages WHERE canvas_id = ${canvas} AND id = ${page} AND NOT archived
  `).length) throw new RequestError(404, 'PAGE_UNAVAILABLE', 'This page is unavailable.')
  return page
}

function frameColumns(sql: Sql | TransactionSql) {
  return sql`f.id, f.page_id, f.title, f.x, f.y, f.width, f.height, f.rotation, f.fill, f.source,
    f.layer_document::text, f.media_document::text, f.hidden::integer, f.locked::integer, f.locked_by,
    f.revision, f.approval, f.approved_revision, f.approved_by`
}

async function frame(sql: Sql | TransactionSql, canvas: string, id: unknown, editor: boolean) {
  if (!isEditorId(id)) throw unavailable()
  const [result] = await sql<Frame[]>`
    SELECT ${frameColumns(sql)} FROM designdesk.frames f
    JOIN designdesk.pages p ON p.canvas_id = f.canvas_id AND p.id = f.page_id
    WHERE f.canvas_id = ${canvas} AND f.id = ${id} AND NOT p.archived AND (${editor} OR NOT f.hidden)
  `
  if (!result) throw unavailable()
  return result
}

export async function recordFrameVersion(sql: TransactionSql, frame: Frame, actor: string, operation: string) {
  await sql`
    INSERT INTO designdesk.frame_versions VALUES
      (${frame.id}, ${frame.revision}, ${actor}, ${Date.now()}, ${operation}, ${sql.json(frame)})
  `
  await sql`DELETE FROM designdesk.frame_versions
    WHERE frame_id = ${frame.id} AND revision <= ${frame.revision - 50}
      AND revision IS DISTINCT FROM ${frame.approved_revision}::integer`
}

async function capacity(sql: TransactionSql, canvas: string, page: string, extra = 1) {
  const [row] = await sql<{ full: boolean }[]>`
    SELECT count(*) + ${extra} > 100 AS full FROM designdesk.frames WHERE canvas_id = ${canvas} AND page_id = ${page}
  `
  if (row?.full) throw new RequestError(409, 'FRAME_LIMIT', 'A page can hold up to 100 frames.')
}

export async function insertFrame(sql: TransactionSql, canvas: string, page: string, actor: string,
  design: ReturnType<typeof readDesign>, layers = '[]', media = '{}') {
  await capacity(sql, canvas, page)
  const id = randomUUID()
  await sql`
    INSERT INTO designdesk.frames (id, canvas_id, page_id, title, x, y, width, height, rotation, fill, source, layer_document, media_document)
    VALUES (${id}, ${canvas}, ${page}, ${design.title}, ${design.x}, ${design.y},
      ${design.width}, ${design.height}, ${design.rotation}, ${design.fill}, ${design.source}, ${layers}::text::jsonb, ${media}::text::jsonb)
  `
  const created = await frame(sql, canvas, id, true)
  await recordFrameVersion(sql, created, actor, 'create')
  return created
}

export async function copyFrames(sql: TransactionSql, canvas: string, source: string, destination: string, actor: string) {
  const frames = await sql<Frame[]>`SELECT ${frameColumns(sql)} FROM designdesk.frames f
    WHERE f.canvas_id = ${canvas} AND f.page_id = ${source} ORDER BY f.created_order`
  for (const item of frames) {
    await insertFrame(sql, canvas, destination, actor, item, copyLayerDocument(frameLayers(item.layer_document)), item.media_document)
  }
}

export async function transferPageFrames(sql: TransactionSql, canvas: string, source: string, requested: unknown, actor: string) {
  const rows = await sql<Frame[]>`SELECT ${frameColumns(sql)} FROM designdesk.frames f
    WHERE f.canvas_id = ${canvas} AND f.page_id = ${source}`
  if (!rows.length) return
  if (rows.some(row => row.locked)) throw new RequestError(409, 'FRAME_LOCKED', 'Unlock frames before removing their page.')
  if (!requested || requested === source) {
    throw new RequestError(409, 'PAGE_HAS_FRAMES', 'Choose another page to receive these frames before deleting this page.')
  }
  const destination = await requirePage(sql, canvas, requested)
  await capacity(sql, canvas, destination, rows.length)
  await sql`UPDATE designdesk.frames SET page_id = ${destination}, revision = revision + 1
    WHERE canvas_id = ${canvas} AND page_id = ${source}`
  for (const row of rows) await recordFrameVersion(sql, { ...row, page_id: destination, revision: row.revision + 1 }, actor, 'page-transfer')
}

export function createPostgresFrames(pool: Sql) {
  return {
    read(actor: string, canvas: string, id?: string, page?: string | null, history = false) {
      return pool.begin('isolation level repeatable read read only', async sql => {
        const design = await getCanvas(sql, actor, canvas)
        const editor = design.role === 'owner' || design.role === 'edit'
        if (id) {
          const current = await frame(sql, canvas, id, editor)
          if (!history) return { frame: current }
          const versions = await sql<{ revision: number, timestamp: string, operation: string, author: string | null }[]>`
            SELECT v.revision, v.timestamp, v.operation, a.name AS author
            FROM designdesk.frame_versions v LEFT JOIN designdesk.accounts a ON a.id = v.author_id
            WHERE v.frame_id = ${current.id} ORDER BY v.revision DESC`
          return { history: versions.map(row => ({ ...row, timestamp: Number(row.timestamp), agent: null, steps: 0 })) }
        }
        const active = await requirePage(sql, canvas, page ?? design.pages[0]?.id)
        const rows = await sql<Frame[]>`SELECT ${frameColumns(sql)} FROM designdesk.frames f
          WHERE f.canvas_id = ${canvas} AND f.page_id = ${active} AND (${editor} OR NOT f.hidden) ORDER BY f.created_order`
        return { frames: rows.map(({ source, layer_document, media_document, locked_by, ...summary }) => {
          void [source, layer_document, media_document, locked_by]
          return summary
        }) }
      })
    },

    write(actor: string, canvas: string, fields: Record<string, unknown>) {
      return pool.begin(async sql => {
        const access = await lockCanvasForEdit(sql, actor, canvas)
        const action = fields.action
        if (action === 'create') {
          const page = await requirePage(sql, canvas, fields.page)
          return { frame: await insertFrame(sql, canvas, page, actor, readDesign(fields)), page }
        }
        const current = await frame(sql, canvas, fields.frame, true)
        if (fields.revision !== current.revision && fields.revision !== String(current.revision)) {
          throw new RequestError(409, 'STALE_FRAME', 'The frame changed in another session. Reload and try again.')
        }
        if (current.locked && (action !== 'unlock' || (access.role !== 'owner' && current.locked_by !== actor))) {
          throw new RequestError(409, 'FRAME_LOCKED', 'This frame is locked.')
        }
        if (action === 'delete') {
          if (fields.confirm !== true && fields.confirm !== 'delete') {
            throw new RequestError(422, 'CONFIRM_FRAME_DELETE', 'Confirm that you want to delete this frame.')
          }
          await sql`DELETE FROM designdesk.frames WHERE canvas_id = ${canvas} AND id = ${current.id}`
          return { page: current.page_id }
        }
        let next = { ...current }
        switch (action) {
          case 'edit':
            next = { ...next, ...readDesign(fields, current) }
            break
          case 'layer':
            next.layer_document = changeLayerDocument(current.layer_document, fields)
            if (next.layer_document === current.layer_document) return { frame: current, page: current.page_id }
            break
          case 'media': {
            const select = async (id: unknown, kind: string) => {
              if (!id) return null
              if (!isEditorId(id) || !(await sql`SELECT id FROM designdesk.canvas_media
                WHERE canvas_id = ${canvas} AND id = ${id} AND kind = ${kind}`).length) {
                throw new RequestError(422, 'INVALID_CANVAS_MEDIA', 'Choose a media file from this canvas.')
              }
              return id
            }
            next.media_document = JSON.stringify(readMediaAttachment(fields,
              await select(fields.font, 'font'), await select(fields.image, 'image')))
            break
          }
          case 'transfer':
            next.page_id = await requirePage(sql, canvas, fields.page)
            if (next.page_id === current.page_id) return { frame: current, page: current.page_id }
            await capacity(sql, canvas, next.page_id)
            break
          case 'lock':
          case 'unlock':
            next.locked = Number(action === 'lock')
            next.locked_by = action === 'lock' ? actor : null
            break
          case 'hide':
          case 'show':
            next.hidden = Number(action === 'hide')
            break
          case 'restore': {
            const revision = fields.version
            if (!/^\d{1,10}$/.test(String(revision)) || Number(revision) > 2147483647) {
              throw new RequestError(422, 'INVALID_FRAME_REVISION', 'Choose an available frame revision.')
            }
            const [saved] = await sql<{ snapshot: Frame }[]>`SELECT snapshot FROM designdesk.frame_versions
              WHERE frame_id = ${current.id} AND revision = ${Number(revision)}`
            if (!saved) throw new RequestError(404, 'FRAME_VERSION_UNAVAILABLE', 'This revision is unavailable.')
            const { source, width, height, rotation, fill, layer_document, media_document } = saved.snapshot
            next = { ...next, source, width, height, rotation, fill, layer_document, media_document }
            break
          }
          default:
            throw new RequestError(422, 'INVALID_FRAME_ACTION', 'Choose a valid frame action.')
        }
        const content = ['source', 'width', 'height', 'rotation', 'fill', 'layer_document', 'media_document'] as const
        const approval = current.approval === 'approved' && content.some(key => current[key] !== next[key])
          ? 'needs-review' : current.approval
        await sql`UPDATE designdesk.frames SET page_id = ${next.page_id}, title = ${next.title}, x = ${next.x}, y = ${next.y},
          width = ${next.width}, height = ${next.height}, rotation = ${next.rotation}, fill = ${next.fill},
          source = ${next.source}, layer_document = ${next.layer_document}::text::jsonb, media_document = ${next.media_document}::text::jsonb,
          hidden = ${Boolean(next.hidden)}, locked = ${Boolean(next.locked)}, locked_by = ${next.locked_by},
          approval = ${approval}, revision = revision + 1 WHERE canvas_id = ${canvas} AND id = ${current.id}`
        const saved = await frame(sql, canvas, current.id, true)
        await recordFrameVersion(sql, saved, actor, action)
        return { frame: saved, page: saved.page_id }
      })
    },
  }
}
