import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Sql } from 'postgres'
import { json, readBody, RequestError } from '../http.js'
import { createPostgresAuthHttp } from './auth-http.js'
import { createPostgresCanvases } from './canvases.js'
import { createPostgresFrames } from './frames.js'
import { createPostgresPages } from './pages.js'
import { editorId } from './editor-ids.js'
import { createPostgresWorkspaces } from './workspaces.js'

const editorRoute = new RegExp('^/api/v1/canvas/(' + editorId.source.slice(1, -1) + ')'
  + '/(pages|frames)(?:/(' + editorId.source.slice(1, -1) + ')(/history)?)?$')

const designRoute = /^\/api\/v1\/(workspace|canvas)(?:\/([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}))?$/

export function createPostgresApp(pool: Sql, origin: URL, inviteSignupEnabled = false) {
  const auth = createPostgresAuthHttp(pool, origin, inviteSignupEnabled)
  const workspaces = createPostgresWorkspaces(pool)
  const canvases = createPostgresCanvases(pool)
  const pages = createPostgresPages(pool)
  const frames = createPostgresFrames(pool)

  async function handle(request: IncomingMessage, response: ServerResponse) {
    const url = new URL(request.url ?? '/', origin)
    if (await auth.handle(request, response, url, request.socket.remoteAddress ?? 'unknown')) return
    const design = designRoute.exec(url.pathname)
    const editor = editorRoute.exec(url.pathname)
    const session = url.pathname === '/api/v1/session'
    if (!session && !design && !editor) throw new RequestError(404, 'NOT_FOUND', 'This page is unavailable.')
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
    if (editor) {
      const [, canvas, resource, frame, history] = editor
      const active = url.searchParams.get('page')
      if (resource === 'pages' && !frame) {
        const result = method === 'GET' ? await pages.read(account.id, canvas!, active)
          : await pages.write(account.id, canvas!, await readBody(request, 160 * 1024))
        return json(response, 200, result)
      }
      if (resource === 'frames' && method === 'GET') {
        return json(response, 200, await frames.read(account.id, canvas!, frame, active, Boolean(history)))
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
      if (id) return json(response, 200, { canvas: await canvases.get(account.id, id) })
      return json(response, 200, { canvases: await canvases.list(account.id, query) })
    }
    const fields = await readBody(request)
    if (id) return json(response, 200, { canvas: await canvases.rename(account.id, id, fields.title) })
    const canvas = await canvases.create(account.id, fields.title, fields.workspaceId)
    response.setHeader('location', '/api/v1/canvas/' + canvas.id)
    return json(response, 201, { canvas })
  }

  return createServer((request, response) => {
    void handle(request, response).catch(error => {
      if (error instanceof RequestError) {
        json(response, error.status, { error: error.code, message: error.message })
      } else {
        const requestId = randomUUID()
        console.error(JSON.stringify({ event: 'postgres_request_failed', requestId }))
        json(response, 500, { error: 'INTERNAL_ERROR', requestId })
      }
    })
  })
}
