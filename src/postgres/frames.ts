import { saveWithReceipt } from './save-receipts.js'
import { randomUUID } from 'node:crypto'
import type { Sql, TransactionSql } from 'postgres'
import { readMediaAttachment } from '../frame-media.js'
import { readDesign } from '../frames.js'
import type { Frame } from '../frames.js'
import { RequestError } from '../http.js'
import { changeLayerDocument, copyLayerDocument, frameLayers, locateLayer } from '../layers.js'
import { getCanvas, lockCanvasForEdit } from './canvases.js'
import { snapGuide } from './guides.js'
import { changeFrameStream, requireIdleFrame } from './frame-streams.js'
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

export async function readPostgresFrame(sql: Sql | TransactionSql, canvas: string, id: unknown, editor: boolean) {
  if (!isEditorId(id)) throw unavailable()
  const [result] = await sql<Frame[]>`
    SELECT ${frameColumns(sql)} FROM designdesk.frames f
    JOIN designdesk.pages p ON p.canvas_id = f.canvas_id AND p.id = f.page_id
    WHERE f.canvas_id = ${canvas} AND f.id = ${id} AND NOT p.archived AND NOT f.archived AND (${editor} OR NOT f.hidden)
  `
  if (!result) throw unavailable()
  return result
}

export async function recordFrameVersion(sql: TransactionSql, frame: Frame, actor: string, operation: string, offsets: number[] = []) {
  await sql`
    INSERT INTO designdesk.frame_versions (frame_id, revision, author_id, timestamp, operation, snapshot, stream_offsets)
    VALUES (${frame.id}, ${frame.revision}, ${actor}, ${Date.now()}, ${operation}, ${sql.json(frame)}, ${sql.json(offsets)})
  `
  await sql`DELETE FROM designdesk.frame_versions
    WHERE frame_id = ${frame.id} AND revision <= ${frame.revision - 50}
      AND revision IS DISTINCT FROM ${frame.approved_revision}::integer`
}

async function capacity(sql: TransactionSql, canvas: string, page: string, extra = 1) {
  const [row] = await sql<{ full: boolean }[]>`
    SELECT count(*) + ${extra} > 100 AS full FROM designdesk.frames WHERE canvas_id = ${canvas} AND page_id = ${page} AND NOT archived
  `
  if (row?.full) throw new RequestError(409, 'FRAME_LIMIT', 'A page can hold up to 100 frames.')
}

export async function insertFrame(sql: TransactionSql, canvas: string, page: string, actor: string,
  design: ReturnType<typeof readDesign>, layers = '[]', media = '{}', hidden = false) {
  await capacity(sql, canvas, page)
  const id = randomUUID()
  await sql`
    INSERT INTO designdesk.frames (id, canvas_id, page_id, title, x, y, width, height, rotation, fill, source, layer_document, media_document, hidden)
    VALUES (${id}, ${canvas}, ${page}, ${design.title}, ${design.x}, ${design.y},
      ${design.width}, ${design.height}, ${design.rotation}, ${design.fill}, ${design.source}, ${layers}::text::jsonb, ${media}::text::jsonb, ${hidden})
  `
  const created = await readPostgresFrame(sql, canvas, id, true)
  await recordFrameVersion(sql, created, actor, 'create')
  return created
}

export async function copyFrames(sql: TransactionSql,
  from: { canvas: string, page: string, includeHidden?: boolean }, to: { canvas: string, page: string },
  actor: string, assets?: Map<string, string>) {
  const frames = await sql<Frame[]>`SELECT ${frameColumns(sql)} FROM designdesk.frames f
    WHERE f.canvas_id = ${from.canvas} AND f.page_id = ${from.page} AND NOT f.archived
      AND (${from.includeHidden ?? true} OR NOT f.hidden) ORDER BY f.created_order`
  for (const item of frames) {
    const media = JSON.parse(item.media_document) as { font?: string | null, image?: string | null }
    if (assets) {
      for (const kind of ['font', 'image'] as const) {
        if (media[kind]) media[kind] = assets.get(media[kind]) ?? null
      }
    }
    await insertFrame(sql, to.canvas, to.page, actor, item,
      copyLayerDocument(frameLayers(item.layer_document)), JSON.stringify(media), Boolean(item.hidden))
  }
}

