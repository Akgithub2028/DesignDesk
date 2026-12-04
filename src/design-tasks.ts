import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { Canvas, createCanvases } from './canvases.js'
import { readMemory } from './design-memory.js'
import { getMedia, listMedia } from './frame-media.js'
import { changeFrame } from './frames.js'
import { RequestError } from './http.js'

type Worker = { id: string, label: string, account_id: string, canvas_id: string }
type Task = {
  id: string, page_id: string, brief: string, drafts: number, state: string, attempt: number, updated_at: number,
  output: string | null, failure: string | null, attachments: string, specialist: string,
}
type ActiveTask = Pick<Task, 'page_id' | 'drafts' | 'attachments'>
const leaseAge = 5 * 60_000
const attachmentBudget = 3 * 1024 * 1024
export const taskSpecialists = new Map([
  ['general', 'General design'], ['ux', 'User experience'], ['copy', 'Copy'], ['brand', 'Brand'],
  ['accessibility', 'Accessibility'],
])
const designFields = ['title', 'source', 'width', 'height', 'fill', 'x', 'y'] as const

function invalid(message: string) {
  return new RequestError(422, 'INVALID_DESIGN_TASK', message)
}

function denied() {
  return new RequestError(403, 'TASK_EDIT_REQUIRED', 'Only a canvas editor can run design tasks.')
}

function stale() {
  return new RequestError(409, 'DESIGN_TASK_STALE', 'The design task or worker lease is no longer active.')
}

function canEdit(canvas: Canvas) {
  return canvas.role === 'owner' || canvas.role === 'edit'
}

