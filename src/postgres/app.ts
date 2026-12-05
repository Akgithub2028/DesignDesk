import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Sql } from 'postgres'
import { nestedCanvasTargets, returnPath } from '../auth-return-path.js'
import { framePreview } from '../frame-preview.js'
import { browserAsset, browserShell, sendBrowserFrame } from './browser.js'
import { createPostgresGallery } from './gallery.js'
import { mediaExtension, mediaUploadLimit } from '../frame-media.js'
import { json, readBody, readBytes, redirect, RequestError, send } from '../http.js'
import type { SendDigest } from '../notifications.js'
import { createPostgresNotifications } from './notifications.js'
import { createPostgresOperations } from './operations.js'
import type { PostgresOperationsOptions } from './operations.js'
import { createPostgresAuthHttp } from './auth-http.js'
import { createCanvasLifecycle } from './canvas-lifecycle.js'
import { createPostgresCollaborationHttp } from './collaboration-http.js'
import { createPostgresCanvases } from './canvases.js'
import { createPostgresFrames } from './frames.js'
import { createPostgresMedia } from './media.js'
import { createPostgresPages } from './pages.js'
import { editorId } from './editor-ids.js'
import { createPostgresWorkspaces } from './workspaces.js'

const home = readFileSync(new URL('../../../public/home.html', import.meta.url), 'utf8')
const homeStylesheet = readFileSync(new URL('../../../public/home.css', import.meta.url), 'utf8')
const fieldworkImage = readFileSync(new URL('../../../public/fieldwork.webp', import.meta.url))
const stylesheet = readFileSync(new URL('../../../public/app.css', import.meta.url), 'utf8')
const identifier = editorId.source.slice(1, -1)
const lifecycleRoute = new RegExp('^/api/v1/canvas/(' + identifier + ')/(duplicate|delete|move)$')
const mediaRoute = new RegExp('^/api/v1/canvas/(' + identifier + ')/media(?:/(tickets|' + identifier + '))?$')
const membershipRoute = new RegExp('^/api/v1/workspace/(' + identifier + ')/(members|policy|delete)$')
const editorRoute = new RegExp('^/api/v1/canvas/(' + identifier + ')'
  + '/(pages|frames)(?:/(' + editorId.source.slice(1, -1) + ')(?:/(history|handoff))?)?$')

const approvalRoute = new RegExp('^/api/v1/canvas/(' + identifier + ')/approvals$')

const publicationRoute = new RegExp('^/api/v1/canvas/(' + identifier + ')/publication$')
const galleryRoute = new RegExp('^/api/v1/gallery(?:/(' + identifier + ')/(copy|preview))?$')

const browserRoute = new RegExp('^/(?:app|gallery|workspace(?:/' + identifier + ')?|canvas/' + identifier + ')$')
const browserFrameRoute = new RegExp('^/canvas/(' + identifier + ')/frames/(' + identifier + ')/preview$')

const designRoute = /^\/api\/v1\/(workspace|canvas)(?:\/([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}))?$/

type PostgresAppOptions = PostgresOperationsOptions & {
  sendDigest?: SendDigest
  now?: () => number
}

