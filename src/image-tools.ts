import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { createCanvases } from './canvases.js'
import { writeTransaction } from './database.js'
import { getMedia, listMedia, saveMedia } from './frame-media.js'
import { RequestError } from './http.js'
import { modelProviders } from './model-accounts.js'
import type { createModelAccounts } from './model-accounts.js'
import type { createModelProvider } from './model-provider.js'

const icons = [
  { id: 'arrow', name: 'Right arrow', tags: 'navigation next continue', path: 'M4 11h12l-5-5 1.5-1.5L20 12l-7.5 7.5L11 18l5-5H4z' },
  { id: 'check', name: 'Check mark', tags: 'confirm success complete', path: 'M4 12l1.5-1.5 4 4L18.5 5 20 6.5l-10.5 11z' },
  { id: 'menu', name: 'Menu', tags: 'navigation hamburger list', path: 'M4 5h16v2H4z M4 11h16v2H4z M4 17h16v2H4z' },
  { id: 'plus', name: 'Plus', tags: 'create add new', path: 'M11 4h2v7h7v2h-7v7h-2v-7H4v-2h7z' },
  { id: 'close', name: 'Close', tags: 'cancel dismiss remove', path: 'M5 6.5 6.5 5l5.5 5.5L17.5 5 19 6.5 13.5 12l5.5 5.5-1.5 1.5-5.5-5.5L6.5 19 5 17.5l5.5-5.5z' },
  { id: 'play', name: 'Play', tags: 'video media start', path: 'M7 4l13 8-13 8z' },
  { id: 'grid', name: 'Grid', tags: 'tiles layout dashboard', path: 'M4 4h7v7H4z M13 4h7v7h-7z M4 13h7v7H4z M13 13h7v7h-7z' },
  { id: 'image', name: 'Image', tags: 'photo media landscape', path: 'M3 3h18v18H3z M5 5v12l5-5 2 2 4-5 3 5V5z' },
]
const day = 86_400_000
const staleAfter = 90_000
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/
const dailyLimit = 8
const imageSizes = ['1024x1024', '1024x1536', '1536x1024']
type Access = { account: string, canvas: string, current: () => boolean }
type Receipt = { signature: string, state: 'pending' | 'available' | 'retryable', output: string | null }
const invalid = (message: string) => new RequestError(422, 'INVALID_IMAGE_TOOL', message)

