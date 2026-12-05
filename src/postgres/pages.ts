import { saveWithReceipt } from './save-receipts.js'
import { randomUUID } from 'node:crypto'
import type { Sql, TransactionSql } from 'postgres'
import { RequestError } from '../http.js'
import type { FramePlacement } from './frames.js'
import type { Guide } from '../guides.js'
import { changeLayerDocument, copyLayerDocument, enclosePageLayers, frameLayers } from '../layers.js'
import { pageBackground, pageTitle } from '../pages.js'
import { changeGuide, insertGuide, readGuides } from './guides.js'
import { readDesign } from '../frames.js'
import { getCanvas, lockCanvasForEdit } from './canvases.js'
import { copyFrames, insertFrame, pageFramePlacements, requirePage, reverseFramePlacement, transferPageFrames } from './frames.js'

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

type PageState = {
  page: string, title?: string, background?: string | null, layers?: string, guide?: Guide | null,
  position?: number, archived?: boolean, order?: string[], frames?: FramePlacement[], enclosure?: FramePlacement,
}

function reversalConflict() {
  return new RequestError(409, 'PAGE_REVERSAL_CONFLICT', 'The latest matching change cannot be reversed by this account.')
}

async function sortPages(sql: TransactionSql, canvas: string, ids: unknown) {
  const rows = await sql<{ id: string }[]>`SELECT id FROM designdesk.pages WHERE canvas_id = ${canvas} AND NOT archived ORDER BY position`
  if (!Array.isArray(ids) || ids.length !== rows.length || new Set(ids).size !== rows.length ||
      rows.some(row => !ids.includes(row.id))) {
    throw new RequestError(422, 'INVALID_PAGE_ORDER', 'Provide each current page exactly once.')
  }
  const offset = await nextPosition(sql, canvas)
  await sql`UPDATE designdesk.pages SET position = position + ${offset} WHERE canvas_id = ${canvas} AND NOT archived`
  // Keep archived positions unoccupied while ordering the active pages.
  const archived = await sql<{ position: number }[]>`SELECT position FROM designdesk.pages WHERE canvas_id = ${canvas} AND archived`
  const reserved = new Set(archived.map(row => row.position))
  let position = 0
  for (const id of ids) {
    while (reserved.has(position)) position++
    await sql`UPDATE designdesk.pages SET position = ${position++} WHERE canvas_id = ${canvas} AND id = ${id}`
  }
  return rows.map(row => row.id)
}

