import type { DatabaseSync } from 'node:sqlite'
import { createAssetImporter, readAssetHosts } from './asset-import.js'
import type { DownloadAsset } from './asset-import.js'
import type { createCanvases } from './canvases.js'
import { writeTransaction } from './database.js'
import { placeImportedDesigns } from './file-import.js'
import { mediaUploadLimit } from './frame-media.js'
import { RequestError } from './http.js'
import type { createRenderer } from './renderer.js'

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/
const graphID = /^[1-9][0-9]{3,24}$/
const limit = 4
const retention = 30 * 86_400_000
const maxRunTime = 120_000
const formats = ['image/png', 'image/jpeg']

type MetaConfig = NonNullable<ReturnType<typeof readMetaConfig>>
type MetaRead = { account: string, canvas: string, current: () => boolean }
type Candidate = { id: string, name: string, title: string, body: string, cta: string, image: string }
type Result = { frames: ReturnType<typeof placeImportedDesigns>, skipped: number, seen: number }
type Receipt = { id: string, page_id: string, state: 'pending' | 'complete' | 'failed', summary: string | null, started_at: number, error: string | null }

export function readMetaConfig(values: NodeJS.ProcessEnv) {
  const token = values.META_READ_TOKEN?.trim(), account = values.META_AD_ACCOUNT_ID?.trim()?.replace(/^act_/, '')
  const version = values.META_GRAPH_VERSION?.trim(), canvas = values.META_DESIGNDESK_CANVAS_ID?.trim()
  const owner = values.META_DESIGNDESK_OWNER_ID?.trim()
  const hosts = readAssetHosts(values.META_MEDIA_HOSTS, 'META_MEDIA_HOSTS')
  if (![token, account, version, canvas, owner, hosts.size].some(Boolean)) return undefined
  if (!token || !/^[A-Za-z0-9_\-|]{20,2048}$/.test(token) || !account || !graphID.test(account) ||
      !version || !/^v[1-9][0-9]\.0$/.test(version) || !canvas || !uuid.test(canvas) ||
      !owner || !uuid.test(owner) || !hosts.size || hosts.size > 12) {
    throw new Error('Configure the read-only Meta token, API version, ad account, DesignDesk owner and canvas, and approved media hosts together.')
  }
  return { token, account, version, canvas, owner, hosts }
}

const unavailable = () => new RequestError(502, 'META_READ_UNAVAILABLE', 'Meta did not return the selected account’s creative list.')
const invalidMedia = () => new RequestError(422, 'META_MEDIA_UNAVAILABLE', 'This creative has no supported image.')
const denied = () => new RequestError(403, 'META_SCOPE_DENIED', 'The Meta connection is outside this owner or canvas scope.')
const object = (value: unknown) => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined

function clean(value: unknown, max: number) {
  return typeof value === 'string' ? Array.from(value.trim()).slice(0, max).join('') : ''
}

function fromAd(value: unknown, account: string): Candidate | undefined {
  const ad = object(value)
  if (String(ad?.account_id ?? '').replace(/^act_/, '') !== account) throw unavailable()
  const data = object(ad?.creative)
  if (!data || typeof data.id !== 'string' || !graphID.test(data.id)) return undefined
  const link = object(object(data.object_story_spec)?.link_data)
  const name = clean(data.name, 45) || 'Meta creative ' + data.id
  const cta = data.call_to_action_type ?? object(link?.call_to_action)?.type
  return { id: data.id, name, title: clean(data.title ?? link?.name, 100) || name, body: clean(data.body ?? link?.message, 500),
    cta: typeof cta === 'string' && /^[A-Z][A-Z_]{1,39}$/.test(cta) ? cta.replaceAll('_', ' ').toLowerCase() : '',
    image: clean(data.image_url ?? link?.picture, 2049) }
}

const htmlText = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

function editableSource(item: Candidate) {
  return '<main style="display:flex;align-items:flex-end;min-height:480px;color:#14212b"><article style="background:#ffffff;padding:18px;width:100%">' +
    '<h1 style="font-size:22px;margin:0">' + htmlText(item.title) + '</h1>' +
    (item.body ? '<p style="font-size:14px;margin:8px 0">' + htmlText(item.body) + '</p>' : '') +
    (item.cta ? '<span style="display:inline-block;padding:7px 12px;background:#205a79;color:#ffffff;text-transform:capitalize">' +
      htmlText(item.cta) + '</span>' : '') + '</article></main>'
}

