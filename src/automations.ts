import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { createCanvases } from './canvases.js'
import type { createDesignTasks } from './design-tasks.js'
import { writeTransaction } from './database.js'
import { RequestError } from './http.js'
import type { createMetaCreatives } from './meta-creatives.js'
import type { createRepositoryImport } from './repository-import.js'

const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
type Trigger = 'manual' | 'approval' | 'schedule'
type Step = 'meta' | 'queue' | 'wait' | 'record' | 'slack' | 'ticket'
type Schedule = { zone: string, time: string, frequency: 'daily' | 'weekdays' | 'weekly', weekday?: string }
type Definition = { steps: Step[], page: string | null, brief: string, schedule?: Schedule, ticketGrant?: string }
type Automation = { id: string, canvas_id: string, account_id: string, name: string, trigger: Trigger, enabled: number,
  revision: number, definition: string, last_occurrence: string | null }
type Approval = { frame: string, revision: number }
type Ticket = { state: 'unconfirmed' | 'sent' | 'rejected' | 'reviewed', repository: string, url?: string }
type Handoff = { approvals: Approval[], frames: string[], ticket?: Ticket }
type Run = { id: string, state: string, step: number, trigger: string, definition: string, approvals: string,
  task: string | null, output: string, handoff: string | null, message: string | null, started: number, next_at: number }

function invalid(message: string): never {
  throw new RequestError(422, 'INVALID_AUTOMATION', message)
}

function formatDay(zone: string) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23', weekday: 'short' })
}

export function localOccurrence(schedule: Schedule, now: number) {
  const parts = Object.fromEntries(formatDay(schedule.zone).formatToParts(now).map(part => [part.type, part.value]))
  if (schedule.frequency === 'weekdays' && (parts.weekday === 'Sat' || parts.weekday === 'Sun')) return undefined
  if (schedule.frequency === 'weekly' && parts.weekday !== schedule.weekday) return undefined
  if (parts.hour + ':' + parts.minute < schedule.time) return undefined
  return [parts.year, parts.month, parts.day].join('-')
}

function definition(trigger: Trigger, input: Record<string, unknown>, slackEnabled: boolean, metaEnabled: boolean): Definition {
  const preset = input.preset === 'design-handoff' ? ['queue', 'wait', 'record'] : input.preset === 'record' ? ['record']
    : input.preset === 'slack-handoff' ? ['record', 'slack'] : input.preset === 'meta-handoff' ? ['meta', 'record'] : undefined
  const selectedPreset = input.preset === 'ticket-handoff' ? ['record', 'ticket'] : preset
  const sequence = Array.isArray(input.steps) ? input.steps
    : typeof input.steps === 'string' && input.steps.trim() ? input.steps.split(',').map(value => value.trim()) : selectedPreset
  if (!sequence?.length || sequence.length > 6) return invalid('Choose a preset or one to six ordered steps.')
  let queued = false
  for (const [index, step] of sequence.entries()) {
    if (step === 'meta') {
      if (!metaEnabled || index !== 0) return invalid('Pull Meta creatives first on the configured canvas.')
    } else if (step === 'queue' && !queued) queued = true
    else if (step === 'wait' && queued) queued = false
    else if (step === 'slack') {
      if (!slackEnabled || queued || sequence[index - 1] !== 'record' || index !== sequence.length - 1) {
        return invalid('Post to the configured Slack channel as the last step after recording a handoff.')
      }
    } else if (step === 'ticket') {
      if (queued || sequence[index - 1] !== 'record' || index !== sequence.length - 1) {
        return invalid('Create a ticket as the last step after recording a handoff.')
      }
    } else if (step !== 'record' || queued) return invalid('Each queue step must be followed by a wait before queuing again or recording a handoff.')
  }
  if (queued) return invalid('Add a wait step for the queued design task.')
  const page = typeof input.page === 'string' && input.page ? input.page : null
  const brief = typeof input.brief === 'string' ? input.brief.trim() : ''
  if (sequence.includes('queue') && (!page || !brief || brief.length > 6000)) {
    return invalid('Choose a page and a design brief up to 6,000 characters.')
  }
  if (sequence.includes('meta') && !page) return invalid('Choose a destination page for Meta creatives.')
  const result: Definition = { steps: sequence as Step[], page, brief }
  if (sequence.includes('ticket')) {
    if (typeof input.ticketGrant !== 'string' || !/^[a-f0-9-]{36}$/.test(input.ticketGrant)) {
      return invalid('Choose the connected GitHub repository for the ticket.')
    }
    result.ticketGrant = input.ticketGrant
  }
  if (trigger === 'schedule') {
    const { zone, time, frequency, weekday } = input
    if (typeof zone !== 'string' || zone.length > 80 || !/^(?:UTC|[A-Za-z][\w+-]*(?:\/[\w+-]+)+)$/.test(zone) ||
      typeof time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time) ||
      (frequency !== 'daily' && frequency !== 'weekdays' && frequency !== 'weekly') ||
      (frequency === 'weekly' && (typeof weekday !== 'string' || !weekdays.includes(weekday)))) {
      return invalid('Choose a time, IANA time zone and valid recurrence.')
    }
    try { formatDay(zone) } catch { return invalid('Enter a valid IANA time zone.') }
    result.schedule = { zone, time, frequency, weekday: frequency === 'weekly' ? String(weekday) : undefined }
  }
  return result
}