export async function transferPageFrames(sql: TransactionSql, canvas: string, source: string, requested: unknown, actor: string) {
  const rows = await sql<Frame[]>`SELECT ${frameColumns(sql)} FROM designdesk.frames f
    WHERE f.canvas_id = ${canvas} AND f.page_id = ${source} AND NOT f.archived`
  if (!rows.length) return []
  if (rows.some(row => row.locked)) throw new RequestError(409, 'FRAME_LOCKED', 'Unlock frames before removing their page.')
  if (!requested || requested === source) {
    throw new RequestError(409, 'PAGE_HAS_FRAMES', 'Choose another page to receive these frames before deleting this page.')
  }
  for (const row of rows) await requireIdleFrame(sql, row.id)
  const destination = await requirePage(sql, canvas, requested)
  await capacity(sql, canvas, destination, rows.length)
  await sql`UPDATE designdesk.frames SET page_id = ${destination}, revision = revision + 1
    WHERE canvas_id = ${canvas} AND page_id = ${source} AND NOT archived`
  for (const row of rows) await recordFrameVersion(sql, { ...row, page_id: destination, revision: row.revision + 1 }, actor, 'page-transfer')
  return rows.map(row => ({ id: row.id, revision: row.revision + 1, page: destination }))
}

export type FramePlacement = { id: string, revision: number, page: string }

export async function pageFramePlacements(sql: TransactionSql, canvas: string, page: string) {
  return [...await sql<FramePlacement[]>`SELECT id, revision, page_id AS page FROM designdesk.frames
    WHERE canvas_id = ${canvas} AND page_id = ${page} AND NOT archived ORDER BY id`]
}

export async function reverseFramePlacement(sql: TransactionSql, canvas: string, current: FramePlacement,
  destination: string, actor: string, archive?: boolean) {
  const [row] = await sql<(Frame & { archived: boolean })[]>`SELECT ${frameColumns(sql)}, f.archived FROM designdesk.frames f
    WHERE f.id = ${current.id} AND f.canvas_id = ${canvas} AND f.page_id = ${current.page} AND f.revision = ${current.revision}`
  if (!row || row.locked || (archive !== undefined && row.archived === archive)) {
    throw new RequestError(409, 'PAGE_REVERSAL_CONFLICT', 'A frame changed since the page edit.')
  }
  await requireIdleFrame(sql, row.id)
  if (!archive && (row.archived || destination !== row.page_id)) await capacity(sql, canvas, destination)
  await sql`UPDATE designdesk.frames SET archived = ${archive ?? row.archived}, page_id = ${destination}, revision = revision + 1
    WHERE id = ${row.id} AND canvas_id = ${canvas}`
  const { archived, ...design } = row
  void archived
  await recordFrameVersion(sql, { ...design, page_id: destination, revision: row.revision + 1 }, actor, 'page-reversal')
  return { id: row.id, revision: row.revision + 1, page: destination }
}

async function savedRevision(sql: TransactionSql, id: string, value: unknown, step: string | null = null) {
  if ((typeof value !== 'string' && typeof value !== 'number') ||
      !/^\d{1,10}$/.test(String(value)) || Number(value) > 2147483647) {
    throw new RequestError(422, 'INVALID_FRAME_REVISION', 'Choose an available frame revision.')
  }
  const [saved] = await sql<{ snapshot: Frame, stream_offsets: number[] }[]>`SELECT snapshot, stream_offsets FROM designdesk.frame_versions
    WHERE frame_id = ${id} AND revision = ${Number(value)}`
  if (!saved) throw new RequestError(404, 'FRAME_VERSION_UNAVAILABLE', 'This revision is unavailable.')
  if (step === null) return saved.snapshot
  const offset = /^\d+$/.test(step) ? saved.stream_offsets[Number(step) - 1] : undefined
  if (offset === undefined) throw new RequestError(404, 'REPLAY_STEP_UNAVAILABLE', 'This replay step is unavailable.')
  return { ...saved.snapshot, source: saved.snapshot.source.slice(0, offset) }
}

