import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { open, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { parseArgs } from 'node:util'
import { createLink, loadLink, loadSession, recordLinkedRevision, removeSession, saveSession } from './cli-local.js'
import type { ProjectLink } from './cli-local.js'

const sourceLimit = 24 * 1024

class CliError extends Error {
  constructor(public exit: number, public code: string, message: string) {
    super(message)
  }
}

function input(message: string) {
  return new CliError(2, 'INVALID_INPUT', message)
}

function remote(value: unknown, message: string) {
  const code = typeof value === 'string' && value ? value : 'REQUEST_REJECTED'
  const exits = new Map([
    ['AGENT_TOKEN_REQUIRED', 3], ['AGENT_EDIT_REQUIRED', 3], ['AGENT_TASK_ONLY', 3], ['ORIGIN_DENIED', 3], ['NATIVE_SESSION_REQUIRED', 3],
    ['NOT_FOUND', 4], ['FRAME_UNAVAILABLE', 4], ['STALE_FRAME', 5], ['FRAME_LOCKED', 5], ['FRAME_STREAMING', 5],
  ])
  return new CliError(exits.get(code) ?? 8, code, message)
}

function required(value: string | undefined, flag: string) {
  if (!value) throw input('Supply ' + flag + '.')
  return value
}

function canonicalOrigin(value: string) {
  let origin: URL
  try {
    origin = new URL(value)
  } catch {
    throw input('Set DESIGNDESK_URL to the instance origin.')
  }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname)
  if ((origin.protocol !== 'https:' && !(origin.protocol === 'http:' && loopback)) ||
      origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) {
    throw input('Use a bare HTTPS origin or an HTTP loopback origin for development.')
  }
  return origin
}

async function readLocal(file: string) {
  let handle
  try {
    handle = await open(file, constants.O_RDONLY | constants.O_NONBLOCK)
    if (!(await handle.stat()).isFile()) throw input('Choose a regular frame source file.')
    const buffer = Buffer.alloc(sourceLimit + 1)
    let offset = 0
    while (offset < buffer.length) {
      const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, null)
      if (!bytesRead) break
      offset += bytesRead
    }
    if (offset > sourceLimit) throw input('Keep the frame source within 24 KiB.')
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buffer.subarray(0, offset))
  } catch (error) {
    if (error instanceof CliError) throw error
    throw input('Unable to read a UTF-8 frame source file.')
  } finally {
    await handle?.close()
  }
}

type Frame = { id: string, title: string, revision: number, source: string, width: number, height: number }
type ToolResult<T> = { structuredContent: T, content?: { type: string, mimeType?: string, data?: string }[] }

function fingerprint(source: string) {
  return createHash('sha256').update(source).digest('hex')
}

async function readReply(response: Response) {
  const reader = response.body?.getReader()
  if (!reader) throw remote('INVALID_RESPONSE', 'The instance returned an empty tool response.')
  const chunks: Uint8Array[] = []
  let size = 0
  while (true) {
    const chunk = await reader.read()
    if (chunk.done) break
    size += chunk.value.length
    if (size > 8 * 1024 * 1024) {
      await reader.cancel()
      throw remote('RESPONSE_TOO_LARGE', 'The instance returned an oversized tool response.')
    }
    chunks.push(chunk.value)
  }
  try {
    return JSON.parse(Buffer.concat(chunks, size).toString('utf8'))
  } catch {
    throw remote('INVALID_RESPONSE', 'The instance returned malformed tool data.')
  }
}