async function reversePageChange(sql: TransactionSql, canvas: string, page: string, actor: string, action: string) {
  const category = action.slice(action.indexOf('-') + 1)
  const matching = category === 'layer' ? ['layer', 'enclose-layers']
    : category === 'guide' ? ['add-guide', 'delete-guide'] : ['rename', 'background', 'move', 'order', 'delete', 'add', 'duplicate']
  const [change] = await sql<{ revision: number, author_id: string | null, action: string, before_state: PageState | null, after_state: PageState }[]>`
    SELECT revision, author_id, action, before_state, after_state FROM designdesk.page_versions
    WHERE canvas_id = ${canvas} AND action = ANY(${[...matching, 'undo-' + category, 'redo-' + category]}::text[])
      AND (after_state->>'page' = ${page} OR after_state ? 'order' OR (${category} = 'page' AND after_state ? 'archived'))
    ORDER BY revision DESC LIMIT 1`
  if (!change?.before_state || change.author_id !== actor ||
      (action.startsWith('redo-') ? change.action !== 'undo-' + category : change.action === 'undo-' + category)) {
    throw reversalConflict()
  }
  const before = change.after_state
  const after = { ...change.before_state }
  if (after.page !== before.page) throw reversalConflict()
  if (after.layers !== undefined) {
    const current = await layerDocument(sql, canvas, after.page)
    if (before.layers === undefined || JSON.stringify(JSON.parse(current)) !== JSON.stringify(JSON.parse(before.layers))) {
      throw reversalConflict()
    }
    if (before.enclosure && after.enclosure) {
      after.enclosure = await reverseFramePlacement(sql, canvas, before.enclosure, after.page, actor, after.archived)
    }
    await sql`UPDATE designdesk.pages SET layer_document = ${after.layers}::text::jsonb WHERE canvas_id = ${canvas} AND id = ${after.page}`
  } else if ('guide' in after && 'guide' in before) {
    const guides = await readGuides(sql, canvas, after.page)
    if (before.guide) {
      const existing = guides.find(guide => guide.id === before.guide?.id)
      if (!existing || existing.axis !== before.guide.axis || existing.position !== before.guide.position) throw reversalConflict()
      await sql`DELETE FROM designdesk.page_guides WHERE canvas_id = ${canvas} AND page_id = ${after.page} AND id = ${existing.id}`
    }
    if (after.guide) {
      if (guides.length >= 50 || guides.some(guide => guide.id === after.guide?.id)) throw reversalConflict()
      await insertGuide(sql, canvas, after.page, after.guide)
    }
  } else if (after.title !== undefined) {
    const rows = await sql`UPDATE designdesk.pages SET title = ${after.title} WHERE canvas_id = ${canvas}
      AND id = ${after.page} AND title = ${before.title ?? ''} AND NOT archived RETURNING id`
    if (!rows.length) throw reversalConflict()
  } else if ('background' in after) {
    const rows = await sql`UPDATE designdesk.pages SET background = ${after.background ?? null} WHERE canvas_id = ${canvas}
      AND id = ${after.page} AND background IS NOT DISTINCT FROM ${before.background ?? null} AND NOT archived RETURNING id`
    if (!rows.length) throw reversalConflict()
  } else if (after.order && before.order) {
    const current = await sql<{ id: string }[]>`SELECT id FROM designdesk.pages WHERE canvas_id = ${canvas} AND NOT archived ORDER BY position`
    if (current.map(row => row.id).join(',') !== before.order.join(',')) throw reversalConflict()
    await sortPages(sql, canvas, after.order)
  } else if (after.archived !== undefined && before.archived !== undefined &&
      after.position !== undefined && before.position !== undefined && after.frames && before.frames) {
    const id = after.page
    const [pageState] = await sql<{ archived: boolean, position: number }[]>`SELECT archived, position
      FROM designdesk.pages WHERE canvas_id = ${canvas} AND id = ${id}`
    const pages = await sql<{ id: string, position: number }[]>`SELECT id, position FROM designdesk.pages WHERE canvas_id = ${canvas} AND NOT archived`
    const later = await sql`SELECT revision FROM designdesk.page_versions WHERE canvas_id = ${canvas}
      AND revision > ${change.revision} AND after_state->>'page' = ${id} LIMIT 1`
    const occupied = await sql`SELECT id FROM designdesk.pages WHERE canvas_id = ${canvas} AND id <> ${id} AND position = ${after.position}`
    if (pageState?.archived !== before.archived || pageState.position !== before.position || later.length || occupied.length ||
        (after.archived ? pages.length <= 1 : pages.length >= 100)) throw reversalConflict()

    const present = await pageFramePlacements(sql, canvas, id)
    const expected = before.frames.filter(item => item.page === id)
    const key = (item: FramePlacement) => item.id + ':' + item.revision
    if (present.map(key).sort().join(',') !== expected.map(key).sort().join(',')) throw reversalConflict()
    const matched: FramePlacement[] = []
    for (const desired of after.frames) {
      const current = before.frames.find(item => item.id === desired.id)
      if (!current) throw reversalConflict()
      if (current.page !== desired.page) {
        if (desired.page !== id) await requirePage(sql, canvas, desired.page)
        matched.push(await reverseFramePlacement(sql, canvas, current, desired.page, actor))
      } else {
        matched.push(current)
      }
    }
    after.frames = matched
    await sql`UPDATE designdesk.pages SET archived = ${after.archived}, position = ${after.position}
      WHERE canvas_id = ${canvas} AND id = ${id}`
  } else {
    throw reversalConflict()
  }
  return { before, after }
}

