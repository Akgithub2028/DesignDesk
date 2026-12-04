import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { mkdir, open, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join } from 'node:path'

export type ProjectLink = { origin: string, canvas: string, frame?: string, file?: string, revision?: number }
type Session = { token: string, expiresAt: number }
const projectFile = '.designdesk.json'

function sessionPath(origin: URL) {
  const configured = process.env.XDG_CONFIG_HOME
  const base = configured && isAbsolute(configured) ? configured : join(homedir(), '.config')
  const name = createHash('sha256').update(origin.origin).digest('hex') + '.json'
  return join(base, 'designdesk', 'sessions', name)
}

async function readJson(path: string, privateFile = false) {
  let handle
  try {
    handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    const details = await handle.stat()
    if (!details.isFile() || details.size > 8192 ||
        (privateFile && process.platform !== 'win32' && (details.mode & 0o077) !== 0)) {
      throw new Error('Invalid local file')
    }
    const buffer = Buffer.alloc(8193)
    let offset = 0
    while (offset < buffer.length) {
      const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, null)
      if (!bytesRead) break
      offset += bytesRead
    }
    if (offset > 8192) throw new Error('Invalid local file')
    return JSON.parse(buffer.toString('utf8', 0, offset))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  } finally {
    await handle?.close()
  }
}

async function atomicJson(path: string, data: object) {
  const temporary = join(dirname(path), '.designdesk-' + randomUUID())
  try {
    await writeFile(temporary, JSON.stringify(data, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
    await rename(temporary, path)
  } finally {
    await rm(temporary, { force: true })
  }
}

export async function loadLink(): Promise<ProjectLink | undefined> {
  const data = await readJson(projectFile)
  if (data === undefined) return undefined
  if (!data || typeof data.origin !== 'string' || typeof data.canvas !== 'string' ||
      (data.frame !== undefined && typeof data.frame !== 'string') || (data.file !== undefined && typeof data.file !== 'string') ||
      (data.revision !== undefined && (!Number.isSafeInteger(data.revision) || data.revision < 0))) {
    throw new Error('Invalid project link')
  }
  const { origin, canvas, frame, file, revision } = data
  return { origin, canvas, frame, file, revision }
}

export async function createLink(data: ProjectLink) {
  await writeFile(projectFile, JSON.stringify(data, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
}

export async function recordLinkedRevision(link: ProjectLink, revision: number) {
  if (JSON.stringify(await loadLink()) !== JSON.stringify(link)) return false
  await atomicJson(projectFile, { ...link, revision })
  return true
}

export async function loadSession(origin: URL): Promise<Session | undefined> {
  const session = await readJson(sessionPath(origin), true)
  if (!session || !/^[a-f0-9]{64}$/.test(session.token) || typeof session.expiresAt !== 'number') return undefined
  return { token: session.token, expiresAt: session.expiresAt }
}

export async function saveSession(origin: URL, session: Session) {
  const path = sessionPath(origin)
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  await atomicJson(path, session)
}

export async function removeSession(origin: URL, token: string) {
  if ((await loadSession(origin))?.token === token) await rm(sessionPath(origin), { force: true })
}
