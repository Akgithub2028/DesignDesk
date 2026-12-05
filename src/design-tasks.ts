import { createHash, randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { Canvas, createCanvases } from './canvases.js'
import { editMemory, readMemory } from './design-memory.js'
import { getMedia, listMedia } from './frame-media.js'
import { changeFrame, readDesign } from './frames.js'
import { RequestError } from './http.js'
import { selectTaskContext, taskContext, taskSpecialists } from './task-context.js'
import type { TaskContext } from './task-context.js'
import type { createModelAccounts } from './model-accounts.js'
import { taskComment } from './comments.js'
import { writeTransaction } from './database.js'

type Worker = { id: string, label: string, account_id: string, canvas_id: string, hostedTask?: string }
type Task = {
  id: string, page_id: string, brief: string, drafts: number, state: string, attempt: number, updated_at: number,
  output: string | null, failure: string | null, attachments: string, specialist: string,
  share_progress: number,
  pipeline_step: number,
  model_id: string | null,
  intake: 'manual' | 'comment' | 'integration',
  source_thread: number | null,
}
type ActiveTask = Pick<Task, 'page_id' | 'drafts' | 'attachments' | 'attempt' | 'specialist' | 'pipeline_step'> & {
  context: string, handoffs: string,
}
type Checkpoint = { attempt: number, slot: number, sequence: number, design: string, stage: string,
  worker_id: string, worker_label: string, recovered_frame: string | null }
type Feedback = { id: string, body: string, claimed_attempt: number | null, answer: string | null }
export type WorkerAction = 'claim' | 'complete' | 'fail' | 'checkpoint' | 'feedback' | 'answer' | 'advance'
const leaseAge = 5 * 60_000
const runnerAge = 30_000
const attachmentBudget = 3 * 1024 * 1024
const designFields = ['title', 'source', 'width', 'height', 'fill', 'x', 'y'] as const
const stages = new Set(['designing', 'refining', 'reviewing'])
const feedbackIdPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
const receiptAge = 7 * 24 * 60 * 60_000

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

export function createDesignTasks(database: DatabaseSync, canvases: ReturnType<typeof createCanvases>, now = Date.now,
  models?: ReturnType<typeof createModelAccounts>) {
  function transaction<T>(action: () => T) {
    return writeTransaction(database, action)
  }

  function expire(time: number) {
    if (!models?.enabled) {
      database.prepare(`
        UPDATE design_tasks SET state = 'failed', failure = 'Hosted models are disabled. Queue a new task to use a local worker.',
          updated_at = ?, lease = NULL, lease_agent = NULL, lease_until = NULL
        WHERE state IN ('queued', 'running') AND model_connection IS NOT NULL
      `).run(time)
    }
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
    const tasks = database.prepare(`
      SELECT id, page_id, brief, drafts, state, attempt, updated_at, output, failure, attachments, specialist,
        share_progress, pipeline_step, model_id, intake, source_thread, json_extract(context, '$.pipeline') AS pipeline
      FROM design_tasks
      WHERE requester_id = ? AND canvas_id = ? ORDER BY updated_at DESC, id LIMIT 50
    `).all(requester, canvas) as (Task & { pipeline: string | null })[]
    const checkpoints = database.prepare(`
      SELECT attempt, slot, sequence, stage, json_extract(design, '$.title') AS title, recovered_frame
      FROM design_task_checkpoints WHERE task_id = ?
      ORDER BY attempt DESC, slot
    `)
    return tasks.map(task => ({ ...task, checkpoints: checkpoints.all(task.id) as
      (Pick<Checkpoint, 'attempt' | 'slot' | 'sequence' | 'stage' | 'recovered_frame'> & { title: string })[],
    feedback: taskFeedback(task.id) }))
  }

  function sharedProgress(account: string, canvas: string) {
    return database.prepare(`
      SELECT task.id, saved.attempt, saved.slot, saved.sequence, saved.stage,
        json_extract(saved.design, '$.title') AS title
      FROM design_tasks task JOIN design_task_checkpoints saved ON saved.task_id = task.id AND saved.attempt = task.attempt
      WHERE task.canvas_id = ? AND task.requester_id <> ? AND task.share_progress = 1 AND task.state = 'running'
        AND task.lease_until > ?
      ORDER BY task.updated_at DESC, saved.slot LIMIT 12
    `).all(canvas, account, now()) as (Pick<Checkpoint, 'attempt' | 'slot' | 'sequence' | 'stage'> & { id: string, title: string })[]
  }

  function taskFeedback(task: string) {
    return database.prepare(`
      SELECT id, body, claimed_attempt, answer FROM design_task_feedback WHERE task_id = ? ORDER BY created_at, id
    `).all(task) as Feedback[]
  }

  function ownedTask(requester: string, canvas: string, task: string) {
    const record = database.prepare(`
      SELECT id, page_id, state, attachments FROM design_tasks WHERE id = ? AND requester_id = ? AND canvas_id = ?
    `).get(task, requester, canvas) as Pick<Task, 'id' | 'page_id' | 'state' | 'attachments'> | undefined
    if (!record) throw new RequestError(404, 'DESIGN_TASK_UNAVAILABLE', 'This design task is unavailable.')
    return record
  }

  function monitor(requester: string, session: string, canvas: string, task: string, action: 'start' | 'status' | 'stop') {
    const remove = () => database.prepare('DELETE FROM native_task_monitors WHERE session_digest = ? AND task_id = ?').run(session, task)
    try {
      canvases.getSummary(requester, canvas)
      ownedTask(requester, canvas, task)
    } catch (error) {
      if (error instanceof RequestError && error.status === 404) {
        // A request for the wrong canvas must not retire a valid monitor on another canvas.
        const revoked = database.prepare('SELECT 1 FROM design_tasks WHERE id = ? AND canvas_id = ? AND requester_id = ?')
          .get(task, canvas, requester)
        if (revoked) remove()
      }
      throw error
    }
    if (action === 'stop') {
      remove()
      return { active: false }
    }
    expire(now())
    return transaction(() => {
      const current = database.prepare('SELECT state, updated_at FROM design_tasks WHERE id = ?').get(task) as Pick<Task, 'state' | 'updated_at'>
      const saved = database.prepare('SELECT terminal_state, terminal_at FROM native_task_monitors WHERE session_digest = ? AND task_id = ?')
        .get(session, task)
      if (!saved && action === 'status') throw new RequestError(404, 'TASK_MONITOR_UNAVAILABLE', 'Start a native task monitor to read status.')
      const state = saved?.terminal_state ?? current.state
      const active = state === 'queued' || state === 'running'
      if (active && !saved) {
        const inserted = database.prepare(`
          INSERT INTO native_task_monitors (session_digest, task_id) SELECT ?, ?
          WHERE (SELECT count(*) FROM native_task_monitors WHERE session_digest = ?) < 16
        `).run(session, task, session)
        if (!inserted.changes) throw new RequestError(429, 'TASK_MONITOR_LIMIT', 'Stop an existing task monitor before starting another.')
      }
      if (!active && saved) remove()
      return { task, state, active, updatedAt: saved?.terminal_at ?? current.updated_at }
    })
  }

  function checkpoint(task: string, attempt: unknown, slot: unknown) {
    const saved = typeof attempt === 'number' && Number.isSafeInteger(attempt) &&
      typeof slot === 'number' && Number.isSafeInteger(slot) && database.prepare(`
      SELECT attempt, slot, sequence, design, stage, worker_id, worker_label, recovered_frame
      FROM design_task_checkpoints WHERE task_id = ? AND attempt = ? AND slot = ?
    `).get(task, attempt, slot) as Checkpoint | undefined
    if (!saved) throw new RequestError(404, 'DESIGN_CHECKPOINT_UNAVAILABLE', 'This design checkpoint is unavailable.')
    return saved
  }

  function preview(requester: string, canvas: string, task: string, attempt: number, slot: number) {
    canvases.getSummary(requester, canvas)
    if (!Number.isSafeInteger(attempt) || !database.prepare(`
      SELECT 1 FROM design_tasks WHERE id = ? AND canvas_id = ?
        AND (requester_id = ? OR (share_progress = 1 AND state = 'running' AND attempt = ? AND lease_until > ?
          AND EXISTS (SELECT 1 FROM pages WHERE id = design_tasks.page_id AND archived = 0)))
    `).get(task, canvas, requester, attempt, now())) {
      throw new RequestError(404, 'DESIGN_TASK_UNAVAILABLE', 'This design task is unavailable.')
    }
    return JSON.parse(checkpoint(task, attempt, slot).design) as ReturnType<typeof readDesign>
  }

  function addFeedback(task: ReturnType<typeof ownedTask>, canvas: string, requester: string, fields: Record<string, unknown>, time: number) {
    let { state } = task
    const id = fields.feedback
    const body = typeof fields.message === 'string' ? fields.message.trim() : ''
    if (typeof id !== 'string' || !feedbackIdPattern.test(id) || !body || body.length > 2000) {
      throw invalid('Provide a feedback ID and up to 2,000 characters of feedback.')
    }
    const previous = taskFeedback(task.id)
    const existing = previous.find(entry => entry.id === id)
    if (existing) {
      if (existing.body !== body) throw stale()
      return { id: task.id, state, feedback: id }
    }
    if (previous.length >= 20) throw invalid('This task already has 20 feedback messages. Start a new task for more feedback.')
    if (state !== 'queued' && state !== 'running') {
      selectedImages(canvas, JSON.parse(task.attachments))
      const queued = database.prepare(`
        UPDATE design_tasks SET state = 'queued', failure = NULL, updated_at = ?
        WHERE id = ? AND EXISTS (SELECT 1 FROM pages p WHERE p.id = page_id AND p.canvas_id = design_tasks.canvas_id AND p.archived = 0)
        AND (SELECT count(*) FROM design_tasks WHERE requester_id = ? AND state IN ('queued', 'running')) < 10
      `).run(time, task.id, requester)
      if (!queued.changes) throw stale()
      state = 'queued'
    }
    database.prepare('INSERT INTO design_task_feedback (task_id, id, body, created_at) VALUES (?, ?, ?, ?)').run(task.id, id, body, time)
    return { id: task.id, state, feedback: id }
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

  function change(requester: string, canvas: string, fields: Record<string, unknown>, integration = false) {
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
        const requestId = fields.requestId
        let signature = ''
        if (integration || requestId !== undefined) {
          if (typeof requestId !== 'string' || !feedbackIdPattern.test(requestId)) throw invalid('Provide a valid submission UUID.')
          signature = createHash('sha256').update(JSON.stringify([integration, Object.keys(fields).sort()
            .filter(key => key !== 'requestId').map(key => [key, fields[key]])])).digest('hex')
          database.prepare('DELETE FROM design_task_receipts WHERE expires_at <= ?').run(time)
          const receipt = database.prepare(`
            SELECT r.signature, r.task_id, d.state FROM design_task_receipts r
            LEFT JOIN design_tasks d ON d.id = r.task_id WHERE r.requester_id = ? AND r.canvas_id = ? AND r.request_id = ?
          `).get(requester, canvas, requestId)
          if (receipt) {
            if (receipt.signature !== signature) throw new RequestError(409, 'TASK_SUBMISSION_CONFLICT', 'This submission ID was already used for another brief.')
            return { id: String(receipt.task_id), state: receipt.state ?? 'received', repeated: true }
          }
        }
        const comment = !integration && fields.comment !== undefined && fields.comment !== '' ? taskComment(database, design, fields.comment) : undefined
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
        const context = selectTaskContext(database, canvases, canvas, requester, specialist, fields)
        const runner = fields.runner ?? 'local'
        if (runner !== 'local' && runner !== 'hosted') throw invalid('Choose a local worker or hosted model.')
        let route
        if (runner === 'hosted') {
          if (!models?.enabled) throw invalid('Hosted models are disabled. Choose a local worker.')
          const choice = models.resolve(requester, fields)
          route = { ...choice, revision: models.credential(requester, choice).revision }
          if (attachments.some(id => getMedia(database, canvas, id).mime !== 'image/png')) {
            throw invalid('Use PNG references for a hosted model or select a local worker.')
          }
        }
        const id = randomUUID()
        const queued = database.prepare(`
          INSERT INTO design_tasks (id, canvas_id, page_id, requester_id, brief, drafts, state, created_at, updated_at,
            attachments, specialist, include_guidance, share_progress, context, model_connection, model_id, model_revision, intake, source_thread)
          SELECT ?, ?, ?, ?, ?, ?, 'queued', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE (
            SELECT count(*) FROM design_tasks WHERE requester_id = ? AND state IN ('queued', 'running')
          ) < 10
        `).run(id, canvas, String(fields.page), requester, brief, drafts, time, time, JSON.stringify(attachments),
          specialist, Number(includeGuidance), Number(fields.shareProgress === true || fields.shareProgress === 'on'),
          JSON.stringify(context), route?.connection ?? null, route?.model ?? null, route?.revision ?? null,
          integration ? 'integration' : comment ? 'comment' : 'manual', comment?.thread ?? null, requester)
        if (!queued.changes) throw new RequestError(429, 'DESIGN_TASK_LIMIT', 'Finish or stop a queued task before creating another.')
        if (typeof requestId === 'string') {
          const recorded = database.prepare(`
            INSERT INTO design_task_receipts (requester_id, canvas_id, request_id, signature, task_id, expires_at)
            SELECT ?, ?, ?, ?, ?, ? WHERE (
              SELECT count(*) FROM design_task_receipts WHERE requester_id = ? AND canvas_id = ?
            ) < 300
          `).run(requester, canvas, requestId, signature, id, time + receiptAge, requester, canvas)
          if (!recorded.changes) throw new RequestError(429, 'TASK_SUBMISSION_LIMIT', 'Wait for older task submissions to expire before queuing another.')
        }
        database.prepare(`
          DELETE FROM design_tasks WHERE id IN (
            SELECT id FROM design_tasks WHERE requester_id = ? AND canvas_id = ? AND state IN ('completed', 'failed', 'stopped')
            ORDER BY updated_at DESC, id LIMIT -1 OFFSET 50
          )
        `).run(requester, canvas)
        return { id, state: 'queued' }
      }
      if (typeof fields.task !== 'string') throw invalid('Select a design task.')
      if (fields.action === 'share-progress' || fields.action === 'hide-progress') {
        const task = ownedTask(requester, canvas, fields.task)
        const share = fields.action === 'share-progress'
        database.prepare('UPDATE design_tasks SET share_progress = ? WHERE id = ?').run(Number(share), task.id)
        return { id: task.id, state: task.state, shared: share }
      }
      if (fields.action === 'feedback' || fields.action === 'recover') {
        const task = ownedTask(requester, canvas, fields.task)
        if (fields.action === 'feedback') return addFeedback(task, canvas, requester, fields, time)
        if (task.state !== 'failed' && task.state !== 'stopped') throw stale()
        const saved = checkpoint(task.id, Number(fields.attempt), Number(fields.slot))
        if (saved.recovered_frame) return { id: task.id, state: task.state, frame: saved.recovered_frame }
        const frame = commitDraft(design, requester, task.page_id, JSON.parse(saved.design), saved.worker_id, saved.worker_label)
        database.prepare('UPDATE design_task_checkpoints SET recovered_frame = ? WHERE task_id = ? AND attempt = ? AND slot = ?')
          .run(frame, task.id, saved.attempt, saved.slot)
        database.prepare('UPDATE canvases SET updated_at = ? WHERE id = ?').run(time, canvas)
        return { id: task.id, state: task.state, frame }
      }
      if (fields.action === 'retry' || fields.action === 'retry-local') {
        const previous = database.prepare(`
          SELECT attachments FROM design_tasks WHERE id = ? AND canvas_id = ? AND requester_id = ? AND state IN ('stopped', 'failed')
        `).get(fields.task, canvas, requester)
        if (!previous) throw stale()
        selectedImages(canvas, JSON.parse(String(previous.attachments)))
        const queued = database.prepare(`
          UPDATE design_tasks SET state = 'queued', updated_at = ?, failure = NULL,
            model_connection = CASE WHEN ? THEN NULL ELSE model_connection END,
            model_id = CASE WHEN ? THEN NULL ELSE model_id END,
            model_revision = CASE WHEN ? THEN NULL ELSE model_revision END
          WHERE id = ? AND canvas_id = ? AND requester_id = ? AND state IN ('stopped', 'failed')
            AND EXISTS (SELECT 1 FROM pages p WHERE p.id = page_id AND p.canvas_id = design_tasks.canvas_id AND p.archived = 0)
            AND (SELECT count(*) FROM design_tasks WHERE requester_id = ? AND state IN ('queued', 'running')) < 10
        `).run(time, Number(fields.action === 'retry-local'), Number(fields.action === 'retry-local'),
          Number(fields.action === 'retry-local'), fields.task, canvas, requester, requester)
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
      SELECT page_id, drafts, attachments, attempt, context, specialist, pipeline_step, handoffs
      FROM design_tasks WHERE id = ? AND requester_id = ? AND canvas_id = ?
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

  function recordCheckpoint(worker: Worker, task: string, running: ActiveTask, input: Record<string, unknown>, time: number) {
    const { slot, sequence, stage, design } = input
    if (typeof slot !== 'number' || !Number.isSafeInteger(slot) || slot < 1 || slot > running.drafts ||
        typeof sequence !== 'number' || !Number.isSafeInteger(sequence) || sequence < 1 || sequence > 64 ||
        typeof stage !== 'string' || !stages.has(stage) || !design || typeof design !== 'object' ||
        Array.isArray(design) || typeof (design as Record<string, unknown>).source !== 'string') {
      throw invalid('Provide a draft slot, sequence, stage and editable design.')
    }
    const snapshot = JSON.stringify(readDesign(Object.fromEntries(designFields.map(field => [field, (design as Record<string, unknown>)[field]]))))
    const current = database.prepare('SELECT sequence, design, stage FROM design_task_checkpoints WHERE task_id = ? AND attempt = ? AND slot = ?')
      .get(task, running.attempt, slot)
    if (current?.sequence === sequence && current.design === snapshot && current.stage === stage) return { slot, sequence }
    if (sequence !== Number(current?.sequence ?? 0) + 1) throw stale()
    database.prepare(`
      INSERT INTO design_task_checkpoints (task_id, attempt, slot, sequence, design, stage, worker_id, worker_label)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (task_id, attempt, slot) DO UPDATE SET sequence = excluded.sequence, design = excluded.design, stage = excluded.stage
    `).run(task, running.attempt, slot, sequence, snapshot, stage, worker.id, worker.label)
    database.prepare('UPDATE design_tasks SET updated_at = ? WHERE id = ?').run(time, task)
    return { slot, sequence }
  }

  function commitDraft(canvas: Canvas, actor: string, page: string, design: Record<string, unknown>, workerId: string, label: string) {
    const fields = Object.fromEntries(designFields.map(field => [field, design[field]]))
    const { frame } = changeFrame(database, canvas.id, actor, canvas.role === 'owner', { ...fields, action: 'create', page })
    if (!frame) throw new Error('Frame creation did not return a frame.')
    database.prepare('UPDATE frame_versions SET agent_grant_id = ?, agent_label = ? WHERE frame_id = ? AND revision = ?')
      .run(workerId, label, frame.id, frame.revision)
    return frame.id
  }

  function work(worker: Worker, action: WorkerAction, input: Record<string, unknown>) {
    const time = now()
    expire(time)
    return transaction(() => {
      const canvas = canvases.getSummary(worker.account_id, worker.canvas_id)
      if (!canEdit(canvas)) throw denied()
      if (action === 'claim') {
        const lease = randomUUID()
        const claimed = database.prepare(`
          UPDATE design_tasks SET state = 'running', attempt = attempt + 1, updated_at = ?,
            lease = ?, lease_agent = ?, lease_until = ?, pipeline_step = 0, handoffs = '[]'
          WHERE id = (
            SELECT id FROM design_tasks d WHERE requester_id = ? AND canvas_id = ? AND state = 'queued'
              AND ((? IS NULL AND d.model_connection IS NULL) OR (d.id = ? AND d.model_connection IS NOT NULL))
              AND EXISTS (SELECT 1 FROM pages p WHERE p.id = d.page_id AND p.canvas_id = d.canvas_id AND p.archived = 0)
            ORDER BY created_at, id LIMIT 1
          ) AND NOT EXISTS (SELECT 1 FROM design_tasks WHERE state = 'running')
          RETURNING id, page_id, brief, drafts, attempt, attachments, specialist, include_guidance, context
        `).get(time, lease, worker.id, time + leaseAge, worker.account_id, canvas.id,
          worker.hostedTask ?? null, worker.hostedTask ?? null) as (
          Pick<Task, 'id' | 'page_id' | 'brief' | 'drafts' | 'attempt' | 'attachments' | 'specialist'> &
          { include_guidance: number, context: string }
        ) | undefined
        if (!claimed) return { task: null }
        const { include_guidance, attachments, context: contextData, ...task } = claimed
        const context = JSON.parse(String(contextData)) as TaskContext
        database.prepare('DELETE FROM design_task_checkpoints WHERE task_id = ? AND attempt < ?')
          .run(String(task.id), Number(task.attempt) - 1)
        let guidance
        if (include_guidance === 1) {
          const memory = readMemory(database, canvas)
          const accepted = memory.proposals.filter(proposal => proposal.decision === 'accepted')
          guidance = { revision: memory.revision, title: memory.title, guide: memory.guide,
            accepted: accepted.slice(0, 10).map(proposal => proposal.text), truncated: accepted.length > 10 }
        }
        return { task: { ...task, attachments: JSON.parse(attachments) as string[], guidance, lease, expiresAt: time + leaseAge,
          pipeline: context.pipeline ?? [task.specialist], step: 0, suggestGuidance: Boolean(context.suggestGuidance),
          context: taskContext(database, canvases, canvas.id, worker.account_id, context) } }
      }

      const { task, running } = activeLease(worker, input, time)
      const context = JSON.parse(running.context) as TaskContext
      const pipeline = context.pipeline ?? [running.specialist]
      if (action === 'advance') {
        const { step } = input
        const handoff = typeof input.handoff === 'string' ? input.handoff.trim() : ''
        if (typeof step !== 'number' || !Number.isSafeInteger(step) || step < 0 || step >= pipeline.length - 1 ||
            !handoff || handoff.length > 2000) throw invalid('Choose a pipeline step and provide a design handoff up to 2,000 characters.')
        const handoffs = JSON.parse(running.handoffs) as string[]
        if (step !== running.pipeline_step) {
          if (step + 1 !== running.pipeline_step || handoffs[step] !== handoff) throw stale()
        } else {
          handoffs.push(handoff)
          database.prepare('UPDATE design_tasks SET pipeline_step = ?, handoffs = ?, updated_at = ? WHERE id = ?')
            .run(step + 1, JSON.stringify(handoffs), time, task)
        }
        return { step: step + 1, specialist: pipeline[step + 1], handoffs,
          context: taskContext(database, canvases, canvas.id, worker.account_id, context) }
      }
      if (action === 'checkpoint') return recordCheckpoint(worker, task, running, input, time)
      if (action === 'feedback') {
        database.prepare('UPDATE design_task_feedback SET claimed_attempt = ? WHERE task_id = ? AND answer IS NULL')
          .run(running.attempt, task)
        return { feedback: taskFeedback(task).filter(entry => entry.answer === null).map(({ id, body }) => ({ id, body })) }
      }
      if (action === 'answer') {
        const { feedback } = input
        const answer = typeof input.message === 'string' ? input.message.trim() : ''
        if (typeof feedback !== 'string' || !answer || answer.length > 2000) {
          throw invalid('Choose a claimed feedback message and provide an answer up to 2,000 characters.')
        }
        const saved = database.prepare(`
          UPDATE design_task_feedback SET answer = ?
          WHERE task_id = ? AND id = ? AND claimed_attempt = ? AND (answer IS NULL OR answer = ?)
        `).run(answer, task, feedback, running.attempt, answer)
        if (!saved.changes) throw stale()
        return { feedback, answered: true }
      }
      if (action === 'fail') {
        const failure = typeof input.message === 'string' ? input.message.trim() : ''
        if (!failure || failure.length > 500) throw invalid('Provide a failure reason up to 500 characters.')
        finish(task, 'failed', time, null, failure)
        return { id: task, state: 'failed' }
      }

      const designs = input.designs
      if (!Array.isArray(designs) || designs.length !== running.drafts) throw invalid('Submit the requested number of drafts.')
      if (running.pipeline_step !== pipeline.length - 1) throw invalid('Complete the selected specialist stages before submitting drafts.')
      if (taskFeedback(task).some(entry => entry.answer === null)) {
        throw new RequestError(409, 'DESIGN_FEEDBACK_PENDING', 'Read and answer the task’s pending feedback before completing.')
      }
      const frames = designs.map(design => {
        if (!design || typeof design !== 'object' || Array.isArray(design) || typeof design.source !== 'string') {
          throw invalid('Each draft needs editable markup and a title.')
        }
        return commitDraft(canvas, worker.account_id, running.page_id, design, worker.id, worker.label)
      })
      if (input.guidance !== undefined) {
        if (!context.suggestGuidance || !Array.isArray(input.guidance) || input.guidance.length > 3) {
          throw invalid('The requester must enable guidance suggestions. Submit up to three suggestions.')
        }
        for (const candidate of input.guidance) {
          if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate) ||
              (candidate.draft !== undefined && (!Number.isSafeInteger(candidate.draft) || candidate.draft < 1 || candidate.draft > frames.length))) {
            throw invalid('Provide suggestion text and an optional draft number from this task.')
          }
          editMemory(database, canvas, { id: worker.account_id, name: worker.label },
            { operation: 'propose', revision: readMemory(database, canvas).revision, text: candidate.text,
              frame: candidate.draft === undefined ? undefined : frames[candidate.draft - 1] })
        }
      }
      database.prepare('UPDATE canvases SET updated_at = ? WHERE id = ?').run(time, canvas.id)
      finish(task, 'completed', time, JSON.stringify(frames), null)
      return { id: task, state: 'completed', frames }
    })
  }

  function finish(task: string, status: 'failed' | 'completed', time: number, output: string | null, failure: string | null) {
    database.prepare(`
      UPDATE design_tasks SET state = ?, updated_at = ?, output = coalesce(?, output), failure = ?, lease = NULL, lease_agent = NULL, lease_until = NULL
        WHERE id = ?
    `).run(status, time, output, failure, task)
  }

  function verifyActive(worker: Worker, input: { task: string, lease: string }) {
    const canvas = canvases.getSummary(worker.account_id, worker.canvas_id)
    if (!canEdit(canvas)) throw denied()
    expire(now())
    activeLease(worker, input, now())
  }

  function localRunners(actor: string, canvas: string) {
    if (!canEdit(canvases.getSummary(actor, canvas))) return 0
    const time = now()
    return Number(database.prepare(`SELECT count(*) AS count FROM local_runner_presence p JOIN agent_grants g ON g.id = p.grant_id
      WHERE g.account_id = ? AND g.canvas_id = ? AND g.scope = 'edit' AND g.allow_tasks = 1 AND g.expires_at > ? AND p.seen_at > ?`)
      .get(actor, canvas, time, time - runnerAge)?.count)
  }

  function runnerPresence(worker: Worker, online: boolean) {
    if (!canEdit(canvases.getSummary(worker.account_id, worker.canvas_id))) throw denied()
    if (online) database.prepare(`INSERT INTO local_runner_presence (grant_id, seen_at) VALUES (?, ?)
      ON CONFLICT(grant_id) DO UPDATE SET seen_at = excluded.seen_at`).run(worker.id, now())
    else database.prepare('DELETE FROM local_runner_presence WHERE grant_id = ?').run(worker.id)
    return { online, expiresIn: runnerAge / 1000 }
  }

  return { change, list, preview, sharedProgress, readAttachment, verifyActive, localRunners, runnerPresence, work, monitor }
}