export function createAutomations(database: DatabaseSync, canvases: ReturnType<typeof createCanvases>,
  tasks: ReturnType<typeof createDesignTasks>, now = Date.now, slack?: {
    available: (account: string, canvas: string) => boolean,
    post: (account: string, canvas: string, run: string) => string,
  }, meta?: Pick<ReturnType<typeof createMetaCreatives>, 'available' | 'step'>, shutdown = new AbortController().signal,
  tickets?: Pick<ReturnType<typeof createRepositoryImport>, 'ticketRepository' | 'createTicket'>, origin?: () => URL) {
  const active = "state IN ('queued', 'running')"
  const history = database.prepare('SELECT * FROM automation_runs WHERE automation = ? ORDER BY started DESC, id LIMIT 20')
  const ticketInFlight = new Set<string>()
  const needsTicketReview = database.prepare("SELECT 1 FROM automation_runs WHERE automation = ? AND json_extract(handoff, '$.ticket.state') = 'unconfirmed'")

  function owner(actor: string, canvas: string) {
    if (canvases.getSummary(actor, canvas).role !== 'owner') {
      throw new RequestError(403, 'CANVAS_OWNER_REQUIRED', 'Only a canvas owner can manage automations.')
    }
  }

  function list(actor: string, canvas: string) {
    owner(actor, canvas)
    const rows = database.prepare('SELECT * FROM design_automations WHERE canvas_id = ? AND account_id = ? ORDER BY name, id')
      .all(canvas, actor) as Automation[]
    return rows.map(({ id, name, enabled, trigger, revision, definition }) => ({ id, name, enabled: enabled === 1, trigger,
      revision, definition: JSON.parse(definition) as Definition, history: (history.all(id) as Run[]).map(run => ({ id: run.id,
        trigger: run.trigger, state: run.state, step: run.step, task: run.task,
        handoff: run.handoff ? JSON.parse(run.handoff) as Handoff : undefined,
        message: run.message, started: run.started })) }))
  }

  function enqueue(flow: Automation, trigger: Trigger, occurrence?: string) {
    if (needsTicketReview.get(flow.id)) {
      if (trigger === 'manual') throw new RequestError(409, 'TICKET_REVIEW_REQUIRED', 'Review the unconfirmed ticket at GitHub before running this automation again.')
      return null
    }
    if (database.prepare(`SELECT 1 FROM automation_runs WHERE automation = ? AND ${active}`).get(flow.id)) {
      if (trigger === 'manual') throw new RequestError(409, 'AUTOMATION_BUSY', 'This automation already has an active run.')
      return null
    }
    const approved = flow.trigger === 'approval' ? database.prepare(`SELECT f.id AS frame, f.approved_revision AS revision
      FROM frames f JOIN pages p ON p.id = f.page_id AND p.canvas_id = f.canvas_id
      JOIN frame_versions v ON v.frame_id = f.id AND v.revision = f.approved_revision
      WHERE f.canvas_id = ? AND f.approval = 'approved' AND p.archived = 0 AND f.hidden = 0 AND NOT EXISTS (
        SELECT 1 FROM automation_approvals a WHERE a.automation = ? AND a.frame = f.id AND a.revision = f.approved_revision
      ) ORDER BY v.timestamp, f.id LIMIT 10`).all(flow.canvas_id, flow.id) as Approval[] : []
    if (flow.trigger === 'approval' && !approved.length) return null
    const id = randomUUID(), time = now()
    database.prepare(`INSERT INTO automation_runs (id, automation, trigger, definition, approvals, state, started, next_at)
      VALUES (?, ?, ?, ?, ?, 'queued', ?, ?)`).run(id, flow.id, trigger, flow.definition, JSON.stringify(approved), time, time)
    const record = database.prepare('INSERT INTO automation_approvals VALUES (?, ?, ?)')
    for (const item of approved) record.run(flow.id, item.frame, item.revision)
    if (occurrence) database.prepare('UPDATE design_automations SET last_occurrence = ? WHERE id = ?').run(occurrence, flow.id)
    database.prepare(`DELETE FROM automation_runs WHERE id IN (SELECT id FROM automation_runs WHERE automation = ?
      AND NOT (${active}) ORDER BY started DESC, id LIMIT -1 OFFSET 19)`).run(flow.id)
    return id
  }

  function stopTask(flow: Automation, task: string | null) {
    if (!task) return
    const state = database.prepare('SELECT state FROM design_tasks WHERE id = ? AND requester_id = ? AND canvas_id = ?')
      .get(task, flow.account_id, flow.canvas_id)?.state
    if (state === 'queued' || state === 'running') {
      try { tasks.change(flow.account_id, flow.canvas_id, { action: 'stop', task }) } catch (failure) {
        if (!(failure instanceof RequestError) || failure.code !== 'DESIGN_TASK_STALE') throw failure
      }
    }
  }

  function manage(actor: string, canvas: string, input: Record<string, unknown>) {
    return writeTransaction(database, () => {
      owner(actor, canvas)
      const flow = typeof input.id === 'string' ? database.prepare('SELECT * FROM design_automations WHERE id = ? AND canvas_id = ? AND account_id = ?')
        .get(input.id, canvas, actor) as Automation | undefined : undefined
      const action = input.action
      if (action !== 'create' && !flow) throw new RequestError(404, 'AUTOMATION_UNAVAILABLE', 'This automation is unavailable.')
      if (action === 'run') return { id: flow!.id, run: enqueue(flow!, 'manual') }
      if (action === 'review-ticket') {
        const run = input.run
        const reviewed = typeof run === 'string' && !ticketInFlight.has(run) && database.prepare(`UPDATE automation_runs
          SET handoff = json_set(handoff, '$.ticket.state', 'reviewed') WHERE id = ? AND automation = ?
          AND NOT (${active}) AND json_extract(handoff, '$.ticket.state') = 'unconfirmed'`).run(run, flow!.id).changes
        if (!reviewed) {
          throw new RequestError(409, 'TICKET_REVIEW_UNAVAILABLE', 'This ticket is no longer available for review.')
        }
        return { id: flow!.id }
      }
      if (action === 'stop' || action === 'delete') {
        if (action === 'delete' && needsTicketReview.get(flow!.id)) {
          throw new RequestError(409, 'TICKET_REVIEW_REQUIRED', 'Review the unconfirmed ticket at GitHub before deleting this automation.')
        }
        const pending = database.prepare(`SELECT id, task FROM automation_runs WHERE automation = ? AND ${active}`).get(flow!.id) as
          { id: string, task: string | null } | undefined
        if (pending) {
          stopTask(flow!, pending.task)
          database.prepare("UPDATE automation_runs SET state = 'stopped', message = 'Stopped by the owner' WHERE id = ?").run(pending.id)
        }
        if (action === 'delete') database.prepare('DELETE FROM design_automations WHERE id = ?').run(flow!.id)
        return { id: flow!.id }
      }
      const revision = flow?.revision
      if (flow && input.revision !== revision && input.revision !== String(revision)) {
        throw new RequestError(409, 'STALE_AUTOMATION', 'The automation changed. Reload before editing it.')
      }
      const enabled = input.enabled === true || input.enabled === 'on'
      if (action === 'toggle') {
        database.prepare('UPDATE design_automations SET enabled = ?, revision = revision + 1 WHERE id = ?').run(Number(enabled), flow!.id)
        return { id: flow!.id }
      }
      if (action !== 'create' && action !== 'update') return invalid('Choose an automation action.')
      const { trigger } = input
      const name = typeof input.name === 'string' ? input.name.trim() : ''
      if (!name || name.length > 80 || (trigger !== 'approval' && trigger !== 'schedule' && trigger !== 'manual')) {
        return invalid('Enter an automation name and select a trigger.')
      }
      const hasSlack = input.preset === 'slack-handoff' || (Array.isArray(input.steps) || typeof input.steps === 'string') && input.steps.includes('slack')
      const data = definition(trigger, input, Boolean(hasSlack && slack?.available(actor, canvas)), Boolean(meta?.available(actor, canvas)))
      if (data.ticketGrant) {
        if (!tickets || !origin) return invalid('GitHub ticket creation is unavailable.')
        tickets.ticketRepository(actor, canvas, data.ticketGrant)
      }
      if ((data.steps.includes('queue') || data.steps.includes('meta')) && !database.prepare('SELECT 1 FROM pages WHERE id = ? AND canvas_id = ? AND archived = 0')
        .get(data.page, canvas)) return invalid('Choose an available destination page in this canvas.')
      const id = flow?.id ?? randomUUID()
      if (flow) database.prepare(`UPDATE design_automations SET name = ?, enabled = ?, trigger = ?, definition = ?, revision = revision + 1 WHERE id = ?`)
        .run(name, Number(enabled), trigger, JSON.stringify(data), id)
      else {
        const added = database.prepare(`INSERT INTO design_automations (id, canvas_id, account_id, name, enabled, trigger, definition)
          SELECT ?, ?, ?, ?, ?, ?, ? WHERE (SELECT count(*) FROM design_automations WHERE canvas_id = ?) < 8`)
          .run(id, canvas, actor, name, Number(enabled), trigger, JSON.stringify(data), canvas)
        if (!added.changes) throw new RequestError(429, 'AUTOMATION_LIMIT', 'Remove an existing automation before creating another.')
      }
      return { id }
    })
  }

  function advance(flow: Automation, run: Run) {
    const approvals = JSON.parse(run.approvals) as Approval[]
    const settings = JSON.parse(run.definition) as Definition
    const time = now()
    const finish = (state: string, message: string) => {
      stopTask(flow, run.task)
      database.prepare('UPDATE automation_runs SET state = ?, message = ? WHERE id = ?').run(state, message, run.id)
    }
    const recheck = () => {
      owner(flow.account_id, flow.canvas_id)
      for (const item of approvals) {
        const frame = canvases.frame(flow.account_id, flow.canvas_id, item.frame)
        if (frame.hidden) throw new RequestError(409, 'APPROVAL_STALE', 'An approved frame is no longer visible.')
        canvases.approvedVersion(flow.account_id, flow.canvas_id, item.frame, String(item.revision))
      }
    }
    try {
      recheck()
    } catch (failure) {
      if (!(failure instanceof RequestError)) throw failure
      finish('stopped', 'Approval or canvas access is no longer current.')
      return
    }
    if (time - run.started >= 60 * 60_000) {
      finish('failed', 'The automation timed out after one hour.')
      return
    }
    const action = settings.steps[run.step]
    if (action === 'meta') {
      try {
        if (!meta || !settings.page) return invalid('The Meta step is unavailable.')
        if (run.state === 'queued') database.prepare("UPDATE automation_runs SET state = 'running' WHERE id = ?").run(run.id)
        const current = () => {
          const active = database.prepare("SELECT 1 FROM automation_runs WHERE id = ? AND state = 'running' AND step = ?").get(run.id, run.step)
          if (!active || shutdown.aborted) return false
          try { recheck(); return true } catch (error) {
            if (error instanceof RequestError) return false
            throw error
          }
        }
        const result = meta.step({ account: flow.account_id, canvas: flow.canvas_id, current }, settings.page, run.id, shutdown)
        if (result.state === 'pending') {
          database.prepare("UPDATE automation_runs SET state = 'running', next_at = ? WHERE id = ?").run(time + 1000, run.id)
        } else {
          database.prepare('UPDATE automation_runs SET step = step + 1, output = ?, next_at = ? WHERE id = ?')
            .run(JSON.stringify(result.frames), time, run.id)
        }
      } catch (error) {
        if (!(error instanceof RequestError)) throw error
        finish('failed', error.message)
      }
      return
    }
    if (action === 'queue') {
      try {
        const references = [...new Set([...approvals.map(item => item.frame), ...(JSON.parse(run.output) as string[])])].slice(0, 3)
        const queued = tasks.change(flow.account_id, flow.canvas_id, { action: 'queue', page: settings.page,
          brief: settings.brief, drafts: 1, references })
        database.prepare("UPDATE automation_runs SET state = 'running', step = step + 1, task = ?, next_at = ? WHERE id = ?")
          .run(queued.id, time, run.id)
      } catch (failure) {
        if (!(failure instanceof RequestError)) throw failure
        finish('failed', failure.message)
      }
      return
    }
    if (action === 'wait') {
      const task = database.prepare('SELECT state, output, lease_until FROM design_tasks WHERE id = ? AND canvas_id = ? AND requester_id = ?')
        .get(run.task, flow.canvas_id, flow.account_id)
      if (task?.state === 'queued' || task?.state === 'running' && Number(task.lease_until) > time) {
        database.prepare('UPDATE automation_runs SET next_at = ? WHERE id = ?').run(time + 1000, run.id)
        return
      }
      if (task?.state !== 'completed') {
        finish('failed', 'The design task failed, stopped or is no longer available.')
        return
      }
      const frames = [...new Set([...(JSON.parse(run.output) as string[]), ...(JSON.parse(String(task.output ?? '[]')) as string[])])]
      database.prepare('UPDATE automation_runs SET step = step + 1, output = ?, next_at = ? WHERE id = ?')
        .run(JSON.stringify(frames), time, run.id)
      return
    }
    if (action === 'record') {
      const frames = (JSON.parse(run.output) as string[]).filter(id => database.prepare('SELECT 1 FROM frames WHERE id = ? AND canvas_id = ?').get(id, flow.canvas_id))
      const handoff = { approvals, frames }
      database.prepare("UPDATE automation_runs SET state = 'running', step = step + 1, next_at = ?, handoff = ? WHERE id = ?")
        .run(time, JSON.stringify(handoff), run.id)
      return
    }
    if (action === 'ticket') {
      if (ticketInFlight.has(run.id)) {
        database.prepare('UPDATE automation_runs SET next_at = ? WHERE id = ?').run(time + 1000, run.id)
        return
      }
      const handoff = run.handoff && JSON.parse(run.handoff) as Handoff
      if (!handoff || !settings.ticketGrant || !tickets || !origin) {
        finish('failed', 'The GitHub ticket handoff is unavailable.')
        return
      }
      if (handoff.ticket?.state === 'unconfirmed') {
        finish('failed', 'GitHub may have created this ticket. Review the repository before running again.')
        return
      }
      if (ticketInFlight.size >= 4) {
        database.prepare('UPDATE automation_runs SET next_at = ? WHERE id = ?').run(time + 1000, run.id)
        return
      }
      const current = () => {
        if (shutdown.aborted || !database.prepare(`SELECT 1 FROM automation_runs WHERE id = ? AND ${active} AND step = ?`).get(run.id, run.step)) return false
        try {
          recheck()
          const frame = database.prepare('SELECT 1 FROM frames WHERE id = ? AND canvas_id = ?')
          return handoff.frames.every(id => frame.get(id, flow.canvas_id))
        } catch (error) {
          if (error instanceof RequestError) return false
          throw error
        }
      }
      const selected = settings.ticketGrant
      const body = () => {
        const base = new URL('/canvas/' + flow.canvas_id, origin())
        const approved = new Set(approvals.map(item => item.frame))
        const links = [
          ...approvals.map(({ frame, revision }) => new URL(`${base.pathname}/frames/${frame}/preview?revision=${revision}`, base).href),
          ...handoff.frames.filter(frame => !approved.has(frame)).map(frame => new URL('?frame=' + frame, base).href),
        ]
        return [base.href, ...links.slice(0, 20).map(link => '- ' + link), '', 'DesignDesk run: ' + run.id].join('\n')
      }
      database.prepare('UPDATE automation_runs SET next_at = ? WHERE id = ?').run(time + 1000, run.id)
      ticketInFlight.add(run.id)
      void Promise.resolve().then(async () => {
        try {
          const repository = tickets.ticketRepository(flow.account_id, flow.canvas_id, selected)
          let reserved = false
          const result = await tickets.createTicket({ id: flow.account_id, name: '', canvas: flow.canvas_id, current },
            selected, { title: 'DesignDesk handoff', body: body() }, () => {
              if (!current()) return false
              const ticket: Ticket = { state: 'unconfirmed', repository }
              const updated = database.prepare(`UPDATE automation_runs SET handoff = ? WHERE id = ?
                AND json_extract(handoff, '$.ticket.state') IS NULL`).run(JSON.stringify({ ...handoff, ticket }), run.id)
              reserved = Boolean(updated.changes)
              return reserved
            })
          if (!reserved || result.state === 'unconfirmed') return
          const ticket: Ticket = { repository, ...result }
          writeTransaction(database, () => {
            database.prepare('UPDATE automation_runs SET handoff = ? WHERE id = ?').run(JSON.stringify({ ...handoff, ticket }), run.id)
            if (result.state === 'sent') {
              database.prepare(`UPDATE automation_runs SET step = step + 1, next_at = ? WHERE id = ? AND ${active}`).run(now(), run.id)
            } else {
              database.prepare(`UPDATE automation_runs SET state = 'failed', message = ? WHERE id = ? AND ${active}`)
                .run('GitHub rejected this ticket. Verify repository settings and Issues write permission.', run.id)
            }
          })
        } catch {
          database.prepare(`UPDATE automation_runs SET state = 'stopped', message = ? WHERE id = ? AND ${active}`)
            .run('GitHub access, approval or canvas access could not be confirmed.', run.id)
        } finally {
          ticketInFlight.delete(run.id)
        }
      }).catch(() => console.error(JSON.stringify({ event: 'ticket_handoff_failed' })))
      return
    }
    if (action === 'slack') {
      let delivery
      try { delivery = slack?.post(flow.account_id, flow.canvas_id, run.id) } catch (error) {
        if (!(error instanceof RequestError)) throw error
        finish('stopped', 'Slack access or the recorded handoff is no longer current.')
        return
      }
      if (delivery === 'pending') {
        database.prepare('UPDATE automation_runs SET next_at = ? WHERE id = ?').run(time + 1000, run.id)
      } else if (delivery === 'sent') {
        database.prepare('UPDATE automation_runs SET step = step + 1, next_at = ? WHERE id = ?').run(time, run.id)
      } else {
        finish('failed', delivery === 'unconfirmed' ? 'Slack delivery is unconfirmed. Check the channel before posting again.' : 'Slack delivery is unavailable.')
      }
      return
    }
    database.prepare("UPDATE automation_runs SET state = 'completed', message = NULL WHERE id = ?").run(run.id)
  }

  function tick() {
    if (!database.prepare(`SELECT 1 FROM design_automations WHERE enabled = 1 AND trigger <> 'manual'
      UNION ALL SELECT 1 FROM automation_runs WHERE ${active} LIMIT 1`).get()) return
    writeTransaction(database, () => {
      const flows = database.prepare(`SELECT * FROM design_automations WHERE enabled = 1 AND trigger <> 'manual'
        ORDER BY last_checked, id LIMIT 8`).all() as Automation[]
      const time = now()
      for (const flow of flows) {
        database.prepare('UPDATE design_automations SET last_checked = ? WHERE id = ?').run(time, flow.id)
        try { owner(flow.account_id, flow.canvas_id) } catch (failure) {
          if (!(failure instanceof RequestError)) throw failure
          continue
        }
        if (flow.trigger === 'approval') enqueue(flow, 'approval')
        else {
          const schedule = (JSON.parse(flow.definition) as Definition).schedule!
          const occurrence = localOccurrence(schedule, time)
          if (occurrence && occurrence !== flow.last_occurrence) enqueue(flow, 'schedule', occurrence)
        }
      }
      const queued = database.prepare(`SELECT * FROM automation_runs WHERE ${active} AND next_at <= ? ORDER BY next_at, id LIMIT 1`)
        .get(time) as (Run & { automation: string }) | undefined
      if (!queued) return
      const flow = database.prepare('SELECT * FROM design_automations WHERE id = ?').get(queued.automation) as Automation | undefined
      if (flow) advance(flow, queued)
    })
  }

  return { list, manage, tick }
}