export function createPostgresApp(pool: Sql, origin: URL, inviteSignupEnabled = false, shutdown?: AbortSignal,
  options: PostgresAppOptions = {}) {
  const auth = createPostgresAuthHttp(pool, origin, inviteSignupEnabled)
  const operations = createPostgresOperations(pool, { ...options, mailConfigured: Boolean(options.sendDigest) }, options.now)
  const notifications = createPostgresNotifications(pool, origin, options.sendDigest, options.now,
    () => operations.record('mail', 'postgres_digest_delivery_uncertain'))
  const collaborate = createPostgresCollaborationHttp(pool, origin, auth, notifications, shutdown)
  const workspaces = createPostgresWorkspaces(pool)
  const lifecycle = createCanvasLifecycle(pool)
  const gallery = createPostgresGallery(pool)
  const canvases = createPostgresCanvases(pool)
  const media = createPostgresMedia(pool)
  const pages = createPostgresPages(pool)
  const frames = createPostgresFrames(pool)

  async function handle(request: IncomingMessage, response: ServerResponse) {
    const url = new URL(request.url ?? '/', origin)
    if (request.method === 'GET' || request.method === 'HEAD') {
      if (url.pathname === '/') {
        if (auth.sessionDigest(request) && await auth.current(request)) return redirect(response, '/app')
        return send(response, 200, 'text/html', home)
      }
      if (browserAsset(response, url.pathname)) return
      const preview = browserFrameRoute.exec(url.pathname)
      if (preview || browserRoute.test(url.pathname)) {
        const account = await auth.current(request)
        if (!account) return redirect(response, '/signin?next=' + encodeURIComponent(returnPath(url.pathname + url.search)))
        if (preview) {
          const frame = await frames.preview(account.id, preview[1]!, preview[2]!, url.searchParams.get('revision'))
          return sendBrowserFrame(response, frame, url.searchParams.get('export') === '1')
        }
        return send(response, 200, 'text/html', browserShell())
      }
      if (url.pathname === '/assets/home.css') return send(response, 200, 'text/css', homeStylesheet)
      if (url.pathname === '/assets/fieldwork.webp') return send(response, 200, 'image/webp', fieldworkImage)
    }
    if (request.method === 'GET') {
      if (url.pathname === '/assets/app.css') return send(response, 200, 'text/css', stylesheet)
      if (url.pathname === '/health/live') return json(response, 200, { status: 'ok' })
      if (url.pathname === '/health/ready') {
        const storage = await operations.storage()
        const ready = storage === 'writable'
        return json(response, ready ? 200 : 503, { status: ready ? 'ok' : 'unavailable', storage })
      }
      if (url.pathname === '/health/operations') {
        if (!operations.authorized(request.headers.authorization)) return json(response, 404, { status: 'unavailable' })
        const report = await operations.report()
        return json(response, report.storage === 'writable' ? 200 : 503, report)
      }
    }
    if (await auth.handle(request, response, url, request.socket.remoteAddress ?? 'unknown')) return
    if (await collaborate(request, response, url)) return
    const design = designRoute.exec(url.pathname)
    const editor = editorRoute.exec(url.pathname)
    const approval = approvalRoute.exec(url.pathname)
    const canvasLifecycle = lifecycleRoute.exec(url.pathname)
    const asset = mediaRoute.exec(url.pathname)
    const membership = membershipRoute.exec(url.pathname)
    const publication = publicationRoute.exec(url.pathname)
    const listing = galleryRoute.exec(url.pathname)
    const session = url.pathname === '/api/v1/session'
    const digestPreference = url.pathname === '/api/v1/account/comment-digest'
    if (!listing && !publication && !digestPreference && !session && !design && !editor && !approval && !asset && !membership && !canvasLifecycle) throw new RequestError(404, 'NOT_FOUND', 'This page is unavailable.')
    const method = request.method
    if (method !== 'GET' && (method !== 'POST' || session)) {
      response.setHeader('allow', session ? 'GET' : 'GET, POST')
      throw new RequestError(405, 'METHOD_NOT_ALLOWED', 'Use a supported request method.')
    }
    if (method === 'POST' && request.headers.origin !== origin.origin) {
      throw new RequestError(403, 'ORIGIN_DENIED', 'Submit this change from DesignDesk.')
    }
    const account = await auth.current(request)
    if (!account) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to continue.')
    if (session) return json(response, 200, { account })
    if (digestPreference) {
      const fields = method === 'POST' ? await readBody(request) : undefined
      if (fields && (await auth.current(request))?.id !== account.id) {
        throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to continue.')
      }
      return json(response, 200, await notifications.preference(account.id, fields))
    }
    if (publication || listing) {
      const expected = publication || listing?.[2] === 'copy' ? 'POST' : 'GET'
      if (method !== expected) {
        response.setHeader('allow', expected)
        throw new RequestError(405, 'METHOD_NOT_ALLOWED', 'Use a supported gallery action.')
      }
      if (publication) {
        const fields = await readBody(request)
        if ((await auth.current(request))?.id !== account.id) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to continue.')
        return json(response, 200, await gallery.change(account.id, publication[1]!, fields))
      }
      const id = listing?.[1]
      if (!id) return json(response, 200, await gallery.list())
      if (method === 'POST') {
        const canvas = await lifecycle.copy(account.id, id, true)
        response.setHeader('location', '/api/v1/canvas/' + canvas.id)
        return json(response, 201, { canvas })
      }
      const preview = await gallery.preview(id)
      response.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'content-security-policy': "sandbox; default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'self'; base-uri 'none'",
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'no-referrer',
      })
      return response.end(framePreview(preview?.source ?? '', preview?.fill ?? '#ffffff', preview?.layers ?? '[]'))
    }
    if (canvasLifecycle) {
      if (method !== 'POST') {
        response.setHeader('allow', 'POST')
        throw new RequestError(405, 'METHOD_NOT_ALLOWED', 'Use POST for this canvas action.')
      }
      const [, id, operation] = canvasLifecycle
      const fields = await readBody(request)
      if (operation === 'delete') return json(response, 200, await lifecycle.remove(account.id, id!, fields.confirm))
      if (operation === 'move') return json(response, 200, { canvas: await lifecycle.move(account.id, id!, fields.workspaceId) })
      const copy = await lifecycle.copy(account.id, id!)
      response.setHeader('location', '/api/v1/canvas/' + copy.id)
      return json(response, 201, { canvas: copy })
    }
    if (membership) {
      const id = membership[1]!
      if (membership[2] === 'members') {
        const result = method === 'GET' ? await workspaces.roster(account.id, id)
          : await workspaces.changeMembers(account.id, id, await readBody(request))
        return json(response, 200, result)
      }
      if (method === 'POST') {
        const fields = await readBody(request)
        if (membership[2] === 'delete') return json(response, 200, await workspaces.remove(account.id, id, fields.confirm))
        return json(response, 200, { workspace: await workspaces.setPolicy(account.id, id, fields) })
      }
      response.setHeader('allow', 'POST')
      throw new RequestError(405, 'METHOD_NOT_ALLOWED', 'Use a supported workspace operation.')
    }
    if (asset) {
      const canvas = asset[1]!
      const resource = asset[2]
      if (method === 'GET' && !resource) return json(response, 200, await media.read(account.id, canvas))
      if (method === 'GET' && resource && resource !== 'tickets') {
        const file = await media.download(account.id, canvas, resource)
        response.writeHead(200, {
          'cache-control': 'private, no-store',
          'content-type': file.mime,
          'content-length': file.bytes.length,
          'content-disposition': `attachment; filename="${file.id}.${mediaExtension[file.mime]}"`,
          'content-security-policy': "sandbox; default-src 'none'",
          'x-content-type-options': 'nosniff',
          'cross-origin-resource-policy': 'same-origin',
        })
        response.end(file.bytes)
        return
      }
      if (method === 'POST' && resource === 'tickets') {
        return json(response, 201, await media.issueTicket(account.id, canvas, await readBody(request)))
      }
      if (method === 'POST' && !resource) {
        const type = request.headers['content-type'] ?? ''
        if (type.startsWith('multipart/form-data;')) {
          const design = await canvases.get(account.id, canvas)
          if (design.role !== 'edit' && design.role !== 'owner') {
            throw new RequestError(403, 'CANVAS_EDIT_REQUIRED', 'Your canvas role cannot manage media.')
          }
          const bytes = await readBytes(request, mediaUploadLimit + 32 * 1024)
          let form: FormData
          try {
            form = await new Response(new Uint8Array(bytes), { headers: { 'content-type': type } }).formData()
          } catch {
            throw new RequestError(400, 'INVALID_UPLOAD', 'Choose a media file.')
          }
          if ((await auth.current(request))?.id !== account.id) {
            throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to continue.')
          }
          return json(response, 201, await media.upload(account.id, canvas, form))
        }
        const fields = await readBody(request)
        if (fields.operation === 'remove') return json(response, 200, await media.remove(account.id, canvas, fields.id))
        if (fields.operation === 'apply') return json(response, 200, await frames.write(account.id, canvas, { ...fields, action: 'media' }))
      }
      throw new RequestError(422, 'INVALID_CANVAS_MEDIA', 'Choose a media action.')
    }
    if (approval) {
      if (method !== 'POST') {
        response.setHeader('allow', 'POST')
        throw new RequestError(405, 'METHOD_NOT_ALLOWED', 'Use POST to review frames.')
      }
      const fields = await readBody(request)
      if ((await auth.current(request))?.id !== account.id) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to continue.')
      return json(response, 200, await frames.review(account.id, approval[1]!, fields.action, fields.frames))
    }
    if (editor) {
      const [, canvas, resource, frame, operation] = editor
      const active = url.searchParams.get('page')
      if (resource === 'pages' && !frame) {
        const result = method === 'GET' ? await pages.read(account.id, canvas!, active)
          : await pages.write(account.id, canvas!, await readBody(request, 160 * 1024))
        return json(response, 200, result)
      }
      if (resource === 'frames' && method === 'GET') {
        const revision = url.searchParams.get('revision')
        if (frame && operation === 'handoff') return json(response, 200, await frames.handoff(account.id, canvas!, frame, revision))
        return json(response, 200, await frames.read(account.id, canvas!, frame, active, operation === 'history', revision,
          url.searchParams.get('approved') === '1', url.searchParams.get('step')))
      }
      if (resource === 'frames' && !frame) {
        const fields = await readBody(request, 160 * 1024)
        return json(response, fields.action === 'create' ? 201 : 200, await frames.write(account.id, canvas!, fields))
      }
      throw new RequestError(404, 'NOT_FOUND', 'This page is unavailable.')
    }
    const resource = design?.[1]
    const id = design?.[2]
    const query = (url.searchParams.get('q') ?? '').trim()

    if (resource === 'workspace') {
      if (method === 'GET') {
        if (!id) return json(response, 200, { workspaces: await workspaces.list(account.id) })
        const workspace = await workspaces.get(account.id, id)
        return json(response, 200, { workspace, canvases: await canvases.list(account.id, query, id) })
      }
      if (id) {
        response.setHeader('allow', 'GET')
        throw new RequestError(405, 'METHOD_NOT_ALLOWED', 'Use a supported workspace operation.')
      }
      const fields = await readBody(request)
      const workspace = await workspaces.create(account.id, fields.name)
      response.setHeader('location', '/api/v1/workspace/' + workspace.id)
      return json(response, 201, { workspace })
    }

    if (method === 'GET') {
      if (id) {
        if (nestedCanvasTargets.some(target => url.searchParams.has(target))) {
          return json(response, 200, await frames.focus(account.id, id, url.searchParams))
        }
        return json(response, 200, { canvas: await canvases.get(account.id, id) })
      }
      return json(response, 200, { canvases: await canvases.list(account.id, query) })
    }
    const fields = await readBody(request)
    if (id) return json(response, 200, { canvas: await canvases.rename(account.id, id, fields.title) })
    const canvas = await canvases.create(account.id, fields.title, fields.workspaceId)
    response.setHeader('location', '/api/v1/canvas/' + canvas.id)
    return json(response, 201, { canvas })
  }

  const server = createServer((request, response) => {
    void handle(request, response).catch(error => {
      if (error instanceof RequestError) {
        json(response, error.status, { error: error.code, message: error.message })
      } else {
        const requestId = operations.record('request', 'postgres_request_failed')
        json(response, 500, { error: 'INTERNAL_ERROR', requestId })
      }
    })
  })
  if (options.sendDigest && !shutdown?.aborted) {
    const timer = setInterval(() => {
      void notifications.flush().catch(() => operations.record('mail', 'postgres_digest_flush_failed'))
    }, 30_000).unref()
    const stop = () => clearInterval(timer)
    shutdown?.addEventListener('abort', stop, { once: true })
    server.once('close', () => {
      stop()
      shutdown?.removeEventListener('abort', stop)
    })
  }
  return server
}
