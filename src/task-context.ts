import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { Canvas, createCanvases } from './canvases.js'
import { readSystem } from './design-system.js'
import { RequestError } from './http.js'

export const taskSpecialists = new Map([
  ['general', 'General design'], ['ux', 'User experience'], ['copy', 'Copy'], ['brand', 'Brand'],
  ['accessibility', 'Accessibility'],
])
export type TaskContext = {
  pipeline?: string[], skills?: { id: string, revision: number }[], frames?: { id: string, revision: number }[],
  includeTokens?: boolean, suggestGuidance?: boolean,
}
type Skill = { id: string, scope: 'account' | 'canvas', title: string, instructions: string, revision: number }

function invalid(message: string) {
  return new RequestError(422, 'INVALID_TASK_CONTEXT', message)
}

export function taskSkills(database: DatabaseSync, canvas: string, account: string) {
  return database.prepare(`
    SELECT id, CASE WHEN account_id IS NULL THEN 'canvas' ELSE 'account' END AS scope, title, instructions, revision
    FROM design_skills WHERE canvas_id = ? OR account_id = ? ORDER BY title COLLATE NOCASE, id
  `).all(canvas, account) as Skill[]
}

export function editTaskSkill(database: DatabaseSync, canvas: Canvas, actor: string, fields: Record<string, unknown>) {
  const scope = fields.scope
  if (scope !== 'canvas' && scope !== 'account') throw invalid('Choose a personal or canvas skill.')
  if (scope === 'canvas' && !canvas.manage_members) {
    throw new RequestError(403, 'SKILL_MANAGE_REQUIRED', 'Only a canvas manager can change canvas skills.')
  }
  const account = scope === 'account' ? actor : null
  const canvasId = scope === 'canvas' ? canvas.id : null
  database.exec('BEGIN IMMEDIATE')
  try {
    const available = taskSkills(database, canvas.id, actor).filter(skill => skill.scope === scope)
    const stored = available.find(skill => skill.id === fields.id)
    if (fields.action !== 'create' && (!stored || String(stored.revision) !== String(fields.revision))) {
      throw new RequestError(409, 'SKILL_STALE', 'This skill changed or is unavailable. Reload before editing.')
    }
    let result: { id: string, revision?: number }
    if (fields.action === 'remove' && stored) {
      database.prepare('DELETE FROM design_skills WHERE id = ? AND account_id IS ? AND canvas_id IS ?').run(stored.id, account, canvasId)
      result = { id: stored.id }
    } else {
      const title = typeof fields.title === 'string' ? fields.title.trim() : ''
      const instructions = typeof fields.instructions === 'string' ? fields.instructions.trim() : ''
      if (!title || title.length > 80 || !instructions || instructions.length > 2000 ||
          available.some(skill => skill.id !== stored?.id && skill.title.toLowerCase() === title.toLowerCase())) {
        throw invalid('Use a unique skill title up to 80 characters and instructions up to 2,000 characters.')
      }
      if (fields.action === 'create') {
        if (available.length >= 20) throw invalid('Keep at most 20 skills in each scope.')
        const id = randomUUID()
        database.prepare('INSERT INTO design_skills (id, account_id, canvas_id, title, instructions) VALUES (?, ?, ?, ?, ?)')
          .run(id, account, canvasId, title, instructions)
        result = { id, revision: 0 }
      } else if (fields.action === 'edit' && stored) {
        database.prepare('UPDATE design_skills SET title = ?, instructions = ?, revision = revision + 1 WHERE id = ?')
          .run(title, instructions, stored.id)
        result = { id: stored.id, revision: stored.revision + 1 }
      } else {
        throw invalid('Choose a skill action.')
      }
    }
    database.exec('COMMIT')
    return result
  } catch (error) {
    database.exec('ROLLBACK')
    throw error
  }
}

function selectedIds(value: unknown, limit: number, label: string): string[] {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > limit || value.some(id => typeof id !== 'string') || new Set(value).size !== value.length) {
    throw invalid('Choose up to ' + limit + ' distinct ' + label + '.')
  }
  return value as string[]
}

export function selectTaskContext(database: DatabaseSync, canvases: ReturnType<typeof createCanvases>, canvas: string,
  actor: string, specialist: string, fields: Record<string, unknown>): TaskContext {
  const steps = selectedIds(fields.pipeline, 3, 'additional specialists')
  const pipeline = [specialist, ...steps]
  if (new Set(pipeline).size !== pipeline.length || steps.some(step => !taskSpecialists.has(step))) {
    throw invalid('Choose distinct available specialists in pipeline order.')
  }
  const available = taskSkills(database, canvas, actor)
  const skills = selectedIds(fields.skills, 4, 'skills').map(id => {
    const skill = available.find(item => item.id === id)
    if (!skill) throw invalid('Choose skills from your account or this canvas.')
    return { id, revision: skill.revision }
  })
  const frames = selectedIds(fields.references, 3, 'frame references').map(id => {
    const frame = canvases.frame(actor, canvas, id)
    return { id, revision: frame.revision }
  })
  return { pipeline, skills, frames, includeTokens: fields.includeTokens === true || fields.includeTokens === 'on',
    suggestGuidance: fields.suggestGuidance === true || fields.suggestGuidance === 'on' }
}

export function taskContext(database: DatabaseSync, canvases: ReturnType<typeof createCanvases>, canvas: string,
  actor: string, context: TaskContext) {
  const available = taskSkills(database, canvas, actor)
  const skills = (context.skills ?? []).flatMap(ref => available.filter(item => item.id === ref.id && item.revision === ref.revision))
  const references = (context.frames ?? []).flatMap(ref => {
    try {
      const frame = canvases.frame(actor, canvas, ref.id)
      const version = canvases.version(actor, canvas, ref.id, ref.revision)
      return [{ id: frame.id, title: frame.title, revision: version.revision, width: version.width, height: version.height,
        source: version.source.slice(0, 4000), truncated: version.source.length > 4000 }]
    } catch (error) {
      if (error instanceof RequestError && error.status === 404) return []
      throw error
    }
  })
  const tokens = context.includeTokens ? readSystem(database, canvas) : undefined
  return {
    skills, references, omittedSkills: (context.skills?.length ?? 0) - skills.length,
    omittedReferences: (context.frames?.length ?? 0) - references.length,
    tokens: tokens && { revision: tokens.revision, values: tokens.tokens.slice(0, 80).map(({ id, name, kind, value, alias }) =>
      ({ id, name, kind, value, alias })), truncated: tokens.tokens.length > 80 },
  }
}
