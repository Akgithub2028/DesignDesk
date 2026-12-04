import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { parseArgs } from 'node:util'

const stdoutLimit = 160 * 1024
const shutdown = new AbortController()

function event(type, details = {}) {
  console.log(JSON.stringify({ type, ...details }))
}

function settings() {
  const { values } = parseArgs({ options: {
    command: { type: 'string' }, arg: { type: 'string', multiple: true },
    'forward-env': { type: 'string', multiple: true }, once: { type: 'boolean' },
    poll: { type: 'string' }, model: { type: 'string' }, effort: { type: 'string' },
  } })
  const origin = new URL(process.env.DESIGNDESK_URL ?? '')
  const loopback = origin.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname)
  const key = process.env.DESIGNDESK_AGENT_KEY
  const poll = Number(values.poll ?? 3000)
  if ((!loopback && origin.protocol !== 'https:') || origin.username || origin.password || origin.pathname !== '/' ||
      origin.search || origin.hash || !/^dd_agent_[a-f0-9]{64}$/.test(key ?? '') || !values.command ||
      !Number.isInteger(poll) || poll < 1000 || poll > 10_000) throw new Error('Invalid instance or local runner settings.')
  const requested = values['forward-env'] ?? []
  if (requested.some(name => !/^[a-z_][a-z0-9_]*$/i.test(name) || name.toUpperCase() === 'DESIGNDESK_AGENT_KEY')) {
    throw new Error('Use explicit environment variable names. The runner credential is always kept private.')
  }
  const allowed = new Set(['PATH', 'TMPDIR', 'TMP', 'TEMP', 'LANG', 'SystemRoot', ...requested])
  const environment = Object.fromEntries([...allowed].filter(name => process.env[name] !== undefined).map(name => [name, process.env[name]]))
  return { endpoint: new URL('/api/v1/mcp', origin), key, command: resolve(values.command), args: values.arg ?? [],
    environment, once: values.once, poll, model: values.model?.slice(0, 128), effort: values.effort?.slice(0, 40) }
}

async function jsonBody(response) {
  const chunks = []
  let size = 0
  for await (const chunk of response.body) {
    size += chunk.length
    if (size > 5 * 1024 * 1024) throw new Error('DesignDesk returned too much task data.')
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks, size).toString('utf8'))
}

