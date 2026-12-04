import type { DatabaseSync } from 'node:sqlite'
import { RequestError } from './http.js'

export type EditCategory = 'page' | 'layer' | 'guide'
export type EditAction = 'edit' | 'undo' | 'redo'
export type PageEdit = {
  category: EditCategory, page_id: string | null, target: string, before_value: string, after_value: string,
}
type SavedEdit = PageEdit & { revision: number, action: EditAction }

export function pageEdit(category: EditCategory, pageId: string | null, target: string, before: unknown, after: unknown): PageEdit {
  return { category, page_id: pageId, target, before_value: JSON.stringify(before), after_value: JSON.stringify(after) }
}

export function recordPageEdit(database: DatabaseSync, canvas: string, actor: string, revision: number, edit: PageEdit, action: EditAction) {
  database.prepare(`
    INSERT INTO page_edits (canvas_id, revision, author_id, category, page_id, target, action, before_value, after_value)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(canvas, revision, actor, edit.category, edit.page_id, edit.target, action, edit.before_value, edit.after_value)
  database.prepare(`
    DELETE FROM page_edits WHERE canvas_id = ? AND revision IN (
      SELECT revision FROM page_edits WHERE canvas_id = ? ORDER BY revision DESC LIMIT -1 OFFSET 150
    )
  `).run(canvas, canvas)
  database.prepare(`
    DELETE FROM pages WHERE canvas_id = ? AND archived = 1
    AND NOT EXISTS (SELECT 1 FROM page_edits WHERE page_edits.canvas_id = pages.canvas_id AND target = 'lifecycle:' || pages.id)
  `).run(canvas)
}

export function reversalConflict() {
  return new RequestError(409, 'PAGE_REVERSAL_CONFLICT', 'This change can no longer be reversed. Reload to see the latest design.')
}

export function pageReversal(database: DatabaseSync, canvas: string, page: string, actor: string,
  category: EditCategory, action: 'undo' | 'redo'): PageEdit {
  const candidate = database.prepare(`
    SELECT category, page_id, target, action, revision, before_value, after_value
    FROM page_edits
    WHERE canvas_id = ? AND author_id = ? AND category = ? AND (page_id = ? OR page_id IS NULL)
    ORDER BY revision DESC LIMIT 1
  `).get(canvas, actor, category, page) as SavedEdit | undefined
  if (!candidate || (action === 'undo' ? candidate.action === 'undo' : candidate.action !== 'undo')) throw reversalConflict()
  const later = database.prepare('SELECT 1 FROM page_edits WHERE canvas_id = ? AND target = ? AND revision > ?')
    .get(canvas, candidate.target, candidate.revision)
  if (later) throw reversalConflict()
  return { ...candidate, before_value: candidate.after_value, after_value: candidate.before_value }
}
