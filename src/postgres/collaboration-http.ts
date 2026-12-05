import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Sql } from 'postgres'
import { json, readBody, redirect, RequestError, send } from '../http.js'
import { createLiveCanvases } from '../live-canvas.js'
import { readCanvasActivity } from './activity.js'
import type { createPostgresNotifications } from './notifications.js'
import { sendBrowserFrame } from './browser.js'
import { readPostgresFrame } from './frames.js'
import { getCanvas } from './canvases.js'
import { createPostgresLive } from './live.js'
import { browserSharedCanvas } from '../ui.js'
import type { createPostgresAuthHttp } from './auth-http.js'
import { createPostgresComments } from './comments.js'
import { editorId } from './editor-ids.js'
import { createPostgresSharing, readSharedCanvas } from './sharing.js'

const directRoute = new RegExp('^/api/v1/canvas/(' + editorId.source.slice(1, -1) + ')/(access|share|comments|presence|events|state|activity)$')
const directEvents = new RegExp('^/canvas/(' + editorId.source.slice(1, -1) + ')/events$')
const sharedPreviewRoute = new RegExp('^/share/([a-f0-9]{64})/frames/(' + editorId.source.slice(1, -1) + ')/preview$')
const linkRoute = /^(\/api\/v1)?\/share\/([a-f0-9]{64})(?:\/(comments|events))?$/