function toolClient(origin: URL, key: string, timeout: number) {
  return async function call<T>(name: string, args: object, limit = timeout): Promise<ToolResult<T>> {
    const signal = AbortSignal.timeout(limit)
    try {
      const response = await fetch(new URL('/api/v1/mcp', origin), {
        method: 'POST', redirect: 'error', signal,
        headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
      })
      if (response.status === 401 || response.status === 403) {
        throw new CliError(3, 'AGENT_AUTH_REQUIRED', 'Use a current agent key with access to this canvas.')
      }
      if (response.status === 404) throw remote('NOT_FOUND', 'The requested canvas is unavailable.')
      if (response.status >= 500) throw new CliError(7, 'SERVICE_UNAVAILABLE', 'The instance could not process the request.')
      if (!response.ok) throw remote('REQUEST_REJECTED', 'The instance rejected the tool request.')
      const body = await readReply(response)
      const payload = body?.result?.structuredContent
      if (body?.result?.isError && typeof payload?.code === 'string' && typeof payload?.message === 'string') {
        throw remote(payload.code, payload.message)
      }
      if (body?.jsonrpc !== '2.0' || body?.id !== 1 || (!payload && !Array.isArray(body?.result?.content))) {
        throw remote('INVALID_RESPONSE', 'The instance returned an unexpected tool response.')
      }
      return body.result as ToolResult<T>
    } catch (error) {
      if (error instanceof CliError) throw error
      if (signal.aborted) throw new CliError(6, 'TIMEOUT', 'The instance did not respond before the timeout.')
      throw new CliError(7, 'SERVICE_UNAVAILABLE', 'Could not reach the configured DesignDesk instance.')
    }
  }
}

async function nativeRequest(origin: URL, path: string, timeout: number, options: { token?: string, body?: object } = {}) {
  const signal = AbortSignal.timeout(timeout)
  try {
    const response = await fetch(new URL('/api/v1/native/' + path, origin), {
      method: options.body ? 'POST' : 'GET', signal, redirect: 'error',
      headers: { ...(options.token ? { authorization: 'Bearer ' + options.token } : {}), 'content-type': 'application/json' },
      body: options.body ? JSON.stringify(options.body) : undefined,
    })
    return { status: response.status, data: await readReply(response) }
  } catch (error) {
    if (error instanceof CliError) throw error
    if (signal.aborted) throw new CliError(6, 'TIMEOUT', 'The instance did not respond before the timeout.')
    throw new CliError(7, 'SERVICE_UNAVAILABLE', 'Could not reach the configured DesignDesk instance.')
  }
}

async function login(origin: URL, timeout: number) {
  const deadline = Date.now() + timeout
  const start = await nativeRequest(origin, 'challenges', timeout, { body: {} })
  if (start.status !== 201) throw remote(start.data.error?.code, 'The instance could not start device sign-in.')
  const { proof, code, verificationUri, interval } = start.data
  if (typeof proof !== 'string' || !/^[a-f0-9]{64}$/.test(proof) || typeof code !== 'string' || !/^[A-F0-9]{10}$/.test(code) ||
      verificationUri !== new URL('/native/signin', origin).href || !Number.isInteger(interval) || interval < 1 || interval > 30) {
    throw remote('INVALID_RESPONSE', 'The instance returned an invalid sign-in challenge.')
  }
  console.error(JSON.stringify({ verificationUri, code }))
  while (Date.now() + interval * 1000 < deadline) {
    await delay(interval * 1000)
    const reply = await nativeRequest(origin, 'exchange', Math.max(1, deadline - Date.now()), { body: { proof } })
    if (reply.status === 202 || reply.data.error?.code === 'HANDOFF_SLOW_DOWN') continue
    if (reply.status !== 200) throw remote(reply.data.error?.code, 'The device sign-in could not be completed.')
    if (typeof reply.data.token !== 'string' || !/^[a-f0-9]{64}$/.test(reply.data.token) ||
        !Number.isInteger(reply.data.expiresIn) || reply.data.expiresIn < 1 || reply.data.expiresIn > 3600) {
      throw remote('INVALID_RESPONSE', 'The instance returned an invalid native session.')
    }
    const expiresAt = Date.now() + reply.data.expiresIn * 1000
    try {
      await saveSession(origin, { token: reply.data.token, expiresAt })
    } catch {
      throw input('Could not save the private DesignDesk session in the user configuration directory.')
    }
    return { origin: origin.origin, expiresAt }
  }
  throw new CliError(6, 'TIMEOUT', 'Device sign-in was not approved before the timeout.')
}

