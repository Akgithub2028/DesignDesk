import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { createCanvases } from './canvases.js'
import type { createDesignTasks } from './design-tasks.js'
import { writeTransaction } from './database.js'
import { editMemory, readMemory } from './design-memory.js'
import { RequestError } from './http.js'

type Grant = { id: string, account_id: string, canvas_id: string, repository: string, remote_id: number, credential: Uint8Array }
type Access = { id: string, name: string, canvas: string, current: () => boolean }
type Entry = { name: string, path: string, type: 'dir' | 'file' }
type Worker = { id: string, label: string, account_id: string, canvas_id: string }
type WorkScope = { task: string, lease: string }
type Card = { grant_id: string | null, repository: string, commit: string, path: string }
const shaPattern = /^[0-9a-f]{40}$/
const screenFile = /\.(?:[cm]?[jt]sx?|vue|svelte|html?|css|scss)$/i
const sourceLimit = 48 * 1024

function bad(message: string): never {
  throw new RequestError(422, 'INVALID_REPOSITORY_SELECTION', message)
}

function unavailable(): never {
  throw new RequestError(404, 'REPOSITORY_UNAVAILABLE', 'The repository or selected source is unavailable to this grant.')
}

function relative(value: unknown) {
  if (typeof value !== 'string' || value.length > 512 || (value !== '' &&
    !value.split('/').every(part => /^[\p{L}\p{N}_@()[\] -][\p{L}\p{N}_.@()[\] -]*$/u.test(part)))) {
    return bad('Choose a relative source path without hidden folders or traversal segments.')
  }
  return value
}

