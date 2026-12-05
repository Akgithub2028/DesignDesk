import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Sql } from 'postgres'
import { json, readBody, redirect, RequestError, send } from '../http.js'
import { sharedCanvasPage } from '../ui.js'
import type { createPostgresAuthHttp } from './auth-http.js'
import { createPostgresComments } from './comments.js'
import { editorId } from './editor-ids.js'
import { createPostgresSharing, readSharedCanvas } from './sharing.js'

const directRoute = new RegExp('^/api/v1/canvas/(' + editorId.source.slice(1, -1) + ')/(access|share|comments)$')
const linkRoute = /^(\/api\/v1)?\/share\/([a-f0-9]{64})(?:\/(comments))?$/

export function createPostgresCollaborationHttp(pool: Sql, origin: URL, auth: ReturnType<typeof createPostgresAuthHttp>) {
  const sharing = createPostgresSharing(pool)
  const comments = createPostgresComments(pool)

  return async (request: IncomingMessage, response: ServerResponse, url: URL) => {
    const direct = directRoute.exec(url.pathname)
    const shared = linkRoute.exec(url.pathname)
    if (!direct && !shared) return false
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
    const fields = method === 'POST' ? await readBody(request) : undefined
    if (fields && (await auth.current(request))?.id !== session?.id) {
      throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to continue.')
    }
    if (direct) {
      const [, id, operation] = direct
      if (operation === 'access') json(response, 200, await sharing.access(session!.id, id!, fields))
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
    else send(response, 200, 'text/html', sharedCanvasPage(canvas, path, Boolean(session), undefined,
      session ? await comments.list(session.id, { token }) : []), 'no-referrer')
    return true
  }
}