function jpegSize(bytes: Buffer) {
  if (bytes.length < 8 || bytes.readUInt16BE(0) !== 0xffd8) throw invalidMedia()
  let offset = 2
  while (offset + 4 < bytes.length && bytes[offset] === 0xff) {
    const marker = bytes[offset + 1]!
    if (marker === 0xff) { offset++; continue }
    if (marker === 0xda || marker === 0xd9) break
    const length = bytes.readUInt16BE(offset + 2)
    if (length < 2 || offset + 2 + length > bytes.length) break
    if ([0xc0, 0xc1, 0xc2].includes(marker) && length >= 8) {
      const height = bytes.readUInt16BE(offset + 5), width = bytes.readUInt16BE(offset + 7)
      if (width >= 1 && height >= 1 && width <= 4096 && height <= 4096) return { width, height }
      break
    }
    offset += length + 2
  }
  throw invalidMedia()
}

export function createMetaCreatives(database: DatabaseSync, config: MetaConfig | undefined, canvases: ReturnType<typeof createCanvases>,
  renderer: Pick<ReturnType<typeof createRenderer>, 'enabled' | 'png'>, options: {
    fetchMeta?: typeof fetch, download?: DownloadAsset, proxy?: string, now?: () => number,
  } = {}) {
  const fetchMeta = options.fetchMeta ?? fetch
  const now = options.now ?? Date.now
  const importer = createAssetImporter(config?.hosts ?? new Set(), options.proxy, options.download, formats)
  const lookup = database.prepare('SELECT * FROM meta_imports WHERE canvas_id = ? AND id = ?')
  const findCreative = database.prepare('SELECT 1 FROM meta_creative_frames WHERE canvas_id = ? AND page_id = ? AND ad_account = ? AND id = ?')
  let busy = false
  const starting = new Set<string>()

  function authorize(access: MetaRead) {
    if (!config) throw new RequestError(503, 'META_DISABLED', 'Meta creative import is disabled.')
    if (access.account !== config.owner || access.canvas !== config.canvas || !access.current()) throw denied()
    const canvas = canvases.getSummary(access.account, access.canvas)
    if (canvas.role !== 'owner') throw denied()
    return { canvas, source: config }
  }

  function status(row: Receipt) {
    return { id: row.id, page: row.page_id, state: row.state, result: row.summary ? JSON.parse(row.summary) as Result : null, error: row.error }
  }

  function list(access: MetaRead) {
    const { canvas, source } = authorize(access)
    const imports = (database.prepare('SELECT * FROM meta_imports WHERE canvas_id = ? ORDER BY started_at DESC, rowid DESC LIMIT 20')
      .all(canvas.id) as Receipt[]).map(row => row.state === 'pending' && now() - row.started_at > maxRunTime
      ? { ...status(row), state: 'failed', error: 'The import was interrupted. Start another import to retry.' } : status(row))
    return { account: source.account, imports }
  }

  async function readAds(source: MetaConfig, signal: AbortSignal) {
    const url = new URL('/' + source.version + '/act_' + source.account + '/ads', 'https://graph.facebook.com')
    url.searchParams.set('fields', 'account_id,creative{id,name,title,body,image_url,call_to_action_type,object_story_spec}')
    url.searchParams.set('limit', String(limit))
    url.searchParams.set('filtering', JSON.stringify([{ field: 'ad.updated_time', operator: 'GREATER_THAN', value: Math.floor((now() - retention) / 1000) }]))
    try {
      const response = await fetchMeta(url, { redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
        headers: { authorization: 'Bearer ' + source.token, accept: 'application/json' } })
      if (!response.ok) {
        await response.body?.cancel()
        throw unavailable()
      }
      const parts: Buffer[] = []
      let length = 0
      for await (const part of response.body ?? []) {
        length += part.length
        if (length > 128 * 1024) throw unavailable()
        parts.push(Buffer.from(part))
      }
      const parsed = object(JSON.parse(Buffer.concat(parts).toString()))
      if (!Array.isArray(parsed?.data) || parsed.data.length > limit) throw unavailable()
      return parsed.data.map(ad => fromAd(ad, source.account))
    } catch {
      throw unavailable()
    }
  }

  async function prepareImage(item: Candidate, signal: AbortSignal) {
    const { bytes, type } = await importer.import(item.image)
    if (bytes.length > mediaUploadLimit) throw invalidMedia()
    if (type === 'image/png') return bytes
    if (type !== 'image/jpeg' || !renderer.enabled) throw invalidMedia()
    const { width, height } = jpegSize(bytes)
    const scale = Math.min(1, 1024 / Math.max(width, height))
    const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale))
    return renderer.png('<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; style-src \'unsafe-inline\'">' +
      '<body style="margin:0"><img width="' + w + '" height="' + h + '" src="data:image/jpeg;base64,' + bytes.toString('base64') + '"></body>', w, h, signal)
  }

  async function pull(access: MetaRead, page: unknown, id: unknown, signal: AbortSignal) {
    const { canvas, source } = authorize(access)
    if (typeof page !== 'string' || !uuid.test(page) || typeof id !== 'string' || !uuid.test(id) ||
        !canvases.get(access.account, access.canvas).pages.some(item => item.id === page)) {
      throw new RequestError(422, 'INVALID_META_IMPORT', 'Choose a current destination page and import UUID.')
    }
    const previous = lookup.get(canvas.id, id) as Receipt | undefined
    if (previous) {
      if (previous.page_id !== page) throw new RequestError(409, 'META_IMPORT_CONFLICT', 'This import UUID belongs to another page.')
      if (previous.state === 'pending' && now() - previous.started_at > maxRunTime) {
        return { ...status(previous), state: 'failed', error: 'The import was interrupted. Start another import to retry.' }
      }
      return status(previous)
    }
    if (busy) throw new RequestError(429, 'META_IMPORT_BUSY', 'Wait for the current creative import to finish.')
    busy = true
    try {
      database.prepare('DELETE FROM meta_imports WHERE started_at < ? OR (canvas_id = ? AND state = ? AND started_at <= ?)')
        .run(now() - retention, canvas.id, 'pending', now() - maxRunTime)
      database.prepare('INSERT INTO meta_imports (canvas_id, id, page_id, state, started_at) VALUES (?, ?, ?, ?, ?)')
        .run(canvas.id, id, page, 'pending', now())
      const ads = await readAds(source, signal)
      const candidates = new Map<string, { item: Candidate, bytes: Buffer }>()
      for (const item of ads) {
        if (signal.aborted || !access.current()) throw denied()
        if (!item?.image || candidates.has(item.id) || findCreative.get(canvas.id, page, source.account, item.id)) continue
        try {
          candidates.set(item.id, { item, bytes: await prepareImage(item, signal) })
        } catch (error) {
          if (!(error instanceof RequestError) || error.status !== 422) throw error
        }
      }
      const { canvas: latest } = authorize(access)
      if (signal.aborted) throw denied()
      const result = writeTransaction(database, () => {
        const frames: Result['frames'] = []
        for (const [creative, { item, bytes }] of candidates) {
          if (findCreative.get(canvas.id, page, source.account, creative)) continue
          const created = placeImportedDesigns(database, latest, page, access.account,
            [{ title: item.name, width: 360, height: 480, source: editableSource(item), image: bytes }], 'image/png')[0]!
          database.prepare('INSERT INTO meta_creative_frames VALUES (?, ?, ?, ?, ?)').run(canvas.id, page, source.account, creative, created.id)
          frames.push(created)
        }
        const summary = { frames, skipped: ads.length - frames.length, seen: ads.length }
        database.prepare("UPDATE meta_imports SET state = 'complete', summary = ? WHERE canvas_id = ? AND id = ?")
          .run(JSON.stringify(summary), canvas.id, id)
        return summary
      })
      return { id, page, state: 'complete', result, error: null }
    } catch (error) {
      const message = error instanceof RequestError ? error.message : 'The creative import failed. Try again.'
      database.prepare("UPDATE meta_imports SET state = 'failed', error = ? WHERE canvas_id = ? AND id = ? AND state = 'pending'")
        .run(message, canvas.id, id)
      throw error
    } finally {
      busy = false
    }
  }

  function step(access: MetaRead, page: string, run: string, signal: AbortSignal) {
    authorize(access)
    if (!canvases.get(access.account, access.canvas).pages.some(item => item.id === page)) {
      throw new RequestError(409, 'PAGE_UNAVAILABLE', 'The Meta destination page is no longer available.')
    }
    const row = lookup.get(access.canvas, run) as Receipt | undefined
    if (row) {
      if (row.state === 'complete') return { state: 'complete' as const, frames: status(row).result?.frames.map(item => item.id) ?? [] }
      if (row.state === 'failed' || now() - row.started_at > maxRunTime) {
        throw new RequestError(409, 'META_IMPORT_FAILED', row.error ?? 'The Meta import was interrupted.')
      }
      return { state: 'pending' as const }
    }
    if (!busy && !starting.has(run)) {
      starting.add(run)
      setImmediate(() => {
        void pull(access, page, run, signal).catch(error => {
          if (!(error instanceof RequestError)) console.error(JSON.stringify({ event: 'meta_automation_import_failed' }))
        }).finally(() => starting.delete(run))
      })
    }
    return { state: 'pending' as const }
  }

  return { available: (account: string, canvas: string) => config?.owner === account && config.canvas === canvas, list, pull, step }
}