function requireCurrentRevision(current: Frame, revision: unknown) {
  if (revision !== current.revision && revision !== String(current.revision)) {
    throw new RequestError(409, 'STALE_FRAME', 'The frame changed in another session. Reload and try again.')
  }
}

const contentFields = ['source', 'width', 'height', 'rotation', 'fill', 'layer_document', 'media_document'] as const

function nextApproval(current: Frame, next: Frame) {
  return current.approval === 'approved' && contentFields.some(key => current[key] !== next[key])
    ? 'needs-review' : current.approval
}


export function createPostgresFrames(pool: Sql) {
  return {
    focus(actor: string, canvas: string, query: URLSearchParams) {
      return pool.begin('isolation level repeatable read read only', async sql => {
        const design = await getCanvas(sql, actor, canvas)
        const requestedPage = query.get('page')
        const requestedFrame = query.get('frame')
        const requestedElement = query.get('element')
        const editor = design.role === 'owner' || design.role === 'edit'
        let current: Frame | undefined
        if (requestedFrame) {
          try {
            current = await readPostgresFrame(sql, canvas, requestedFrame, editor)
          } catch (error) {
            if (!(error instanceof RequestError) || error.status !== 404) throw error
          }
        }
        const target = current?.page_id ?? requestedPage
        const page = design.pages.find(entry => entry.id === target) ?? design.pages[0]
        const pageMatches = !target || target === page?.id
        const [layers] = page && !current && pageMatches
          ? await sql<{ document: string }[]>`SELECT layer_document::text AS document FROM designdesk.pages
              WHERE canvas_id = ${canvas} AND id = ${page.id}` : []
        const element = requestedElement && pageMatches && (!requestedFrame || current)
          ? locateLayer(frameLayers(current?.layer_document ?? layers?.document ?? '[]'), requestedElement)?.layer.id : undefined
        return { canvas: design, page, frame: current, element,
          unavailableTarget: !pageMatches || Boolean(requestedFrame && !current) || Boolean(requestedElement && !element) }
      })
    },
    review(actor: string, canvas: string, action: unknown, entries: unknown) {
      if ((action !== 'approve' && action !== 'revoke-approval') || !Array.isArray(entries) || !entries.length || entries.length > 25) {
        throw new RequestError(422, 'INVALID_FRAME_REVIEW', 'Choose up to 25 frames and a review action.')
      }
      const targets = new Map<string, unknown>()
      for (const entry of entries) {
        if (!isEditorId(entry?.frame) || targets.has(entry.frame)) {
          throw new RequestError(422, 'INVALID_FRAME_REVIEW', 'Choose each frame once.')
        }
        targets.set(entry.frame, entry.revision)
      }
      return pool.begin(async sql => {
        await lockCanvasForEdit(sql, actor, canvas)
        const reviewed = []
        for (const [id, revision] of targets) {
          const current = await readPostgresFrame(sql, canvas, id, true)
          requireCurrentRevision(current, revision)
          if (current.locked) throw new RequestError(409, 'FRAME_LOCKED', 'This frame is locked.')
          await requireIdleFrame(sql, id)
          const approve = action === 'approve'
          await sql`UPDATE designdesk.frames SET approval = ${approve ? 'approved' : 'draft'},
            approved_revision = ${approve ? current.revision : null}, approved_by = ${approve ? actor : null},
            revision = revision + 1 WHERE canvas_id = ${canvas} AND id = ${id}`
          const saved = await readPostgresFrame(sql, canvas, id, true)
          await recordFrameVersion(sql, saved, actor, action)
          reviewed.push(saved)
        }
        await sql`UPDATE designdesk.canvases SET updated_at = ${Date.now()} WHERE id = ${canvas}`
        return { frames: reviewed }
      })
    },

    preview(actor: string, canvas: string, id: string, revision: string | null) {
      return pool.begin('isolation level repeatable read read only', async sql => {
        const design = await getCanvas(sql, actor, canvas)
        const current = await readPostgresFrame(sql, canvas, id, design.role === 'owner' || design.role === 'edit')
        return revision === null ? current : savedRevision(sql, current.id, revision)
      })
    },

    handoff(actor: string, canvas: string, id: string, revision: string | null) {
      return pool.begin('isolation level repeatable read read only', async sql => {
        const design = await getCanvas(sql, actor, canvas)
        const current = await readPostgresFrame(sql, canvas, id, design.role === 'owner' || design.role === 'edit')
        await requireIdleFrame(sql, id)
        if (current.approval !== 'approved' || String(current.approved_revision) !== revision) {
          throw new RequestError(409, 'APPROVAL_STALE', 'This revision is no longer approved for handoff.')
        }
        return { frame: await savedRevision(sql, id, revision) }
      })
    },

    read(actor: string, canvas: string, id?: string, page?: string | null, history = false, revision: string | null = null, approved = false, step: string | null = null) {
      return pool.begin('isolation level repeatable read read only', async sql => {
        const design = await getCanvas(sql, actor, canvas)
        const editor = design.role === 'owner' || design.role === 'edit'
        if (id) {
          const current = await readPostgresFrame(sql, canvas, id, editor)
          if (!history) return { frame: revision === null ? current : await savedRevision(sql, current.id, revision, step) }
          const versions = await sql<{ revision: number, timestamp: string, operation: string, author: string | null, steps: number }[]>`
            SELECT v.revision, v.timestamp, v.operation, a.name AS author, jsonb_array_length(v.stream_offsets) AS steps
            FROM designdesk.frame_versions v LEFT JOIN designdesk.accounts a ON a.id = v.author_id
            WHERE v.frame_id = ${current.id} ORDER BY v.revision DESC`
          return { history: versions.map(row => ({ ...row, timestamp: Number(row.timestamp), agent: null })) }
        }
        const active = await requirePage(sql, canvas, page ?? design.pages[0]?.id)
        const rows = await sql<Frame[]>`SELECT ${frameColumns(sql)} FROM designdesk.frames f
          WHERE f.canvas_id = ${canvas} AND f.page_id = ${active} AND NOT f.archived AND (${editor} OR NOT f.hidden)
            AND (NOT ${approved} OR f.approval = 'approved') ORDER BY f.created_order`
        return { frames: rows.map(({ source, layer_document, media_document, locked_by, ...summary }) => {
          void [source, layer_document, media_document, locked_by]
          return summary
        }) }
      })
    },

    write(actor: string, canvas: string, fields: Record<string, unknown>) {
      return pool.begin(async sql => {
        const access = await lockCanvasForEdit(sql, actor, canvas)
        return saveWithReceipt(sql, canvas, actor, 'frame', fields, async () => {
          const action = fields.action
          if (action === 'create') {
            const page = await requirePage(sql, canvas, fields.page)
            return { frame: await insertFrame(sql, canvas, page, actor, readDesign(fields)), page }
          }
          const current = await readPostgresFrame(sql, canvas, fields.frame, true)
          requireCurrentRevision(current, fields.revision)
          if (current.locked && (action !== 'unlock' || (access.role !== 'owner' && current.locked_by !== actor))) {
            throw new RequestError(409, 'FRAME_LOCKED', 'This frame is locked.')
          }
          if (action === 'stream-begin' || action === 'stream-chunk' || action === 'stream-end' || action === 'stream-cancel') {
            return changeFrameStream(sql, current, actor, action, fields, async (source, offsets) => {
              const approval = nextApproval(current, { ...current, source })
              await sql`UPDATE designdesk.frames SET source = ${source}, approval = ${approval}, revision = revision + 1
                WHERE canvas_id = ${canvas} AND id = ${current.id}`
              const saved = await readPostgresFrame(sql, canvas, current.id, true)
              await recordFrameVersion(sql, saved, actor, action, offsets)
              return saved
            })
          }
          await requireIdleFrame(sql, current.id)
          if (action === 'delete') {
            if (fields.confirm !== true && fields.confirm !== 'delete') {
              throw new RequestError(422, 'CONFIRM_FRAME_DELETE', 'Confirm that you want to delete this frame.')
            }
            await sql`DELETE FROM designdesk.frames WHERE canvas_id = ${canvas} AND id = ${current.id}`
            return { page: current.page_id }
          }
          let next = { ...current }
          switch (action) {
            case 'edit': {
              const design = readDesign(fields, current)
              if (fields.snap === true || fields.snap === 'on') {
                if (fields.x !== undefined) design.x = await snapGuide(sql, canvas, current.page_id, 'x', design.x)
                if (fields.y !== undefined) design.y = await snapGuide(sql, canvas, current.page_id, 'y', design.y)
              }
              next = { ...next, ...design }
              break
            }
            case 'undo':
            case 'redo': {
              const [change] = await sql<{ author_id: string | null, operation: string, snapshot: Frame }[]>`
                SELECT latest.author_id, latest.operation, previous.snapshot
                FROM designdesk.frame_versions latest JOIN designdesk.frame_versions previous
                  ON previous.frame_id = latest.frame_id AND previous.revision = latest.revision - 1
                WHERE latest.frame_id = ${current.id} AND latest.revision = ${current.revision}`
              const allowed = action === 'redo' ? ['undo'] : ['edit', 'layer', 'restore', 'redo', 'media', 'transfer']
              if (!change || change.author_id !== actor || !allowed.includes(change.operation)) {
                throw new RequestError(409, 'FRAME_REVERSAL_CONFLICT', 'The latest frame change cannot be reversed by this account.')
              }
              const { title, x, y, source, width, height, rotation, fill, layer_document, media_document, page_id } = change.snapshot
              if (page_id !== current.page_id) await capacity(sql, canvas, await requirePage(sql, canvas, page_id))
              next = { ...next, title, x, y, source, width, height, rotation, fill, layer_document, media_document, page_id }
              break
            }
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
              const { source, width, height, rotation, fill, layer_document, media_document } =
                await savedRevision(sql, current.id, fields.version)
              next = { ...next, source, width, height, rotation, fill, layer_document, media_document }
              break
            }
            default:
              throw new RequestError(422, 'INVALID_FRAME_ACTION', 'Choose a valid frame action.')
          }
          const approval = nextApproval(current, next)
          await sql`UPDATE designdesk.frames SET page_id = ${next.page_id}, title = ${next.title}, x = ${next.x}, y = ${next.y},
            width = ${next.width}, height = ${next.height}, rotation = ${next.rotation}, fill = ${next.fill},
            source = ${next.source}, layer_document = ${next.layer_document}::text::jsonb, media_document = ${next.media_document}::text::jsonb,
            hidden = ${Boolean(next.hidden)}, locked = ${Boolean(next.locked)}, locked_by = ${next.locked_by},
            approval = ${approval}, revision = revision + 1 WHERE canvas_id = ${canvas} AND id = ${current.id}`
          const saved = await readPostgresFrame(sql, canvas, current.id, true)
          await recordFrameVersion(sql, saved, actor, action)
          return { frame: saved, page: saved.page_id }
        })
      })
    },
  }
}