export function createImageTools(database: DatabaseSync, canvases: ReturnType<typeof createCanvases>,
  models: ReturnType<typeof createModelAccounts>, provider: ReturnType<typeof createModelProvider>, enabled: boolean, now = Date.now) {
  let active = 0
  function editor(access: Access) {
    if (!access.current()) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to manage canvas images.')
    const canvas = canvases.getSummary(access.account, access.canvas)
    if (canvas.role !== 'owner' && canvas.role !== 'edit') throw new RequestError(403, 'CANVAS_EDIT_REQUIRED', 'Your role cannot manage canvas images.')
    return canvas
  }
  const read = database.prepare('SELECT signature, state, output FROM canvas_image_requests WHERE canvas_id = ? AND requester_id = ? AND id = ?')
  const spent = database.prepare('SELECT count(*) AS count FROM canvas_image_requests WHERE canvas_id = ? AND created_at > ?')

  function describe(canvas: string) {
    const items = database.prepare(`SELECT d.asset_id AS asset, d.description FROM canvas_image_descriptions d
      JOIN canvas_media m ON m.id = d.asset_id WHERE m.canvas_id = ?`).all(canvas) as { asset: string, description: string }[]
    return Object.fromEntries(items.map(item => [item.asset, item.description]))
  }

  function settings(access: Access) {
    const accounts = enabled ? models.list(access.account).accounts.filter(account => account.revoked_at === null) : []
    const remaining = dailyLimit - Number(spent.get(access.canvas, now() - day)?.count)
    return { enabled, accounts, descriptions: describe(access.canvas), remaining: Math.max(remaining, 0) }
  }

  function result(receipt: Receipt) {
    return { state: receipt.state, result: receipt.output ? JSON.parse(receipt.output) as { id: string, description?: string } : null }
  }

  async function action(access: Access, input: Record<string, unknown>, signal: AbortSignal) {
    const canvas = editor(access)
    if (!enabled) throw new RequestError(503, 'IMAGE_TOOLS_DISABLED', 'Image tools are disabled on this instance.')
    const operation = input.action
    if (operation === 'search') {
      if (typeof input.query !== 'string' || input.query.length > 100) throw invalid('Enter an icon search of up to 100 characters.')
      const words = input.query.toLowerCase().trim().split(/\s+/)
      return { icons: icons.filter(icon => words.every(word => (icon.name + ' ' + icon.tags).toLowerCase().includes(word)))
        .map(({ id, name, tags }) => ({ id, name, tags })) }
    }
    if (operation === 'import') {
      const icon = icons.find(item => item.id === input.icon)
      if (!icon) throw invalid('Choose a catalog icon.')
      const bytes = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="#151824" d="' + icon.path + '"/></svg>')
      return { id: saveMedia(database, canvas, { kind: 'image', name: icon.name, type: 'image/svg+xml', bytes }) }
    }
    const id = input.requestId
    if (typeof id !== 'string' || !uuid.test(id)) throw invalid('Provide a request UUID.')
    const receipt = read.get(access.canvas, access.account, id) as Receipt | undefined
    if (operation === 'status') {
      if (!receipt) throw new RequestError(404, 'IMAGE_REQUEST_UNAVAILABLE', 'This image request is unavailable.')
      if (receipt.state === 'pending') {
        const row = database.prepare(`UPDATE canvas_image_requests SET state = 'retryable' WHERE canvas_id = ? AND requester_id = ? AND id = ?
          AND state = 'pending' AND created_at <= ?`).run(access.canvas, access.account, id, now() - staleAfter)
        if (row.changes) return { state: 'retryable', result: null }
      }
      return result(receipt)
    }
    if (operation !== 'describe' && operation !== 'generate') throw invalid('Choose an image action.')
    if ((input.consent !== true && input.consent !== 'on') || typeof input.connection !== 'string' || typeof input.model !== 'string') {
      throw invalid('Choose a model account and approve sending this image or prompt to the provider.')
    }
    const name = typeof input.name === 'string' ? input.name.trim() : ''
    const prompt = typeof input.prompt === 'string' ? input.prompt.trim() : ''
    const size = typeof input.size === 'string' ? input.size : ''
    const asset = typeof input.asset === 'string' ? input.asset : ''
    const signature = createHash('sha256').update(JSON.stringify([operation, input.connection, input.model, name, prompt, size, asset])).digest('hex')
    if (receipt) {
      if (receipt.signature !== signature) throw new RequestError(409, 'IMAGE_REQUEST_CONFLICT', 'This request ID was used for another image action.')
      return result(receipt)
    }
    const choice = { connection: input.connection, model: input.model }
    const credential = models.credential(access.account, choice)
    const capabilities = modelProviders[credential.provider]
    const available = (operation === 'describe' ? capabilities.models : capabilities.imageModels) as readonly string[]
    if (!available.includes(choice.model)) throw invalid('Choose a model that supports this image action.')
    const source = operation === 'describe' ? getMedia(database, canvas.id, asset) : undefined
    if (source && (source.mime !== 'image/png' || source.bytes.byteLength > 3 * 1024 * 1024)) throw invalid('Choose a PNG under 3 MiB for description.')
    if (operation === 'generate') {
      if (!name || name.length > 80 || !prompt || prompt.length > 2000 || !imageSizes.includes(size)) {
        throw invalid('Choose an image size, an asset name up to 80 characters and a prompt up to 2,000 characters.')
      }
      const entries = listMedia(database, canvas.id)
      if (entries.length >= 24 || entries.some(item => item.kind === 'image' && item.name.toLowerCase() === name.toLowerCase()) ||
          entries.reduce((sum, item) => sum + item.size, 0) >= 16 * 1024 * 1024) {
        throw invalid('Choose an unused image name and free canvas media space before generating.')
      }
    }
    if (active >= 3) throw new RequestError(429, 'IMAGE_TOOLS_BUSY', 'Image tools are busy. Try again shortly.')
    const time = now()
    writeTransaction(database, () => {
      database.prepare('DELETE FROM canvas_image_requests WHERE created_at <= ?').run(time - day)
      const reserved = database.prepare(`INSERT INTO canvas_image_requests VALUES (?, ?, ?, ?, ?, 'pending', NULL)
        ON CONFLICT(canvas_id, requester_id, id) DO NOTHING`)
      const pending = database.prepare(`SELECT count(*) AS count FROM canvas_image_requests WHERE canvas_id = ?
        AND state = 'pending' AND created_at > ?`).get(canvas.id, time - staleAfter)
      if (Number(pending?.count)) throw new RequestError(429, 'IMAGE_TOOLS_BUSY', 'Wait for the active canvas image request.')
      if (Number(spent.get(canvas.id, time - day)?.count) >= dailyLimit) {
        throw new RequestError(429, 'IMAGE_TOOLS_LIMIT', 'This canvas has used its image requests for the last 24 hours.')
      }
      if (!reserved.run(canvas.id, access.account, id, signature, time).changes) throw new RequestError(409, 'IMAGE_REQUEST_CONFLICT', 'This image request already exists.')
    })
    active++
    const record = (state: Receipt['state'], output: string | null) => database.prepare(`UPDATE canvas_image_requests SET state = ?, output = ?
      WHERE canvas_id = ? AND requester_id = ? AND id = ? AND state = 'pending'`).run(state, output, canvas.id, access.account, id)
    const revoked = new AbortController()
    const requestSignal = AbortSignal.any([signal, revoked.signal])
    const currentGrant = () => {
      const current = editor(access)
      if (models.credential(access.account, choice).revision !== credential.revision || requestSignal.aborted) {
        throw new RequestError(409, 'IMAGE_REQUEST_STALE', 'The provider connection or request changed. Start a new request.')
      }
      return current
    }
    const monitor = setInterval(() => {
      if (requestSignal.aborted) return
      try {
        currentGrant()
      } catch (error) {
        revoked.abort(error)
      }
    }, 300)
    monitor.unref()
    try {
      const description = source ? await provider.describeImage(credential, Buffer.from(source.bytes), requestSignal) : undefined
      const bytes = source ? undefined : await provider.generateImage(credential, prompt, size, requestSignal)
      const current = currentGrant()
      return writeTransaction(database, () => {
        const saved = bytes ? saveMedia(database, current, { kind: 'image', name, type: 'image/png', bytes }) : getMedia(database, canvas.id, asset).id
        if (description) database.prepare(`INSERT INTO canvas_image_descriptions VALUES (?, ?)
          ON CONFLICT(asset_id) DO UPDATE SET description = excluded.description`).run(saved, description)
        const output = { id: saved, ...(description ? { description } : {}) }
        if (!record('available', JSON.stringify(output)).changes) throw new RequestError(409, 'IMAGE_REQUEST_STALE', 'This image request expired. Start a new request.')
        return { state: 'available', result: output }
      })
    } catch (error) {
      record('retryable', null)
      if (revoked.signal.reason instanceof RequestError) throw revoked.signal.reason
      throw error
    } finally {
      clearInterval(monitor)
      active--
    }
  }

  return { settings, action }
}