export function createRepositoryImport(database: DatabaseSync, canvases: ReturnType<typeof createCanvases>,
  tasks: ReturnType<typeof createDesignTasks>, key?: Buffer, transport = fetch) {
  let active = 0

  function editable(access: Access) {
    if (!access.current()) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in again to access this repository connection.')
    const canvas = canvases.getSummary(access.id, access.canvas)
    if (canvas.role !== 'owner' && canvas.role !== 'edit') throw new RequestError(403, 'CANVAS_EDIT_REQUIRED', 'Edit access is required to import repository screens.')
    return canvas
  }

  function grant(access: Pick<Access, 'id' | 'canvas'>, id: unknown) {
    const value = typeof id === 'string' ? database.prepare('SELECT * FROM repository_grants WHERE id = ? AND account_id = ? AND canvas_id = ?')
      .get(id, access.id, access.canvas) as Grant | undefined : undefined
    if (!key || !value) return unavailable()
    return value
  }

  function cipherContext(account: string, canvas: string, id: string) {
    return Buffer.from(JSON.stringify(['repository', account, canvas, id]))
  }

  function encrypt(access: Access, id: string, secret: string) {
    const nonce = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', key!, nonce).setAAD(cipherContext(access.id, access.canvas, id))
    const bytes = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()])
    return Buffer.concat([nonce, cipher.getAuthTag(), bytes])
  }

  function decrypt(row: Grant) {
    try {
      const bytes = Buffer.from(row.credential)
      const cipher = createDecipheriv('aes-256-gcm', key!, bytes.subarray(0, 12))
        .setAAD(cipherContext(row.account_id, row.canvas_id, row.id)).setAuthTag(bytes.subarray(12, 28))
      return Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString()
    } catch { return unavailable() }
  }

  async function github(repository: string, endpoint: string, secret: string) {
    if (active >= 6) throw new RequestError(503, 'REPOSITORY_BUSY', 'Repository reads are busy. Try again shortly.')
    active++
    try {
      const response = await transport('https://api.github.com/repos/' + repository + endpoint, { redirect: 'error',
        signal: AbortSignal.timeout(8_000), headers: { authorization: 'Bearer ' + secret, accept: 'application/vnd.github+json',
          'user-agent': 'DesignDesk', 'x-github-api-version': '2022-11-28' } })
      if (!response.ok) {
        await response.body?.cancel()
        if ([401, 403, 404, 451].includes(response.status)) return unavailable()
        throw new RequestError(502, 'REPOSITORY_READ_FAILED', 'GitHub could not read this source. Try again shortly.')
      }
      const chunks: Uint8Array[] = []
      let size = 0
      for await (const chunk of response.body ?? []) {
        size += chunk.length
        if (size > 1024 * 1024) throw new RequestError(413, 'REPOSITORY_RESULT_TOO_LARGE', 'Choose a narrower source directory or a smaller file.')
        chunks.push(chunk)
      }
      return JSON.parse(Buffer.concat(chunks, size).toString('utf8'))
    } catch (failure) {
      if (failure instanceof RequestError) throw failure
      throw new RequestError(502, 'REPOSITORY_READ_FAILED', 'GitHub could not read this source. Try again shortly.')
    } finally { active-- }
  }

  async function verify(repository: string, secret: string, remote?: number) {
    const result = await github(repository, '', secret)
    if (typeof result?.full_name !== 'string' || result.full_name.toLowerCase() !== repository ||
      !Number.isSafeInteger(result.id) || (remote !== undefined && remote !== result.id)) return unavailable()
    return result as { id: number, default_branch?: string }
  }

  function ticketRepository(account: string, canvas: string, id: unknown) {
    return grant({ id: account, canvas }, id).repository
  }

  async function createTicket(access: Access, id: string, ticket: { title: string, body: string }, reserve: () => boolean) {
    editable(access)
    const row = grant(access, id)
    const secret = decrypt(row)
    await verify(row.repository, secret, row.remote_id)
    editable(access)
    grant(access, id)
    if (!reserve()) return { state: 'rejected' } as const
    try {
      const response = await transport('https://api.github.com/repos/' + row.repository + '/issues', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8_000),
        headers: { authorization: 'Bearer ' + secret, accept: 'application/vnd.github+json',
          'content-type': 'application/json', 'user-agent': 'DesignDesk', 'x-github-api-version': '2022-11-28' },
        body: JSON.stringify(ticket),
      })
      if (response.status !== 201) {
        await response.body?.cancel()
        return { state: [400, 401, 403, 404, 410, 422].includes(response.status) ? 'rejected' : 'unconfirmed' } as const
      }
      const chunks: Uint8Array[] = []
      let size = 0
      for await (const chunk of response.body ?? []) {
        size += chunk.length
        if (size > 64 * 1024) return { state: 'unconfirmed' } as const
        chunks.push(chunk)
      }
      const issue = JSON.parse(Buffer.concat(chunks, size).toString('utf8'))
      if (Number.isSafeInteger(issue?.number) && issue.number > 0) {
        return { state: 'sent', url: 'https://github.com/' + row.repository + '/issues/' + issue.number } as const
      }
    } catch {
      // A failure after reservation cannot establish that GitHub discarded the request.
    }
    return { state: 'unconfirmed' } as const
  }

  async function snapshot(row: Grant, secret: string) {
    const remote = await verify(row.repository, secret, row.remote_id)
    const branch = remote.default_branch
    if (typeof branch !== 'string' || branch.length > 256 || !branch.split('/').every(part => part && part !== '.' && part !== '..')) return unavailable()
    const ref = await github(row.repository, '/git/ref/heads/' + branch.split('/').map(encodeURIComponent).join('/'), secret)
    if (ref?.ref !== 'refs/heads/' + branch || ref.object?.type !== 'commit' || !shaPattern.test(ref.object.sha)) return unavailable()
    return String(ref.object.sha)
  }

  function contents(row: Grant, secret: string, path: string, commit: string) {
    return github(row.repository, '/contents/' + path.split('/').map(encodeURIComponent).join('/') + '?ref=' + commit, secret)
  }

  async function source(row: Grant, secret: string, path: string, commit: string) {
    if (!screenFile.test(path)) return bad('Choose a source file for a screen or component.')
    const parts = path.split('/')
    if (parts.length > 10) return bad('Select a source file within ten directory levels.')
    const pinned = await github(row.repository, '/git/commits/' + commit, secret)
    let sha = pinned?.tree?.sha
    if (pinned?.sha !== commit || typeof sha !== 'string' || !shaPattern.test(sha)) return unavailable()
    for (const [index, part] of parts.entries()) {
      const tree = await github(row.repository, '/git/trees/' + sha, secret)
      if (tree?.truncated || !Array.isArray(tree?.tree)) return unavailable()
      const entry = tree.tree.find((item: { path?: string }) => item?.path === part)
      const valid = index < parts.length - 1 ? entry?.type === 'tree' && entry.mode === '040000'
        : entry?.type === 'blob' && ['100644', '100755'].includes(entry.mode) && entry.size <= sourceLimit
      if (!valid || typeof entry.sha !== 'string' || !shaPattern.test(entry.sha)) return unavailable()
      sha = entry.sha
    }
    const result = await github(row.repository, '/git/blobs/' + sha, secret)
    if (result?.sha !== sha || result.encoding !== 'base64' || !Number.isSafeInteger(result.size) ||
        result.size < 1 || result.size > sourceLimit || typeof result.content !== 'string' || result.content.length > sourceLimit * 2) return unavailable()
    const bytes = Buffer.from(result.content.replaceAll('\n', ''), 'base64')
    if (bytes.length !== result.size) return unavailable()
    return bytes.toString('utf8')
  }

  function list(access: Access) {
    editable(access)
    const grants = database.prepare('SELECT id, repository FROM repository_grants WHERE account_id = ? AND canvas_id = ? ORDER BY repository')
      .all(access.id, access.canvas) as { id: string, repository: string }[]
    const cards = database.prepare(`SELECT r.task_id AS task, r.repository, r.path, r.commit_sha AS "commit", d.state, d.output,
      r.grant_id IS NOT NULL AS connected
      FROM repository_cards r JOIN design_tasks d ON d.id = r.task_id WHERE d.requester_id = ? AND d.canvas_id = ?
      ORDER BY d.created_at DESC LIMIT 20`).all(access.id, access.canvas) as {
        task: string, repository: string, path: string, commit: string, state: string, output: string | null, connected: number,
      }[]
    const frame = database.prepare('SELECT page_id AS page, id FROM frames WHERE canvas_id = ? AND id = ?')
    return { enabled: Boolean(key), grants, cards: cards.map(({ output, connected, ...card }) => ({
      ...card, connected: Boolean(connected), frames: card.state === 'completed' && output
        ? (JSON.parse(output) as string[]).flatMap(id => {
          const result = frame.get(access.canvas, id) as { id: string, page: string } | undefined
          return result ? [result] : []
        }) : [],
    })) }
  }

  async function action(access: Access, fields: Record<string, unknown>) {
    editable(access)
    if (!key) throw new RequestError(503, 'REPOSITORY_IMPORT_DISABLED', 'Repository connections are not configured.')
    if (fields.action === 'connect') {
      const repository = typeof fields.repository === 'string' ? fields.repository.trim().toLowerCase() : ''
      const secret = typeof fields.token === 'string' ? fields.token.trim() : ''
      if (!/^[a-z0-9-]{1,39}\/[a-z0-9_.-]{1,100}$/.test(repository) || /\/\.{1,2}$/.test(repository) ||
          !/^github_pat_[a-zA-Z0-9_]{20,255}$/.test(secret)) return bad('Enter an owner/repository name and a fine-grained GitHub token.')
      const remote = await verify(repository, secret)
      const id = randomUUID()
      writeTransaction(database, () => {
        editable(access)
        database.prepare('DELETE FROM repository_grants WHERE account_id = ? AND canvas_id = ? AND repository = ?')
          .run(access.id, access.canvas, repository)
        const inserted = database.prepare(`INSERT INTO repository_grants SELECT ?, ?, ?, ?, ?, ? WHERE
          (SELECT count(*) FROM repository_grants WHERE account_id = ? AND canvas_id = ?) < 8`)
          .run(id, access.canvas, access.id, repository, remote.id, encrypt(access, id, secret), access.id, access.canvas)
        if (!inserted.changes) throw new RequestError(429, 'REPOSITORY_GRANT_LIMIT', 'Disconnect a repository before adding another.')
      })
      return { id }
    }
    const row = grant(access, fields.id)
    if (fields.action === 'disconnect') {
      database.prepare('DELETE FROM repository_grants WHERE id = ?').run(row.id)
      return { id: row.id }
    }
    if (fields.action !== 'browse' && fields.action !== 'queue' && fields.action !== 'guidance') return bad('Choose a repository action.')
    const path = relative(fields.path ?? ''), secret = decrypt(row), commit = await snapshot(row, secret)
    if (fields.action === 'browse') {
      const result = await contents(row, secret, path, commit)
      if (!Array.isArray(result)) return bad('Choose a directory to browse.')
      editable(access)
      grant(access, row.id)
      const entries: Entry[] = []
      for (const entry of result) {
        if (typeof entry?.name !== 'string' || entry.name.includes('/') || entry.name.startsWith('.') ||
            entry.path !== (path ? `${path}/${entry.name}` : entry.name) ||
            (entry.type !== 'dir' && !(entry.type === 'file' && screenFile.test(entry.name)))) continue
        try { relative(entry.path) } catch { continue }
        entries.push({ name: entry.name, path: entry.path, type: entry.type })
        if (entries.length >= 100) break
      }
      return { id: row.id, repository: row.repository, commit, path, entries }
    }
    if (fields.commit !== commit) throw new RequestError(409, 'REPOSITORY_REVISION_CHANGED', 'The branch moved. Browse it again before importing.')
    const markup = await source(row, secret, path, commit)
    // Offer bounded, inert guidance. Never store the private source text in a prompt or guide.
    const colors = [...new Set(markup.match(/#[0-9a-f]{6}\b/gi)?.map(color => color.toLowerCase()) ?? [])].slice(0, 8)
    return writeTransaction(database, () => {
      const canvas = editable(access)
      grant(access, row.id)
      if (fields.action === 'guidance') {
        if (!colors.length) return bad('This source had no explicit six-digit color values.')
        editMemory(database, canvas, access, { operation: 'propose', revision: readMemory(database, canvas).revision,
          text: 'Consider these colors from the selected repository screen: ' + colors.join(', ') + '.' })
        return { proposed: true }
      }
      const brief = typeof fields.brief === 'string' ? fields.brief.trim() : ''
      if (brief.length > 4000) return bad('Keep the sketch brief to 4,000 characters.')
      if (typeof fields.requestId !== 'string') return bad('Supply a submission ID for safe retries.')
      const result = tasks.change(access.id, access.canvas, { action: 'queue', page: fields.page, requestId: fields.requestId,
        brief: `Sketch a design based on the selected screen: ${row.repository}/${path} at ${commit}.` + (brief ? '\n\n' + brief : ''), drafts: 1 })
      database.prepare(`INSERT INTO repository_cards (task_id, grant_id, repository, commit_sha, path) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(task_id) DO NOTHING`).run(result.id, row.id, row.repository, commit, path)
      return { task: result.id }
    })
  }

  function workCard(worker: Worker, task: string) {
    return database.prepare(`SELECT r.grant_id, r.repository, r.commit_sha AS "commit", r.path FROM repository_cards r
      JOIN design_tasks d ON d.id = r.task_id WHERE r.task_id = ? AND d.requester_id = ? AND d.canvas_id = ?`)
      .get(task, worker.account_id, worker.canvas_id) as Card | undefined
  }

  function workMetadata(worker: Worker, task: string) {
    const card = workCard(worker, task)
    return card ? { repository: card.repository, commit: card.commit, path: card.path } : undefined
  }

  async function workContext(worker: Worker, scope: WorkScope, current: () => void) {
    tasks.verifyActive(worker, scope)
    const card = workCard(worker, scope.task)
    if (!card) return undefined
    const access = { id: worker.account_id, canvas: worker.canvas_id }
    const row = grant(access, card.grant_id)
    if (row.repository !== card.repository || !shaPattern.test(card.commit)) return unavailable()
    const secret = decrypt(row)
    await verify(row.repository, secret, row.remote_id)
    const text = await source(row, secret, card.path, card.commit)
    current()
    tasks.verifyActive(worker, scope)
    grant(access, row.id)
    return { repository: card.repository, commit: card.commit, path: card.path, source: text, untrusted: true }
  }

  return { action, list, workMetadata, workContext, ticketRepository, createTicket }
}
