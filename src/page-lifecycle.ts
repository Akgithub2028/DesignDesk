import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { requireIdleFrame } from './frame-streams.js'
import { recordFrameVersion } from './frame-history.js'
import { reversalConflict } from './page-history.js'
import type { Page } from './pages.js'
import type { PageEdit } from './page-history.js'

type Placement = { id: string, page_id: string, revision: number }
type PageState = { archived: boolean, index: number, content: string, placements: Placement[] }

export function capturePage(database: DatabaseSync, canvas: string, page: string, index: number, moved: string[] = []): PageState {
  const entry = database.prepare('SELECT title, background, layer_document, archived FROM pages WHERE canvas_id = ? AND id = ?')
    .get(canvas, page)
  if (!entry) throw reversalConflict()
  const frames = database.prepare('SELECT id, revision FROM frames WHERE canvas_id = ? AND page_id = ? ORDER BY id').all(canvas, page)
  const guides = database.prepare('SELECT id, axis, position FROM page_guides WHERE canvas_id = ? AND page_id = ? ORDER BY id').all(canvas, page)
  const placements = moved.map(id => {
    const frame = database.prepare('SELECT id, page_id, revision FROM frames WHERE canvas_id = ? AND id = ?').get(canvas, id)
    if (!frame) throw reversalConflict()
    return frame as Placement
  })
  const content = createHash('sha256').update(JSON.stringify([entry.title, entry.background, entry.layer_document, frames, guides])).digest('hex')
  return { archived: Boolean(entry.archived), index, content, placements }
}

export function archivePage(database: DatabaseSync, canvas: string, page: string, sequence: number) {
  const frames = database.prepare('SELECT id FROM frames WHERE canvas_id = ? AND page_id = ?').all(canvas, page)
  for (const frame of frames) requireIdleFrame(database, String(frame.id))
  database.prepare('UPDATE pages SET archived = 1, position = ? WHERE canvas_id = ? AND id = ?')
    .run(1_000_000_000 + sequence, canvas, page)
}

export function reversePageLifecycle(database: DatabaseSync, canvas: string, actor: string, sequence: number,
  visible: Page[], edit: PageEdit) {
  const id = edit.target.slice('lifecycle:'.length)
  const before = JSON.parse(edit.before_value) as PageState
  const after = JSON.parse(edit.after_value) as PageState
  const moved = before.placements.map(frame => frame.id)
  const current = capturePage(database, canvas, id, before.index, moved)
  if (current.archived !== before.archived || current.content !== before.content ||
      JSON.stringify(current.placements) !== JSON.stringify(before.placements)) throw reversalConflict()
  if (after.archived && visible.length <= 1 || !after.archived && visible.length >= 100) throw reversalConflict()
  if (!after.archived) {
    const position = (visible.at(-1)?.position ?? -1) + 1
    database.prepare('UPDATE pages SET archived = 0, position = ? WHERE canvas_id = ? AND id = ?')
      .run(position, canvas, id)
  }
  if (moved.length) {
    const target = after.placements[0]!.page_id
    const destination = database.prepare(`
      SELECT (SELECT count(*) FROM frames WHERE page_id = p.id) AS total
      FROM pages p WHERE p.canvas_id = ? AND p.id = ? AND p.archived = 0
    `).get(canvas, target)
    if (!destination || Number(destination.total) + moved.length > 100) throw reversalConflict()
    const update = database.prepare('UPDATE frames SET page_id = ?, revision = revision + 1 WHERE canvas_id = ? AND id = ?')
    for (const frame of moved) {
      requireIdleFrame(database, frame)
      update.run(target, canvas, frame)
      recordFrameVersion(database, frame, actor, 'page-transfer')
    }
  }
  if (after.archived) archivePage(database, canvas, id, sequence)
  edit.after_value = JSON.stringify(capturePage(database, canvas, id, after.index, moved))
  return { id, archived: after.archived, index: after.index }
}