function client(config) {
  return async function call(name, args, signal) {
    const timeout = AbortSignal.timeout(12_000)
    const reply = await fetch(config.endpoint, {
      method: 'POST', redirect: 'error', signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      headers: { authorization: 'Bearer ' + config.key, 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    })
    if (!reply.ok) {
      await reply.body?.cancel()
      throw Object.assign(new Error('DesignDesk did not accept the runner credentials or request.'),
        { code: reply.status === 401 || reply.status === 403 ? 'AGENT_AUTH_REQUIRED' : 'RUNNER_REQUEST_FAILED' })
    }
    const payload = await jsonBody(reply)
    if (payload.id !== 1 || payload.jsonrpc !== '2.0' || !payload.result || payload.result.isError) {
      throw Object.assign(new Error('The runner operation was rejected.'), { code: payload.result?.structuredContent?.code ?? 'RUNNER_REQUEST_FAILED' })
    }
    return payload.result
  }
}

async function *workerMessages(stream) {
  let pending = Buffer.alloc(0)
  for await (const chunk of stream) {
    let offset = 0
    for (;;) {
      const newline = chunk.indexOf(10, offset)
      const end = newline < 0 ? chunk.length : newline
      if (pending.length + end - offset > stdoutLimit) throw new Error('Worker message is too large.')
      pending = Buffer.concat([pending, chunk.subarray(offset, end)])
      if (newline < 0) break
      const message = pending.toString('utf8').trim()
      pending = Buffer.alloc(0)
      if (message) yield JSON.parse(message)
      offset = newline + 1
    }
  }
  if (pending.toString('utf8').trim()) yield JSON.parse(pending.toString('utf8'))
}

async function runTask(config, call, claimed) {
  const { id, lease, expiresAt, attachments, ...context } = claimed
  if (typeof id !== 'string' || typeof lease !== 'string' || !Number.isFinite(expiresAt)) throw new Error('Invalid local task lease.')
  const request = { task: id, lease }
  const stop = new AbortController()
  const recheck = new AbortController()
  const signal = AbortSignal.any([shutdown.signal, stop.signal, AbortSignal.timeout(Math.max(1, Math.min(300_000, expiresAt - Date.now())))])
  const inputs = []
  for (const asset of attachments ?? []) {
    const response = await call('read_task_attachment', { ...request, asset }, signal)
    const image = response.content?.find(part => part.type === 'image')
    if (!image) throw new Error('DesignDesk could not provide an authorized task image.')
    const description = response.structuredContent?.description
    inputs.push({ id: asset, mimeType: image.mimeType, data: image.data,
      ...(typeof description === 'string' ? { description, untrusted: true } : {}) })
  }
  if (context.repositoryCard) {
    const response = await call('read_repository_context', request, signal)
    if (!response.structuredContent?.untrusted || typeof response.structuredContent.source !== 'string') {
      throw new Error('DesignDesk could not provide authorized repository source.')
    }
    context.repositoryContext = response.structuredContent
  }
  await call('check_design_lease', request, signal)
  const child = spawn(config.command, config.args, { env: config.environment, stdio: ['pipe', 'pipe', 'ignore'], signal, killSignal: 'SIGKILL' })
  const closed = once(child, 'close').then(([code]) => code, () => null)
  child.stdin.on('error', () => undefined)
  child.stdin.end(JSON.stringify({ task: { id, ...context, attachments: inputs }, model: config.model, effort: config.effort }) + '\n')
  const monitorSignal = AbortSignal.any([signal, recheck.signal])
  const monitor = (async () => {
    try {
      while (!monitorSignal.aborted) {
        await delay(config.poll, undefined, { signal: monitorSignal })
        await call('check_design_lease', request, monitorSignal)
        await call('set_runner_presence', { online: true }, monitorSignal)
      }
    } catch {
      if (!monitorSignal.aborted) stop.abort()
    }
  })()
  let designs
  let updates = 0
  try {
    for await (const message of workerMessages(child.stdout)) {
      if (designs || !message || typeof message !== 'object') throw new Error('Invalid worker message.')
      if (message.type === 'checkpoint' && ++updates <= 64) {
        const { slot, sequence, stage, design } = message
        await call('checkpoint_design_task', { ...request, slot, sequence, stage, design }, signal)
        event('checkpoint', { task: id, slot, sequence })
      } else if (message.type === 'complete' && Array.isArray(message.designs)) designs = message.designs
      else throw new Error('Unsupported worker message.')
    }
    if (await closed !== 0 || !designs || signal.aborted) throw new Error('The worker stopped before returning a complete design.')
    recheck.abort()
    const completed = await call('complete_design_task', { ...request, designs }, signal)
    event('completed', { task: id, frames: completed.structuredContent?.frames ?? [] })
    return true
  } catch {
    if (signal.aborted) event('released', { task: id })
    else {
      stop.abort()
      try {
        await call('fail_design_task', { ...request, message: 'The local worker did not return a usable design. Check its configuration and retry.' })
        event('failed', { task: id })
      } catch { event('released', { task: id }) }
    }
    return false
  } finally {
    recheck.abort()
    await Promise.all([closed, monitor])
  }
}

async function main() {
  const config = settings()
  const call = client(config)
  try {
    await call('set_runner_presence', { online: true }, shutdown.signal)
    event('online')
    do {
      await call('set_runner_presence', { online: true }, shutdown.signal)
      const result = await call('claim_design_task', {}, shutdown.signal)
      const task = result.structuredContent?.task
      if (task) {
        event('claimed', { task: task.id })
        try {
          if (!await runTask(config, call, task) && config.once) process.exitCode = 1
        } catch {
          try {
            await call('fail_design_task', { task: task.id, lease: task.lease, message: 'The local runner could not prepare this task. Reconnect and retry.' })
            event('failed', { task: task.id })
          } catch { event('released', { task: task.id }) }
          if (config.once) process.exitCode = 1
        }
      } else if (config.once) event('idle')
      if (!config.once && !shutdown.signal.aborted) await delay(config.poll, undefined, { signal: shutdown.signal })
    } while (!config.once && !shutdown.signal.aborted)
  } finally {
    await call('set_runner_presence', { online: false }).catch(() => undefined)
  }
}

process.once('SIGINT', () => shutdown.abort())
process.once('SIGTERM', () => shutdown.abort())
try { await main() } catch {
  if (!shutdown.signal.aborted) {
    process.stderr.write('The local runner stopped. Check the DesignDesk connection, worker key and command.\n')
    process.exitCode = 1
  }
}
