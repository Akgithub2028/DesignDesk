import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { open, writeFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'

const sourceLimit = 24 * 1024

class CliError extends Error {
  constructor(public exit: number, public code: string, message: string) {
    super(message)
  }
}

function input(message: string) {
  return new CliError(2, 'INVALID_INPUT', message)
}

function remote(code: string, message: string) {
  const exits = new Map([
    ['AGENT_TOKEN_REQUIRED', 3], ['AGENT_EDIT_REQUIRED', 3], ['AGENT_TASK_ONLY', 3], ['ORIGIN_DENIED', 3],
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
  return async function call<T>(name: string, args: object) {
    const signal = AbortSignal.timeout(timeout)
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
      if (body?.jsonrpc !== '2.0' || body?.id !== 1 || !payload) throw remote('INVALID_RESPONSE', 'The instance returned an unexpected tool response.')
      return payload as T
    } catch (error) {
      if (error instanceof CliError) throw error
      if (signal.aborted) throw new CliError(6, 'TIMEOUT', 'The instance did not respond before the timeout.')
      throw new CliError(7, 'SERVICE_UNAVAILABLE', 'Could not reach the configured DesignDesk instance.')
    }
  }
}

async function run() {
  let args
  try {
    args = parseArgs({ args: process.argv.slice(2), allowPositionals: true, options: {
      frame: { type: 'string' }, file: { type: 'string' }, revision: { type: 'string' }, timeout: { type: 'string' },
    } })
  } catch {
    throw input('Expected status, pull, diff, or push with --frame and the required file or revision flags.')
  }
  const { positionals: [command], values } = args
  if (args.positionals.length !== 1 || !['status', 'pull', 'diff', 'push'].includes(command ?? '')) {
    throw input('Choose status, pull, diff, or push.')
  }
  const frame = required(values.frame, '--frame')
  if (!/^[a-f0-9-]{36}$/.test(frame)) throw input('Use the saved frame ID.')
  const timeout = values.timeout === undefined ? 10000 : Number(values.timeout)
  if (!Number.isSafeInteger(timeout) || timeout < 1 || timeout > 120000) throw input('Use a timeout from 1 to 120000 milliseconds.')
  const key = process.env.DESIGNDESK_AGENT_KEY
  if (!key || !/^dd_agent_[a-f0-9]{64}$/.test(key)) {
    throw new CliError(3, 'AGENT_AUTH_REQUIRED', 'Set DESIGNDESK_AGENT_KEY to an active agent key.')
  }
  const call = toolClient(canonicalOrigin(required(process.env.DESIGNDESK_URL, 'DESIGNDESK_URL')), key, timeout)
  if (command === 'push') {
    const revision = Number(required(values.revision, '--revision'))
    if (!Number.isSafeInteger(revision) || revision < 0 || !/^\d+$/.test(values.revision ?? '')) {
      throw input('Supply the base revision from the pull or status result.')
    }
    const source = await readLocal(required(values.file, '--file'))
    return await call<{ frame: string, revision: number }>('replace_frame_source', { frame, revision, source })
  }
  const { frame: saved } = await call<{ frame: Frame }>('read_frame', { frame })
  const summary = { frame: saved.id, title: saved.title, revision: saved.revision, width: saved.width, height: saved.height }
  if (command === 'status') return summary
  const file = required(values.file, '--file')
  if (command === 'diff') {
    const local = fingerprint(await readLocal(file))
    const remote = fingerprint(saved.source)
    return { ...summary, changed: local !== remote, local, remote }
  }
  try {
    await writeFile(file, saved.source, { flag: 'wx', mode: 0o600 })
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    throw input(code === 'EEXIST' ? 'The destination exists. Choose a new file to preserve your edits.' : 'Unable to write the destination file.')
  }
  return { ...summary, file }
}

try {
  console.log(JSON.stringify(await run()))
} catch (error) {
  const failure = error instanceof CliError ? error : new CliError(8, 'CLI_FAILURE', 'The command failed unexpectedly.')
  console.error(JSON.stringify({ error: { code: failure.code, message: failure.message } }))
  process.exitCode = failure.exit
}
