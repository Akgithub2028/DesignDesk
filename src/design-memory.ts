import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { Canvas } from './canvases.js'
import { getFrame } from './frames.js'
import { RequestError } from './http.js'

type Reference = { frame: string, title: string }
type Suggestion = { id: string, text: string, exemplar: Reference | null, author: string, reviewer?: string,
  decision: 'pending' | 'accepted' | 'rejected' }
type Memory = { revision: number, title: string, guide: string, pins: Reference[], proposals: Suggestion[] }
export function readMemory(database: DatabaseSync, canvas: Canvas): Memory {
  const row = database.prepare('SELECT revision, document FROM canvas_design_memory WHERE canvas_id = ?').get(canvas.id)
  return row ? { ...JSON.parse(String(row.document)), revision: Number(row.revision) }
    : { revision: 0, title: 'Design guidelines', guide: '', pins: [], proposals: [] }
}
function validText(input: unknown, limit: number) {
  return typeof input === 'string' && input.trim().length > 0 && input.trim().length <= limit
}
function invalid(message: string) {
  return new RequestError(422, 'INVALID_DESIGN_MEMORY', message)
}
export function memoryHistory(database: DatabaseSync, canvas: string) {
  return database.prepare(`
    SELECT revision, actor, action, at, title, guide FROM design_memory_changes WHERE canvas_id = ? ORDER BY revision DESC LIMIT 30
  `).all(canvas) as { revision: number, actor: string | null, action: string, at: number, title: string, guide: string }[]
}
export function guideMarkdown(memory: Memory) {
  // Keep raw HTML and Markdown links inert if the downloaded guide is later rendered.
  const safe = (value: string) => value.replace(/[\\<>&\[\]`]/g, char => '\\' + char)
  const known = memory.proposals.filter(proposal => proposal.decision === 'accepted')
  return '# ' + safe(memory.title) + '\n\n' + safe(memory.guide) + '\n\n' +
    (known.length ? '## Accepted guidance\n\n' + known.map(proposal => '- ' + safe(proposal.text)).join('\n') + '\n\n' : '') +
    (memory.pins.length ? '## Pinned examples\n\n' + memory.pins.map(pin => '- ' + safe(pin.title)).join('\n') + '\n' : '')
}
export function editMemory(database: DatabaseSync, canvas: Canvas, actor: { id: string, name: string }, fields: Record<string, unknown>) {
  if (canvas.role !== 'owner' && canvas.role !== 'edit') throw new RequestError(403, 'CANVAS_EDIT_REQUIRED', 'Your role cannot change design memory.')
  database.exec('SAVEPOINT edit_memory')
  try {
    const memory = readMemory(database, canvas)
    if (fields.revision !== memory.revision && fields.revision !== String(memory.revision)) {
      throw new RequestError(409, 'STALE_DESIGN_MEMORY', 'The design guide changed. Reload before editing.')
    }
    const reference = (id: unknown): Reference => {
      if (typeof id !== 'string') throw invalid('Choose a frame from this canvas.')
      const frame = getFrame(database, canvas.id, id)
      return { frame: frame.id, title: frame.title }
    }
    const action = fields.operation
    switch (action) {
      case 'guide':
        if (!validText(fields.title, 80) || typeof fields.guide !== 'string' || fields.guide.length > 12_000) {
          throw invalid('Use a title up to 80 characters and a guide up to 12,000 characters.')
        }
        memory.title = String(fields.title).trim()
        memory.guide = fields.guide.trim()
        break
      case 'pin':
        if (!memory.pins.some(pin => pin.frame === fields.frame)) {
          if (memory.pins.length >= 30) throw invalid('Keep at most 30 pinned examples.')
          memory.pins.push(reference(fields.frame))
        }
        break
      case 'unpin':
        memory.pins = memory.pins.filter(pin => pin.frame !== fields.frame)
        break
      case 'propose':
        if (!validText(fields.text, 1000) || memory.proposals.length >= 100) {
          throw invalid('Use a suggestion of up to 1,000 characters within the 100-proposal limit.')
        }
        memory.proposals.push({ id: randomUUID(), text: String(fields.text).trim(), author: actor.name,
          exemplar: fields.frame ? reference(fields.frame) : null, decision: 'pending' })
        break
      case 'accept':
      case 'reject': {
        const proposal = memory.proposals.find(item => item.id === fields.proposal && item.decision === 'pending')
        if (!proposal) throw invalid('Choose an undecided suggestion.')
        // A deleted exemplar does not become an accessible reference. The proposal remains reviewable with its original context label.
        proposal.decision = action === 'accept' ? 'accepted' : 'rejected'
        proposal.reviewer = actor.name
        break
      }
      default: throw invalid('Choose a design memory action.')
    }
    memory.revision++
    database.prepare(`
      INSERT INTO canvas_design_memory VALUES (?, ?, ?)
      ON CONFLICT(canvas_id) DO UPDATE SET revision = excluded.revision, document = excluded.document
    `).run(canvas.id, memory.revision, JSON.stringify(memory))
    database.prepare('INSERT INTO design_memory_changes VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(canvas.id, memory.revision, actor.name, action, Date.now(), memory.title, guideMarkdown(memory))
    database.prepare('DELETE FROM design_memory_changes WHERE canvas_id = ? AND revision <= ?').run(canvas.id, memory.revision - 30)
    database.exec('RELEASE edit_memory')
    return memory
  } catch (error) {
    database.exec('ROLLBACK TO edit_memory; RELEASE edit_memory')
    throw error
  }
}