export function createPostgresCollaborationHttp(pool: Sql, origin: URL, auth: ReturnType<typeof createPostgresAuthHttp>,
  notifications: ReturnType<typeof createPostgresNotifications>, shutdown?: AbortSignal) {
  const sharing = createPostgresSharing(pool)
  const comments = createPostgresComments(pool, notifications)
  const live = createPostgresLive(pool)
  const stream = createLiveCanvases(shutdown)

  return async (request: IncomingMessage, response: ServerResponse, url: URL) => {
    const preview = sharedPreviewRoute.exec(url.pathname)
    if (preview && (request.method === 'GET' || request.method === 'HEAD')) {
      const actor = await auth.current(request)
      const frame = await pool.begin('isolation level repeatable read read only', async sql => {
        const canvas = await readSharedCanvas(sql, preview[1]!, actor?.id)
        return readPostgresFrame(sql, canvas.id, preview[2]!, false)
      })
      sendBrowserFrame(response, frame, false)
      return true
    }
    const direct = directRoute.exec(url.pathname)
    const eventCanvas = directEvents.exec(url.pathname)?.[1] ?? (direct?.[2] === 'events' ? direct[1] : undefined)
    const shared = linkRoute.exec(url.pathname)
    const eventToken = shared?.[3] === 'events' ? shared[2] : undefined
    if (!direct && !shared && !eventCanvas) return false
    if (eventCanvas || eventToken) {
      if (request.method !== 'GET') {
        response.setHeader('allow', 'GET')
        throw new RequestError(405, 'METHOD_NOT_ALLOWED', 'Use GET to listen for updates.')
      }
      if (request.headers['sec-fetch-site'] === 'cross-site' ||
          (request.headers.origin && request.headers.origin !== origin.origin)) {
        throw new RequestError(403, 'ORIGIN_DENIED', 'Live canvases require the DesignDesk origin.')
      }
      const original = await auth.current(request)
      if (eventCanvas && !original) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to continue.')
      const first = eventToken ? await readSharedCanvas(pool, eventToken, original?.id)
        : await getCanvas(pool, original!.id, eventCanvas!)
      if (eventToken) response.setHeader('referrer-policy', 'no-referrer')
      stream(response, async () => {
        const actor = await auth.current(request)
        if (original && original.id !== actor?.id) return undefined
        try {
          if (eventToken) return await readSharedCanvas(pool, eventToken, actor?.id)
          if (actor) return await live.snapshot(actor.id, first.id, url.searchParams.get('page'))
        } catch (error) {
          if (!(error instanceof RequestError) || error.status !== 404) throw error
          if (eventToken && actor) {
            try {
              await getCanvas(pool, actor.id, first.id)
              return { location: '/canvas/' + first.id }
            } catch (fallback) {
              if (!(fallback instanceof RequestError) || fallback.status !== 404) throw fallback
            }
          }
        }
        return undefined
      })
      return true
    }
    const method = request.method
    if (method !== 'GET' && method !== 'POST') {
      response.setHeader('allow', 'GET, POST')
      throw new RequestError(405, 'METHOD_NOT_ALLOWED', 'Use a supported request method.')
    }
    if (method === 'POST' && request.headers.origin !== origin.origin) {
      throw new RequestError(403, 'ORIGIN_DENIED', 'Submit this change from DesignDesk.')
    }
    const session = await auth.current(request)
    if (!session && (!shared || method === 'POST' || shared[3])) {
      throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to continue.')
    }
    if ((direct?.[2] === 'state' || direct?.[2] === 'activity') && method !== 'GET') {
      response.setHeader('allow', 'GET')
      throw new RequestError(405, 'METHOD_NOT_ALLOWED', 'Use GET to read canvas state.')
    }
    if (direct?.[2] === 'presence' && method !== 'POST') {
      response.setHeader('allow', 'POST')
      throw new RequestError(405, 'METHOD_NOT_ALLOWED', 'Use POST to broadcast presence.')
    }
    const fields = method === 'POST' ? await readBody(request, direct?.[2] === 'presence' ? 2048 : 8192) : undefined
    if (fields && (await auth.current(request))?.id !== session?.id) {
      throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to continue.')
    }
    if (direct) {
      const [, id, operation] = direct
      if (operation === 'presence' && fields) {
        const credentials = auth.sessionDigest(request)
        if (!credentials) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to continue.')
        json(response, 200, await live.publish(session!, credentials, id!, fields))
      }
      else if (operation === 'state') json(response, 200, await live.snapshot(session!.id, id!, url.searchParams.get('page')))
      else if (operation === 'activity') json(response, 200, await readCanvasActivity(pool, session!.id, id!))
      else if (operation === 'access') json(response, 200, await sharing.access(session!.id, id!, fields))
      else if (operation === 'share') {
        const result = await sharing.link(session!.id, id!, fields)
        response.setHeader('referrer-policy', 'no-referrer')
        if ('token' in result && result.token) send(response, 201, 'application/json',
          JSON.stringify({ role: result.role, link: new URL('/share/' + result.token, origin) }), 'no-referrer')
        else json(response, 200, { role: result.role })
      } else {
        if (fields) json(response, 201, await comments.change(session!.id, { canvas: id! }, fields))
        else json(response, 200, { comments: await comments.list(session!.id, { canvas: id! }) })
      }
      return true
    }

    const [, api, secret, operation] = shared!
    const token = secret!
    const path = '/share/' + token
    response.setHeader('referrer-policy', 'no-referrer')
    if (operation === 'comments') {
      if (fields) {
        const thread = await comments.change(session!.id, { token }, fields)
        if (api) json(response, 201, thread)
        else redirect(response, path + '#thread-' + thread.root)
      } else if (api) json(response, 200, { comments: await comments.list(session!.id, { token }) })
      else redirect(response, path + '#comments')
      return true
    }
    const canvas = fields ? await sharing.rename(session!.id, token, fields.title) : await readSharedCanvas(pool, token, session?.id)
    if (api) send(response, 200, 'application/json',
      JSON.stringify({ canvas: { title: canvas.title, role: canvas.role, pages: canvas.pages } }), 'no-referrer')
    else if (fields) redirect(response, path)
    else {
      const page = canvas.pages.find(item => item.id === url.searchParams.get('page')) ?? canvas.pages[0]
      const frames = page ? await pool<{ id: string, title: string, width: number, height: number }[]>`
        SELECT id, title, width, height FROM designdesk.frames
        WHERE canvas_id = ${canvas.id} AND page_id = ${page.id} AND NOT archived AND NOT hidden
        ORDER BY created_order` : []
      send(response, 200, 'text/html', browserSharedCanvas(canvas, path, Boolean(session),
        page, frames, session ? await comments.list(session.id, { token }) : []), 'no-referrer')
    }
    return true
  }
}
