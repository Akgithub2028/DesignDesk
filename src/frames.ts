import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { changeFrameStream, frameSourceLimit, requireIdleFrame } from './frame-streams.js'
import { frameVersion, recordFrameVersion, reversalVersion } from './frame-history.js'
import { snapCoordinate } from './guides.js'
import { changeLayerDocument, copyLayerDocument, frameLayers } from './layers.js'
import { RequestError } from './http.js'

export type Frame = {
  id: string
  page_id: string
  title: string
  x: number
  y: number
  width: number
  height: number
  rotation: number
  fill: string
  source: string
  layer_document: string
  media_document: string
  hidden: number
  locked: number
  locked_by: string | null
  revision: number
  approval: 'draft' | 'approved' | 'needs-review'
  approved_revision: number | null
  approved_by: string | null
}
export type FrameSummary = Omit<Frame, 'source' | 'locked_by' | 'layer_document' | 'media_document'>

const frameCapacity = 100
const summary = 'id, page_id, title, x, y, width, height, rotation, fill, hidden, locked, revision, approval, approved_revision, approved_by'

function unavailable() {
  return new RequestError(404, 'FRAME_UNAVAILABLE', 'This frame is unavailable.')
}

function requirePage(database: DatabaseSync, canvas: string, input: unknown) {
  if (typeof input !== 'string' ||
    !database.prepare('SELECT 1 FROM pages WHERE canvas_id = ? AND id = ? AND archived = 0').get(canvas, input)) {
    throw new RequestError(404, 'PAGE_UNAVAILABLE', 'This page is unavailable.')
  }
  return input
}

export function getFrame(database: DatabaseSync, canvas: string, frame: string) {
  const result = database.prepare(`
    SELECT ${summary}, source, locked_by, layer_document, media_document FROM frames WHERE canvas_id = ? AND id = ?
    AND EXISTS (SELECT 1 FROM pages WHERE pages.id = frames.page_id AND pages.archived = 0)
  `)
    .get(canvas, frame) as Frame | undefined
  if (!result) throw unavailable()
  return result
}

export function listFrames(database: DatabaseSync, canvas: string, page: string) {
  requirePage(database, canvas, page)
  return database.prepare(`SELECT ${summary} FROM frames WHERE canvas_id = ? AND page_id = ? ORDER BY rowid`)
    .all(canvas, page) as FrameSummary[]
}

function requireCapacity(database: DatabaseSync, canvas: string, page: string, extra = 1) {
  const count = Number(database.prepare('SELECT count(*) AS total FROM frames WHERE canvas_id = ? AND page_id = ?')
    .get(canvas, page)?.total)
  if (count + extra > frameCapacity) throw new RequestError(409, 'FRAME_LIMIT', 'A page can hold up to 100 frames.')
}

function numeric(value: unknown, previous: number, low: number, high: number) {
  if (value === undefined) return previous
  const number = typeof value === 'number' || (typeof value === 'string' && value.trim()) ? Number(value) : NaN
  if (!Number.isFinite(number) || number < low || number > high) {
    throw new RequestError(422, 'INVALID_GEOMETRY', `Enter a finite value from ${low} to ${high}.`)
  }
  return number
}

export function readDesign(fields: Record<string, unknown>, previous?: Frame) {
  const name = fields.title === undefined ? previous?.title : fields.title
  const title = typeof name === 'string' ? name.trim() : ''
  if (!title || title.length > 120) throw new RequestError(422, 'INVALID_FRAME_NAME', 'Enter a frame name of 1–120 characters.')
  const fill = fields.fill === undefined ? previous?.fill ?? '#ffffff' : fields.fill
  if (typeof fill !== 'string' || !/^#[0-9a-f]{6}$/i.test(fill)) {
    throw new RequestError(422, 'INVALID_FRAME_FILL', 'Enter a six-digit hex fill color.')
  }
  const source = fields.source === undefined ? previous?.source ?? '' : fields.source
  if (typeof source !== 'string' || Buffer.byteLength(source) > frameSourceLimit) {
    throw new RequestError(422, 'FRAME_CONTENT_LIMIT', 'Keep the frame source within 24 KiB.')
  }
  return {
    title, fill: fill.toLowerCase(), source,
    x: numeric(fields.x, previous?.x ?? 24, -8192, 8192),
    y: numeric(fields.y, previous?.y ?? 24, -8192, 8192),
    width: numeric(fields.width, previous?.width ?? 360, 1, 4096),
    height: numeric(fields.height, previous?.height ?? 240, 1, 4096),
    rotation: numeric(fields.rotation, previous?.rotation ?? 0, -360, 360),
  }
}