async function writeOutput(file: string, content: string | Buffer) {
  try {
    await writeFile(file, content, { flag: 'wx', mode: 0o600 })
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    throw input(code === 'EEXIST' ? 'The destination exists. Choose a new file to preserve your edits.' : 'Unable to write the destination file.')
  }
}

function frameId(value: string) {
  if (!/^[a-f0-9-]{36}$/.test(value)) throw input('Use a saved frame or canvas ID.')
  return value
}

function baseRevision(value: string | number | undefined) {
  const result = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value
  if (typeof result !== 'number' || !Number.isSafeInteger(result) || result < 0) {
    throw input('Supply the base revision from pull or status, or pull a linked file first.')
  }
  return result
}

async function run() {
  let args
  try {
    args = parseArgs({ args: process.argv.slice(2), allowPositionals: true, options: {
      frame: { type: 'string' }, file: { type: 'string' }, revision: { type: 'string' }, timeout: { type: 'string' },
      canvas: { type: 'string' }, format: { type: 'string' }, tool: { type: 'string' }, arguments: { type: 'string' },
      url: { type: 'string' }, account: { type: 'string' },
    } })
  } catch {
    throw input('Use a supported DesignDesk command with its documented flags.')
  }
  const { positionals: [command], values } = args
  if (args.positionals.length !== 1 || !['login', 'logout', 'link', 'status', 'pull', 'diff', 'push',
    'inspect', 'render', 'export', 'wait', 'mcp', 'session', 'resolve-link', 'editor-preview'].includes(command ?? '')) {
    throw input('Choose login, logout, link, status, pull, diff, push, inspect, render, export, wait, mcp, session, resolve-link or editor-preview.')
  }
  const deadlineLimit = command === 'login' ? 300000 : 120000
  const timeout = values.timeout === undefined ? (command === 'login' ? 300000 : 10000) : Number(values.timeout)
  if (!Number.isSafeInteger(timeout) || timeout < 1 || timeout > deadlineLimit) {
    throw input(`Use a timeout from 1 to ${deadlineLimit} milliseconds.`)
  }
  const origin = canonicalOrigin(required(process.env.DESIGNDESK_URL, 'DESIGNDESK_URL'))
  async function desktopSession(token: string) {
    const { status, data } = await nativeRequest(origin, 'session', timeout, { token })
    if (status !== 200) throw remote(data.error?.code, 'The instance could not confirm the desktop session.')
    const account = data.account
    if (typeof account?.id !== 'string' || !/^[a-f0-9-]{36}$/.test(account.id) || typeof account.name !== 'string') {
      throw remote('INVALID_RESPONSE', 'The instance returned an invalid desktop account.')
    }
    if (values.account !== undefined && values.account !== account.id) {
      throw remote('NATIVE_SESSION_REQUIRED', 'The desktop account changed. Resume the current session.')
    }
    return { origin: origin.origin, account: { id: account.id, name: account.name } }
  }
  if (command === 'login') return login(origin, timeout)
  if (command === 'logout') {
    const session = await loadSession(origin)
    if (!session) return { signedOut: true }
    if (values.account !== undefined) await desktopSession(session.token)
    const reply = await nativeRequest(origin, 'logout', timeout, { token: session.token, body: {} })
    if (reply.status !== 200 && reply.status !== 401) throw remote(reply.data.error?.code, 'The instance could not revoke this native session.')
    await removeSession(origin, session.token)
    return { signedOut: true }
  }
  if (command === 'session' || command === 'resolve-link' || command === 'editor-preview') {
    const session = await loadSession(origin)
    if (!session || session.expiresAt <= Date.now()) throw remote('NATIVE_SESSION_REQUIRED', 'Run login on this instance first.')
    if (command === 'session') return desktopSession(session.token)
    if (values.account !== undefined) await desktopSession(session.token)
    if (command === 'resolve-link') {
      let target: URL
      try { target = new URL(required(values.url, '--url')) } catch {
        throw input('Supply an absolute DesignDesk canvas URL with --url.')
      }
      const canvas = /^\/canvas\/([a-f0-9-]{36})$/.exec(target.pathname)?.[1]
      if (target.origin !== origin.origin || target.username || target.password || !canvas) {
        throw input('Use a canvas URL from the configured instance.')
      }
      const expected = new URL('/canvas/' + canvas, origin)
      const frame = target.searchParams.get('frame')
      if (frame !== null) expected.searchParams.set('frame', frameId(frame))
      const { status, data } = await nativeRequest(origin, 'canvases/' + canvas + expected.search, timeout, { token: session.token })
      if (status !== 200) throw remote(data.error?.code, 'The instance could not open this canvas destination.')
      if (data.destination !== expected.href) throw remote('INVALID_RESPONSE', 'The instance returned an unexpected canvas destination.')
      return { destination: expected.href }
    }
    const canvas = frameId(required(values.canvas, '--canvas'))
    const frame = frameId(required(values.frame, '--frame'))
    const file = required(values.file, '--file')
    const issued = await nativeRequest(origin, 'editor-grants', timeout, { token: session.token, body: { canvas, frame } })
    if (issued.status !== 201) throw remote(issued.data.error?.code, 'The instance could not issue an editor grant.')
    const grant: unknown = issued.data.grant
    if (typeof grant !== 'string' || !/^[a-f0-9]{64}$/.test(grant)) {
      throw remote('INVALID_RESPONSE', 'The instance returned an invalid editor grant.')
    }
    const preview = await nativeRequest(origin, 'editor-exchange', timeout, { body: { grant } })
    if (preview.status !== 200) throw remote(preview.data.error?.code, 'The instance could not exchange the editor grant.')
    const { canvas: resultCanvas, frame: resultFrame, revision, document } = preview.data
    if (resultCanvas !== canvas || resultFrame !== frame || !Number.isSafeInteger(revision) || typeof document !== 'string') {
      throw remote('INVALID_RESPONSE', 'The instance returned an unexpected editor preview.')
    }
    await writeOutput(file, document)
    return { canvas, frame, revision, file: resolve(file) }
  }
  function agentClient() {
    const key = process.env.DESIGNDESK_AGENT_KEY
    if (!key || !/^dd_agent_[a-f0-9]{64}$/.test(key)) {
      throw new CliError(3, 'AGENT_AUTH_REQUIRED', 'Set DESIGNDESK_AGENT_KEY to an active agent key.')
    }
    return toolClient(origin, key, timeout)
  }
  if (command === 'link') {
    const canvas = frameId(required(values.canvas, '--canvas'))
    const frame = values.frame === undefined ? undefined : frameId(values.frame)
    if (values.file && !frame) throw input('Supply a frame to link a source file.')
    if (frame) {
      const { structuredContent: preview } = await agentClient()<{ url: string }>('preview_frame', { frame })
      const design = new URL(preview.url)
      if (design.origin !== origin.origin || design.pathname !== '/canvas/' + canvas) {
        throw input('The frame does not belong to the selected canvas.')
      }
    } else {
      const session = await loadSession(origin)
      if (!session || session.expiresAt <= Date.now()) throw remote('NATIVE_SESSION_REQUIRED', 'Run login before linking a canvas.')
      const { status, data } = await nativeRequest(origin, 'canvases', timeout, { token: session.token })
      if (status !== 200) throw remote(data.error?.code, 'The instance could not list accessible canvases.')
      if (!Array.isArray(data.canvases) || !data.canvases.some((item: { id: string }) => item.id === canvas)) {
        throw remote('NOT_FOUND', 'This canvas is unavailable to the signed-in account.')
      }
    }
    const link = { origin: origin.origin, canvas, frame, file: values.file }
    try {
      await createLink(link)
    } catch (error) {
      throw input((error as NodeJS.ErrnoException).code === 'EEXIST' ? 'This directory already has a DesignDesk link.' : 'Unable to create the project link.')
    }
    return link
  }
  const call = agentClient()
  if (command === 'mcp') {
    const tool = required(values.tool, '--tool')
    let payload: unknown
    try { payload = JSON.parse(values.arguments ?? '{}') } catch { throw input('Use a JSON object for --arguments.') }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw input('Use a JSON object for --arguments.')
    return await call(tool, payload)
  }
  let link: ProjectLink | undefined
  try { link = await loadLink() } catch {
    if (!values.frame) throw input('The project link is unreadable or invalid.')
  }
  if (link && link.origin !== origin.origin) link = undefined
  const frame = frameId(required(values.frame ?? link?.frame, '--frame'))
  const file = values.file ?? (link?.frame === frame ? link?.file : undefined)
  const tracked = link?.file && file && link.frame === frame && resolve(link.file) === resolve(file) ? link : undefined
  async function track(revision: number) {
    if (!tracked) return {}
    try { return { linkUpdated: await recordLinkedRevision(tracked, revision) } } catch { return { linkUpdated: false } }
  }
  if (command === 'push') {
    const revision = baseRevision(values.revision ?? tracked?.revision)
    const source = await readLocal(required(file, '--file'))
    const { structuredContent: result } = await call<{ frame: string, revision: number }>('replace_frame_source', { frame, revision, source })
    return { ...result, ...await track(result.revision) }
  }
  if (command === 'inspect') return (await call('preview_frame', { frame })).structuredContent
  if (command === 'render' || command === 'export' && values.format !== 'source') {
    if (values.format && values.format !== 'png') throw input('Use --format png or export --format source.')
    const { structuredContent: preview, content } = await call<{ frame: Frame, imageStatus?: { code: string, message: string } }>(
      'preview_frame', { frame, includeImage: true })
    const image = content?.find(item => item.type === 'image' && item.mimeType === 'image/png')?.data
    if (!image) throw remote(preview.imageStatus?.code ?? 'RENDER_UNAVAILABLE', preview.imageStatus?.message ?? 'This instance did not return a PNG preview.')
    const png = Buffer.from(image, 'base64')
    if (!png.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) throw remote('INVALID_RESPONSE', 'The instance returned an invalid PNG.')
    await writeOutput(required(values.file, '--file'), png)
    return { frame, revision: preview.frame.revision, file: values.file, format: 'png' }
  }
  function summary(saved: Frame) {
    return { frame: saved.id, title: saved.title, revision: saved.revision, width: saved.width, height: saved.height }
  }
  if (command === 'wait') {
    const target = baseRevision(values.revision)
    const deadline = Date.now() + timeout
    while (Date.now() < deadline) {
      const { structuredContent: { frame: saved } } = await call<{ frame: Frame }>('read_frame', { frame }, Math.max(1, deadline - Date.now()))
      if (saved.revision >= target) return summary(saved)
      const remaining = deadline - Date.now()
      if (remaining > 0) await delay(Math.min(250, remaining))
    }
    throw new CliError(6, 'TIMEOUT', 'The frame did not reach the requested revision before the timeout.')
  }
  const { structuredContent: { frame: saved } } = await call<{ frame: Frame }>('read_frame', { frame })
  if (command === 'status') return summary(saved)
  const destination = required(command === 'export' ? values.file : file, '--file')
  if (command === 'diff') {
    const local = fingerprint(await readLocal(destination))
    const current = fingerprint(saved.source)
    return { ...summary(saved), changed: local !== current, local, remote: current }
  }
  await writeOutput(destination, saved.source)
  return { ...summary(saved), file: destination, ...(command === 'pull' ? await track(saved.revision) : {}) }
}

try {
  console.log(JSON.stringify(await run()))
} catch (error) {
  const failure = error instanceof CliError ? error : new CliError(8, 'CLI_FAILURE', 'The command failed unexpectedly.')
  console.error(JSON.stringify({ error: { code: failure.code, message: failure.message } }))
  process.exitCode = failure.exit
}
