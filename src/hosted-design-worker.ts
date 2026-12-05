import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { createDesignTasks } from './design-tasks.js'
import type { createModelAccounts } from './model-accounts.js'
import type { createModelProvider } from './model-provider.js'
import { RequestError } from './http.js'

type Job = { id: string, canvas_id: string, requester_id: string, model_connection: string, model_id: string, model_revision: number }

export function createHostedDesignWorker(database: DatabaseSync, tasks: ReturnType<typeof createDesignTasks>,
  models: ReturnType<typeof createModelAccounts>, provider: ReturnType<typeof createModelProvider>,
  now = Date.now, shutdown?: AbortSignal, onProviderFailure?: () => void) {
  const lifecycle = new AbortController()
  const signal = shutdown ? AbortSignal.any([shutdown, lifecycle.signal]) : lifecycle.signal
  let running = false

  async function tick() {
    if (!models.enabled || signal.aborted || running) return
    const job = database.prepare(`
      SELECT id, canvas_id, requester_id, model_connection, model_id, model_revision
      FROM design_tasks WHERE state = 'queued' AND model_connection IS NOT NULL ORDER BY created_at, id LIMIT 1
    `).get() as Job | undefined
    if (!job) return
    running = true
    const worker = { id: randomUUID(), label: 'Hosted model', account_id: job.requester_id, canvas_id: job.canvas_id, hostedTask: job.id }
    const choice = { connection: job.model_connection, model: job.model_id }
    let lease: { task: string, lease: string } | undefined
    let monitor: NodeJS.Timeout | undefined

    const credential = () => {
      const current = models.credential(job.requester_id, choice)
      if (current.revision !== job.model_revision) {
        throw new RequestError(409, 'MODEL_ACCOUNT_CHANGED', 'The model key changed. Queue a new task to use the new connection.')
      }
      return current
    }
    try {
      const claim = tasks.work(worker, 'claim', {})
      if (!('task' in claim) || !claim.task) return
      const task = claim.task
      if (typeof task.lease !== 'string' || typeof task.attempt !== 'number') throw new Error('Invalid hosted claim')
      lease = { task: job.id, lease: task.lease }
      const original = credential()
      worker.label = (original.provider === 'openai' ? 'OpenAI' : 'Anthropic') + ' · ' + original.model
      const request = new AbortController()
      const cancellation = AbortSignal.any([signal, request.signal])
      monitor = setInterval(() => {
        if (cancellation.aborted) return
        try {
          tasks.verifyActive(worker, lease!)
          credential()
        } catch {
          request.abort()
        }
      }, 300)
      monitor.unref()
      try {
        const supported = await provider.catalog(original.provider, original.secret, cancellation)
        if (!supported.includes(choice.model)) {
          throw new RequestError(409, 'MODEL_WITHDRAWN', 'The selected model is no longer available. Choose a different model and queue a new task.')
        }
      } catch (error) {
        // A transient catalog failure can use this account's last verified catalog.
        if (!(error instanceof RequestError) || error.code !== 'MODEL_PROVIDER_UNAVAILABLE' || cancellation.aborted) throw error
        onProviderFailure?.()
      }
      if (cancellation.aborted) throw new RequestError(409, 'MODEL_RUN_CANCELLED', 'The model run lost its active authorization.')
      const attachments = task.attachments.map(asset => tasks.readAttachment(worker, { ...lease, asset }))
      const images = attachments.map(asset => Buffer.from(asset.bytes).toString('base64'))
      const imageDescriptions = attachments.flatMap((asset, index) => asset.description ? [{ image: index + 1, description: asset.description }] : [])
      let handoffs: string[] = []
      let context = task.context
      for (const [step, specialist] of task.pipeline.entries()) {
        tasks.verifyActive(worker, lease)
        const current = credential()
        const final = step === task.pipeline.length - 1
        const claimed = tasks.work(worker, 'feedback', lease)
        const feedback = 'feedback' in claimed && Array.isArray(claimed.feedback) ? claimed.feedback : []
        const input = JSON.stringify({ brief: task.brief, drafts: task.drafts, specialist, context, handoffs,
          guidance: task.guidance, suggestGuidance: task.suggestGuidance, feedback,
          ...(imageDescriptions.length ? { imageDescriptions } : {}),
          responseContract: feedback.length ? 'Include answers as an array of {"id":"feedback ID","message":"user-facing answer"}.' : undefined })
        if (Buffer.byteLength(input) > 64 * 1024) {
          throw new RequestError(422, 'MODEL_CONTEXT_LIMIT', 'Choose fewer references or shorten the guide for this model run.')
        }
        const result = await provider.generate(current, input, images, final, cancellation)
        if (signal.aborted) return
        database.prepare(`
          INSERT OR IGNORE INTO model_usage (task_id, attempt, step, account_id, connection_id, provider, model, input_tokens, output_tokens, created_at)
          SELECT id, ?, ?, requester_id, ?, ?, ?, ?, ?, ? FROM design_tasks WHERE id = ? AND requester_id = ?
        `).run(task.attempt, step, current.connection, current.provider, current.model, result.inputTokens, result.outputTokens,
          now(), job.id, job.requester_id)
        tasks.verifyActive(worker, lease)
        credential()
        if (feedback.length) {
          const answers = Array.isArray(result.output.answers) ? result.output.answers.slice(0, 20) : []
          for (const entry of feedback) {
            const answer = answers.find(candidate => candidate?.id === entry.id)
            if (!answer) throw new RequestError(422, 'MODEL_FEEDBACK_INCOMPLETE', 'The model did not answer all claimed feedback. Retry the task.')
            tasks.work(worker, 'answer', { ...lease, feedback: entry.id, message: answer.message })
          }
        }
        if (final) {
          tasks.work(worker, 'complete', { ...lease, designs: result.output.designs,
            guidance: task.suggestGuidance ? result.output.guidance : undefined })
        } else {
          const next = tasks.work(worker, 'advance', { ...lease, step, handoff: result.output.handoff })
          if ('handoffs' in next && Array.isArray(next.handoffs)) handoffs = next.handoffs
          if ('context' in next && next.context) context = next.context
        }
      }
    } catch (error) {
      if (signal.aborted) return
      if (error instanceof RequestError && error.status >= 500 && error.code.startsWith('MODEL_')) onProviderFailure?.()
      let failure = error instanceof RequestError ? error.message : 'The hosted worker could not finish. Retry the task.'
      if (lease) {
        try {
          tasks.verifyActive(worker, lease)
          try {
            credential()
          } catch (error) {
            if (error instanceof RequestError) failure = error.message
          }
          tasks.work(worker, 'fail', { ...lease, message: failure })
        } catch (cannotFinish) {
          if (cannotFinish instanceof RequestError && cannotFinish.code !== 'DESIGN_TASK_STALE') {
            database.prepare(`
              UPDATE design_tasks SET state = 'failed', failure = 'The requester lost edit access.', updated_at = ?,
                lease = NULL, lease_agent = NULL, lease_until = NULL WHERE id = ? AND lease = ? AND state = 'running'
            `).run(now(), job.id, lease.lease)
          }
        }
      } else {
        database.prepare(`
          UPDATE design_tasks SET state = 'failed', failure = ?, updated_at = ? WHERE id = ? AND state = 'queued'
        `).run(failure, now(), job.id)
      }
    } finally {
      clearInterval(monitor)
      running = false
    }
  }

  return { tick, stop: () => lifecycle.abort() }
}