function insertFrame(database: DatabaseSync, id: string, canvas: string, page: string, design: ReturnType<typeof readDesign>, hidden = 0, layers = '[]') {
  database.prepare(`
    INSERT INTO frames (id, canvas_id, page_id, title, x, y, width, height, rotation, fill, source, hidden, layer_document)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, canvas, page, design.title, design.x, design.y, design.width, design.height, design.rotation, design.fill, design.source, hidden, layers)
}

export function createFrameWithLayers(database: DatabaseSync, canvas: string, page: string, actor: string,
  fields: Record<string, unknown>, layers: string, restored?: { id: string, revision: number }) {
  requirePage(database, canvas, page)
  requireCapacity(database, canvas, page)
  const id = restored?.id ?? randomUUID()
  insertFrame(database, id, canvas, page, readDesign(fields), 0, layers)
  if (restored) database.prepare('UPDATE frames SET revision = ? WHERE id = ?').run(restored.revision, id)
  recordFrameVersion(database, id, actor, 'create')
  return id
}

export function copyPageFrames(database: DatabaseSync, from: string, sourcePage: string, to: string, targetPage: string,
  frameIds?: Map<string, string>, layerIds?: Map<string, string>, visibleOnly = false) {
  const original = database.prepare(`SELECT ${summary}, source, layer_document, media_document FROM frames WHERE canvas_id = ? AND page_id = ? ORDER BY rowid`)
    .all(from, sourcePage) as Frame[]
  for (const frame of original) {
    if (visibleOnly && frame.hidden) continue
    const id = randomUUID()
    const layers = copyLayerDocument(frameLayers(frame.layer_document), layerIds, visibleOnly)
    insertFrame(database, id, to, targetPage, frame, frame.hidden, layers)
    frameIds?.set(frame.id, id)
    if (from === to && !visibleOnly) database.prepare('UPDATE frames SET media_document = ? WHERE id = ?').run(frame.media_document, id)
    recordFrameVersion(database, id, null, 'copy')
  }
}

export function preparePageDeletion(database: DatabaseSync, canvas: string, source: string, destination: unknown, actor: string) {
  const frames = listFrames(database, canvas, source)
  if (!frames.length) return
  if (frames.some(frame => frame.locked)) throw new RequestError(409, 'FRAME_LOCKED', 'Unlock frames before removing their page.')
  if (!destination || destination === source) {
    throw new RequestError(409, 'PAGE_HAS_FRAMES', 'Choose another page to receive these frames before deleting this page.')
  }
  for (const frame of frames) requireIdleFrame(database, frame.id)
  const page = requirePage(database, canvas, destination)
  requireCapacity(database, canvas, page, frames.length)
  database.prepare('UPDATE frames SET page_id = ?, revision = revision + 1 WHERE canvas_id = ? AND page_id = ?')
    .run(page, canvas, source)
  for (const frame of frames) recordFrameVersion(database, frame.id, actor, 'page-transfer')
}

// The caller resolves canvas edit access inside the same write transaction.
export function changeFrame(database: DatabaseSync, canvas: string, actor: string, owner: boolean, fields: Record<string, unknown>, componentLayers?: string) {
  if (fields.action === 'create') {
    const page = requirePage(database, canvas, fields.page)
    requireCapacity(database, canvas, page)
    const id = randomUUID()
    insertFrame(database, id, canvas, page, readDesign(fields))
    recordFrameVersion(database, id, actor, 'create')
    return { frame: getFrame(database, canvas, id), page }
  }
  if (typeof fields.frame !== 'string') throw unavailable()
  const frame = getFrame(database, canvas, fields.frame)
  if (fields.revision !== frame.revision && fields.revision !== String(frame.revision)) {
    throw new RequestError(409, 'STALE_FRAME', 'The frame changed in another session. Reload and try again.')
  }
  const action = fields.action
  if (frame.locked && (action !== 'unlock' || (!owner && frame.locked_by !== actor))) {
    throw new RequestError(409, 'FRAME_LOCKED', 'This frame is locked.')
  }

  if (action === 'stream-begin' || action === 'stream-chunk' || action === 'stream-end' || action === 'stream-cancel') {
    const result = changeFrameStream(database, frame, actor, fields, (source, offsets) => {
      database.prepare('UPDATE frames SET source = ?, approval = ?, revision = revision + 1 WHERE id = ?')
        .run(source, nextApproval(frame, { ...frame, source }), frame.id)
      recordFrameVersion(database, frame.id, actor, 'stream-end')
      database.prepare('UPDATE frame_versions SET stream_offsets = ? WHERE frame_id = ? AND revision = ?')
        .run(offsets, frame.id, frame.revision + 1)
      return getFrame(database, canvas, frame.id)
    })
    return { ...result, page: frame.page_id }
  }
  requireIdleFrame(database, frame.id)

  switch (action) {
    case 'layer': {
      const changed = changeLayerDocument(frame.layer_document, fields)
      if (changed === frame.layer_document) return { frame, page: frame.page_id }
      database.prepare(`
        UPDATE frames SET layer_document = ?, approval = ?, revision = revision + 1 WHERE canvas_id = ? AND id = ?
      `).run(changed, nextApproval(frame, { ...frame, layer_document: changed }), canvas, frame.id)
      break
    }
    case 'edit': {
      const data = readDesign(fields, frame)
      if (fields.snap === true || fields.snap === 'on') {
        if (fields.x !== undefined) data.x = snapCoordinate(database, canvas, frame.page_id, 'x', data.x)
        if (fields.y !== undefined) data.y = snapCoordinate(database, canvas, frame.page_id, 'y', data.y)
      }
      const layerDocument = componentLayers ?? frame.layer_document
      const approval = nextApproval(frame, { ...data, layer_document: layerDocument })
      database.prepare(`
        UPDATE frames SET title = ?, x = ?, y = ?, width = ?, height = ?, rotation = ?, fill = ?, source = ?, layer_document = ?,
          approval = ?, revision = revision + 1 WHERE canvas_id = ? AND id = ?
      `).run(data.title, data.x, data.y, data.width, data.height, data.rotation, data.fill, data.source, layerDocument, approval, canvas, frame.id)
      break
    }
    case 'transfer': {
      const page = requirePage(database, canvas, fields.page)
      if (page === frame.page_id) return { frame, page }
      requireCapacity(database, canvas, page)
      database.prepare('UPDATE frames SET page_id = ?, revision = revision + 1 WHERE canvas_id = ? AND id = ?')
        .run(page, canvas, frame.id)
      break
    }
    case 'undo':
    case 'redo': {
      const version = reversalVersion(database, frame.id, frame.revision, actor, action)
      const page = version.page_id ?? frame.page_id
      if (page !== frame.page_id) {
        requirePage(database, canvas, page)
        requireCapacity(database, canvas, page)
      }
      database.prepare(`
        UPDATE frames SET title = ?, x = ?, y = ?, source = ?, width = ?, height = ?, rotation = ?, fill = ?, layer_document = ?, media_document = ?,
          approval = ?, page_id = ?, revision = revision + 1 WHERE canvas_id = ? AND id = ?
      `).run(version.title, version.x, version.y, version.source, version.width, version.height, version.rotation,
        version.fill, version.layer_document, version.media_document, nextApproval(frame, version), page, canvas, frame.id)
      break
    }
    case 'restore': {
      const restored = frameVersion(database, frame.id, fields.version)
      database.prepare(`
        UPDATE frames SET source = ?, width = ?, height = ?, rotation = ?, fill = ?, layer_document = ?, media_document = ?, approval = ?,
          revision = revision + 1 WHERE canvas_id = ? AND id = ?
      `).run(restored.source, restored.width, restored.height, restored.rotation, restored.fill, restored.layer_document, restored.media_document,
        nextApproval(frame, restored), canvas, frame.id)
      break
    }
    case 'approve':
    case 'revoke-approval': {
      const approve = action === 'approve'
      database.prepare(`
        UPDATE frames SET approval = ?, approved_revision = ?, approved_by = ?, revision = revision + 1
        WHERE canvas_id = ? AND id = ?
      `).run(approve ? 'approved' : 'draft', approve ? frame.revision : null, approve ? actor : null, canvas, frame.id)
      break
    }
    case 'lock':
    case 'unlock': {
      const lock = fields.action === 'lock'
      database.prepare('UPDATE frames SET locked = ?, locked_by = ?, revision = revision + 1 WHERE canvas_id = ? AND id = ?')
        .run(Number(lock), lock ? actor : null, canvas, frame.id)
      break
    }
    case 'hide':
    case 'show':
      database.prepare('UPDATE frames SET hidden = ?, revision = revision + 1 WHERE canvas_id = ? AND id = ?')
        .run(Number(fields.action === 'hide'), canvas, frame.id)
      break
    case 'delete':
      if (fields.confirm !== true && fields.confirm !== 'delete') {
        throw new RequestError(422, 'CONFIRM_FRAME_DELETE', 'Confirm that you want to delete this frame.')
      }
      database.prepare('DELETE FROM frames WHERE canvas_id = ? AND id = ?').run(canvas, frame.id)
      return { page: frame.page_id }
    default:
      throw new RequestError(422, 'INVALID_FRAME_ACTION', 'Choose a valid frame action.')
  }
  recordFrameVersion(database, frame.id, actor, action)
  const result = getFrame(database, canvas, frame.id)
  return { frame: result, page: result.page_id }
}

function nextApproval(frame: Frame, design: Pick<Frame, 'source' | 'width' | 'height' | 'rotation' | 'fill' | 'layer_document'> & { media_document?: string }) {
  const changed = design.layer_document !== frame.layer_document || design.source !== frame.source || design.width !== frame.width || design.height !== frame.height ||
    design.rotation !== frame.rotation || design.fill !== frame.fill
  return (changed || (design.media_document !== undefined && design.media_document !== frame.media_document)) && frame.approval === 'approved' ? 'needs-review' : frame.approval
}