export function createPostgresPages(pool: Sql) {
  return {
    read(actor: string, canvas: string, active: string | null) {
      return pool.begin('isolation level repeatable read read only', async sql => {
        const { pages, pageRevision: revision } = await getCanvas(sql, actor, canvas)
        if (active === null) return { pages, revision }
        await requirePage(sql, canvas, active)
        return { pages, revision, layerDocument: await layerDocument(sql, canvas, active), guides: await readGuides(sql, canvas, active) }
      })
    },

    write(actor: string, canvas: string, fields: Record<string, unknown>) {
      return pool.begin(async sql => {
        const { pages, pageRevision } = await lockCanvasForEdit(sql, actor, canvas)
        return saveWithReceipt(sql, canvas, actor, 'page', fields, async () => {
          if (fields.revision !== pageRevision && fields.revision !== String(pageRevision)) {
            throw new RequestError(409, 'STALE_PAGES', 'Pages changed in another session. Reload and try again.')
          }
          const action = fields.action === 'layer' && fields.operation === 'enclose' ? 'enclose-layers' : fields.action
          const index = pages.findIndex(page => page.id === fields.page)
          const selected = pages[index]
          let active = selected?.id ?? pages[0]?.id
          let before: PageState | null
          let after: PageState
          let changedLayers: string | undefined
          let newFrame: string | undefined
          if (action === 'add' || action === 'duplicate') {
            if (pages.length >= 100) throw new RequestError(409, 'PAGE_LIMIT', 'This canvas already has 100 pages.')
            const template = action === 'duplicate' ? await requirePage(sql, canvas, fields.page) : null
            const name = template && selected ? selected.title.slice(0, 113) + ' (copy)' : pageTitle(fields.title)
            const layers = template ? copyLayerDocument(frameLayers(await layerDocument(sql, canvas, template))) : '[]'
            active = randomUUID()
            const position = await nextPosition(sql, canvas)
            await sql`INSERT INTO designdesk.pages (id, canvas_id, title, position, background, layer_document)
              VALUES (${active}, ${canvas}, ${name}, ${position}, ${template ? selected?.background ?? null : null}, ${layers}::text::jsonb)`
            if (template) {
              await copyFrames(sql, { canvas, page: template }, { canvas, page: active }, actor)
              for (const guide of await readGuides(sql, canvas, template)) {
                await insertGuide(sql, canvas, active, { ...guide, id: randomUUID() })
              }
            }
            const placements = await pageFramePlacements(sql, canvas, active)
            before = { page: active, position, archived: true, frames: placements }
            after = { page: active, position, archived: false, frames: placements }
          } else if (action === 'undo-page' || action === 'redo-page') {
            if (!active) throw reversalConflict()
            const reversal = await reversePageChange(sql, canvas, active, actor, action)
            before = reversal.before
            after = reversal.after
            active = after.archived ? pages.find(entry => entry.id !== after.page)?.id : after.page
          } else if (action === 'order') {
            const order = await sortPages(sql, canvas, fields.pages)
            before = { page: active!, order }
            after = { page: active!, order: fields.pages as string[] }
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
                const order = pages.map(item => item.id)
                order[index] = peer.id
                order[target] = page
                before = { page, order: await sortPages(sql, canvas, order) }
                after = { page, order }
                break
              }
              case 'add-guide':
              case 'delete-guide':
                ({ before, after } = await changeGuide(sql, canvas, page, fields))
                break
              case 'undo-guide':
              case 'redo-guide':
              case 'undo-layer':
              case 'redo-layer':
                ({ before, after } = await reversePageChange(sql, canvas, page, actor, action))
                changedLayers = after.layers
                if (after.enclosure && !after.archived) newFrame = after.enclosure.id
                break
              case 'enclose-layers': {
                const original = await layerDocument(sql, canvas, page)
                const artwork = enclosePageLayers(original, fields.layers)
                const enclosed = await insertFrame(sql, canvas, page, actor,
                  readDesign({ ...artwork.bounds, title: fields.title ?? 'Enclosed graphics' }), artwork.selected)
                await sql`UPDATE designdesk.pages SET layer_document = ${artwork.remaining}::text::jsonb
                  WHERE canvas_id = ${canvas} AND id = ${page}`
                const enclosure = { id: enclosed.id, revision: enclosed.revision, page }
                before = { page, layers: original, enclosure, archived: true }
                after = { page, layers: artwork.remaining, enclosure, archived: false }
                newFrame = enclosed.id
                break
              }
              case 'delete': {
                if (pages.length <= 1) throw new RequestError(409, 'LAST_PAGE', 'Keep at least one page in the canvas.')
                if (fields.confirm !== true && fields.confirm !== 'delete') {
                  throw new RequestError(422, 'CONFIRM_PAGE_DELETE', 'Confirm that you want to delete this page.')
                }
                const previous = await pageFramePlacements(sql, canvas, page)
                const moved = await transferPageFrames(sql, canvas, page, fields.destination, actor)
                const position = await nextPosition(sql, canvas)
                await sql`UPDATE designdesk.pages SET archived = true, position = ${position}
                  WHERE canvas_id = ${canvas} AND id = ${page}`
                before = { page, position: selected.position, archived: false, frames: previous }
                after = { page, position, archived: true, frames: moved }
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
          return { pages: saved.pages, active, revision, layerDocument: changedLayers, frame: newFrame }
        })
      })
    },
  }
}