export function createDesignTasks(database: DatabaseSync, canvases: ReturnType<typeof createCanvases>, now = Date.now) {
  function transaction<T>(action: () => T) {
    database.exec('BEGIN IMMEDIATE')
    try {
      const result = action()
      database.exec('COMMIT')
      return result
    } catch (error) {
      database.exec('ROLLBACK')
      throw error
    }
  }

  function expire(time: number) {
    database.prepare(`
      UPDATE design_tasks SET state = 'failed', failure = 'The worker lease expired. Retry when a worker is available.',
        updated_at = ?, lease = NULL, lease_agent = NULL, lease_until = NULL
      WHERE state = 'running' AND lease_until <= ?
    `).run(time, time)
    database.prepare(`
      UPDATE design_tasks SET state = 'failed', failure = 'The destination page is unavailable.',
        updated_at = ?, lease = NULL, lease_agent = NULL, lease_until = NULL
      WHERE state IN ('queued', 'running') AND NOT EXISTS (
        SELECT 1 FROM pages p WHERE p.id = page_id AND p.canvas_id = design_tasks.canvas_id AND p.archived = 0
      )
    `).run(time)
  }

  function list(requester: string, canvas: string) {
    canvases.getSummary(requester, canvas)
    expire(now())
    return database.prepare(`
      SELECT id, page_id, brief, drafts, state, attempt, updated_at, output, failure, attachments, specialist FROM design_tasks
      WHERE requester_id = ? AND canvas_id = ? ORDER BY updated_at DESC, id LIMIT 50
    `).all(requester, canvas) as Task[]
  }

  function selectedImages(canvas: string, input: unknown) {
    if (!Array.isArray(input) || input.length > 3 || input.some(id => typeof id !== 'string') || new Set(input).size !== input.length) {
      throw invalid('Choose up to three distinct image attachments.')
    }
    if (!input.length) return []
    const available = listMedia(database, canvas)
    const images = input.map(id => available.find(item => item.id === id && item.kind === 'image'))
    if (images.some(image => !image)) throw invalid('Choose existing images from this canvas.')
    if (images.reduce((sum, image) => sum + (image?.size ?? 0), 0) > attachmentBudget) {
      throw invalid('Keep the combined attachments within 3 MiB.')
    }
    return input as string[]
  }

  function change(requester: string, canvas: string, fields: Record<string, unknown>) {
    const time = now()
    expire(time)
    return transaction(() => {
      if (fields.action === 'stop' && typeof fields.task === 'string') {
        const stopped = database.prepare(`
          UPDATE design_tasks SET state = 'stopped', updated_at = ?, lease = NULL, lease_agent = NULL, lease_until = NULL
          WHERE id = ? AND canvas_id = ? AND requester_id = ? AND state IN ('queued', 'running')
        `).run(time, fields.task, canvas, requester)
        if (!stopped.changes) throw stale()
        return { id: fields.task, state: 'stopped' }
      }
      const design = canvases.get(requester, canvas)
      if (!canEdit(design)) throw denied()
      if (fields.action === 'queue') {
        const brief = typeof fields.brief === 'string' ? fields.brief.trim() : ''
        const drafts = typeof fields.drafts === 'string' && /^[1-3]$/.test(fields.drafts) ? Number(fields.drafts) : fields.drafts
        if (!brief || brief.length > 8000 || (drafts !== 1 && drafts !== 2 && drafts !== 3) ||
            !design.pages.some(page => page.id === fields.page)) {
          throw invalid('Select an available page, one to three drafts and a brief up to 8,000 characters.')
        }
        const attachments = selectedImages(canvas, fields.attachments ?? [])
        const specialist = fields.specialist ?? 'general'
        if (typeof specialist !== 'string' || !taskSpecialists.has(specialist)) throw invalid('Choose an available design specialist.')
        const includeGuidance = fields.includeGuidance === true || fields.includeGuidance === 'on'
        const id = randomUUID()
        const queued = database.prepare(`
          INSERT INTO design_tasks (id, canvas_id, page_id, requester_id, brief, drafts, state, created_at, updated_at,
            attachments, specialist, include_guidance)
          SELECT ?, ?, ?, ?, ?, ?, 'queued', ?, ?, ?, ?, ? WHERE (
            SELECT count(*) FROM design_tasks WHERE requester_id = ? AND state IN ('queued', 'running')
          ) < 10
        `).run(id, canvas, String(fields.page), requester, brief, drafts, time, time, JSON.stringify(attachments),
          specialist, Number(includeGuidance), requester)
        if (!queued.changes) throw new RequestError(429, 'DESIGN_TASK_LIMIT', 'Finish or stop a queued task before creating another.')
        database.prepare(`
          DELETE FROM design_tasks WHERE id IN (
            SELECT id FROM design_tasks WHERE requester_id = ? AND canvas_id = ? AND state IN ('completed', 'failed', 'stopped')
            ORDER BY updated_at DESC, id LIMIT -1 OFFSET 50
          )
        `).run(requester, canvas)
        return { id, state: 'queued' }
      }
      if (typeof fields.task !== 'string') throw invalid('Select a design task.')
      if (fields.action === 'retry') {
        const previous = database.prepare(`
          SELECT attachments FROM design_tasks WHERE id = ? AND canvas_id = ? AND requester_id = ? AND state IN ('stopped', 'failed')
        `).get(fields.task, canvas, requester)
        if (!previous) throw stale()
        selectedImages(canvas, JSON.parse(String(previous.attachments)))
        const queued = database.prepare(`
          UPDATE design_tasks SET state = 'queued', updated_at = ?, failure = NULL
          WHERE id = ? AND canvas_id = ? AND requester_id = ? AND state IN ('stopped', 'failed')
            AND EXISTS (SELECT 1 FROM pages p WHERE p.id = page_id AND p.canvas_id = design_tasks.canvas_id AND p.archived = 0)
            AND (SELECT count(*) FROM design_tasks WHERE requester_id = ? AND state IN ('queued', 'running')) < 10
        `).run(time, fields.task, canvas, requester, requester)
        if (!queued.changes) throw stale()
        return { id: fields.task, state: 'queued' }
      }
      throw invalid('Choose a design task action.')
    })
  }

  function activeLease(worker: Worker, input: Record<string, unknown>, time: number) {
    const { task, lease } = input
    if (typeof task !== 'string' || typeof lease !== 'string') throw invalid('Provide the task and its active worker lease.')
    const running = database.prepare(`
      SELECT page_id, drafts, attachments FROM design_tasks WHERE id = ? AND requester_id = ? AND canvas_id = ?
        AND state = 'running' AND lease = ? AND lease_agent = ? AND lease_until > ?
    `).get(task, worker.account_id, worker.canvas_id, lease, worker.id, time) as ActiveTask | undefined
    if (!running) throw stale()
    return { task, running }
  }

  function readAttachment(worker: Worker, input: Record<string, unknown>) {
    const { running } = activeLease(worker, input, now())
    const { asset } = input
    if (typeof asset !== 'string' || !(JSON.parse(running.attachments) as string[]).includes(asset)) {
      throw new RequestError(404, 'TASK_ATTACHMENT_UNAVAILABLE', 'Choose an attachment from the active task.')
    }
    return getMedia(database, worker.canvas_id, asset)
  }

  function work(worker: Worker, action: 'claim' | 'complete' | 'fail', input: Record<string, unknown>) {
    const time = now()
    expire(time)
    return transaction(() => {
      const canvas = canvases.getSummary(worker.account_id, worker.canvas_id)
      if (!canEdit(canvas)) throw denied()
      if (action === 'claim') {
        const lease = randomUUID()
        const claimed = database.prepare(`
          UPDATE design_tasks SET state = 'running', attempt = attempt + 1, updated_at = ?,
            lease = ?, lease_agent = ?, lease_until = ?
          WHERE id = (
            SELECT id FROM design_tasks d WHERE requester_id = ? AND canvas_id = ? AND state = 'queued'
              AND EXISTS (SELECT 1 FROM pages p WHERE p.id = d.page_id AND p.canvas_id = d.canvas_id AND p.archived = 0)
            ORDER BY created_at, id LIMIT 1
          ) AND NOT EXISTS (SELECT 1 FROM design_tasks WHERE state = 'running')
          RETURNING id, page_id, brief, drafts, attempt, attachments, specialist, include_guidance
        `).get(time, lease, worker.id, time + leaseAge, worker.account_id, canvas.id)
        if (!claimed) return { task: null }
        const { include_guidance, attachments, ...task } = claimed
        let guidance
        if (include_guidance === 1) {
          const memory = readMemory(database, canvas)
          const accepted = memory.proposals.filter(proposal => proposal.decision === 'accepted')
          guidance = { revision: memory.revision, title: memory.title, guide: memory.guide,
            accepted: accepted.slice(0, 10).map(proposal => proposal.text), truncated: accepted.length > 10 }
        }
        return { task: { ...task, attachments: JSON.parse(String(attachments)), guidance, lease, expiresAt: time + leaseAge } }
      }

      const { task, running } = activeLease(worker, input, time)
      if (action === 'fail') {
        const failure = typeof input.message === 'string' ? input.message.trim() : ''
        if (!failure || failure.length > 500) throw invalid('Provide a failure reason up to 500 characters.')
        finish(task, 'failed', time, null, failure)
        return { id: task, state: 'failed' }
      }

      const designs = input.designs
      if (!Array.isArray(designs) || designs.length !== running.drafts) throw invalid('Submit the requested number of drafts.')
      const frames = designs.map(design => {
        if (!design || typeof design !== 'object' || Array.isArray(design) || typeof design.source !== 'string') {
          throw invalid('Each draft needs editable markup and a title.')
        }
        const fields = Object.fromEntries(designFields.map(field => [field, design[field]]))
        const changed = changeFrame(database, canvas.id, worker.account_id, canvas.role === 'owner',
          { ...fields, action: 'create', page: running.page_id })
        if (!changed.frame) throw new Error('Frame creation did not return a frame.')
        database.prepare('UPDATE frame_versions SET agent_grant_id = ?, agent_label = ? WHERE frame_id = ? AND revision = ?')
          .run(worker.id, worker.label, changed.frame.id, changed.frame.revision)
        return changed.frame.id
      })
      database.prepare('UPDATE canvases SET updated_at = ? WHERE id = ?').run(time, canvas.id)
      finish(task, 'completed', time, JSON.stringify(frames), null)
      return { id: task, state: 'completed', frames }
    })
  }

  function finish(task: string, status: 'failed' | 'completed', time: number, output: string | null, failure: string | null) {
    database.prepare(`
      UPDATE design_tasks SET state = ?, updated_at = ?, output = ?, failure = ?, lease = NULL, lease_agent = NULL, lease_until = NULL
        WHERE id = ?
    `).run(status, time, output, failure, task)
  }

  return { change, list, readAttachment, work }
}
