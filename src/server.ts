import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { DatabaseSync } from 'node:sqlite'
import { createAccounts } from './accounts.js'
import { createCanvases } from './canvases.js'
import type { Config } from './config.js'
import { verifyWritable } from './database.js'
import { json, readBody, RequestError, send } from './http.js'
import { authPage, canvasPage, dashboard, errorPage } from './ui.js'

const stylesheet = readFileSync(new URL('../../public/app.css', import.meta.url), 'utf8')
const canvasRoute = /^\/(api\/v1\/)?canvas(?:\/([a-f0-9-]{36}))?$/
const returnRoute = /^\/canvas\/[a-f0-9-]{36}$/

function returnPath(value: unknown) {
  return typeof value === 'string' && returnRoute.test(value) ? value : '/'
}

function redirect(response: ServerResponse, location: string) {
  response.setHeader('location', location)
  send(response, 303, 'text/plain', '')
}

function html(response: ServerResponse, text: string, status = 200) {
  send(response, status, 'text/html', text)
}

export function createApp(database: DatabaseSync, config: Config) {
  const accounts = createAccounts(database, config)
  const canvases = createCanvases(database)

  async function handle(request: IncomingMessage, response: ServerResponse) {
    const url = new URL(request.url ?? '/', config.origin)
    const path = url.pathname
    const api = path.startsWith('/api/')
    const method = request.method
    const post = method === 'POST'

    if (method === 'GET') {
      if (path === '/health/live') return json(response, 200, { status: 'ok' })
      if (path === '/health/ready') {
        try {
          verifyWritable(database)
          return json(response, 200, { status: 'ok', storage: 'writable' })
        } catch {
          return json(response, 503, { status: 'unavailable', storage: 'unavailable' })
        }
      }
      if (path === '/assets/app.css') return send(response, 200, 'text/css', stylesheet)
    } else if (post && request.headers.origin !== config.origin.origin) {
      throw new RequestError(403, 'ORIGIN_DENIED', 'This submission must come from the DesignDesk origin.')
    }

    const token = accounts.token(request.headers.cookie)
    const account = accounts.find(token)
    if (path === '/signin' || path === '/register') {
      const signup = path === '/register'
      const options = { signup, canSignup: config.passwordSignup, next: returnPath(url.searchParams.get('next')) }
      if (signup && !config.passwordSignup) throw new RequestError(403, 'SIGNUP_DISABLED', 'Account creation is disabled.')
      if (method === 'GET') return account ? redirect(response, options.next) : html(response, authPage(options))
      if (post) {
        const fields = await readBody(request)
        options.next = returnPath(fields.next)
        try {
          const address = request.socket.remoteAddress ?? 'unknown'
          const authenticated = signup ? await accounts.register(fields, address) : await accounts.signIn(fields, address)
          response.setHeader('set-cookie', accounts.begin(authenticated.id, token))
          return redirect(response, options.next)
        } catch (error) {
          if (!(error instanceof RequestError)) throw error
          return html(response, authPage({
            ...options,
            email: typeof fields.email === 'string' ? fields.email.slice(0, 254) : undefined,
            name: typeof fields.name === 'string' ? fields.name.slice(0, 80) : undefined,
            error: error.message,
          }), error.status)
        }
      }
    }

    if (path === '/signout' && post) {
      response.setHeader('set-cookie', accounts.end(token))
      return redirect(response, '/signin')
    }

    const match = canvasRoute.exec(path)
    const home = path === '/' && method === 'GET'
    const listing = path === '/api/v1/canvas' && method === 'GET'
    const session = path === '/api/v1/session' && method === 'GET'
    if (home || listing || session || (match && (post || (method === 'GET' && match[2])))) {
      if (!account) {
        if (api) throw new RequestError(401, 'SESSION_REQUIRED', 'Sign in to continue.')
        return redirect(response, `/signin?next=${encodeURIComponent(returnPath(path))}`)
      }
      if (session) return json(response, 200, { account })
      if (home || listing) {
        const query = (url.searchParams.get('q') ?? '').trim()
        const results = canvases.list(account.id, query)
        return listing ? json(response, 200, { canvases: results }) : html(response, dashboard(account.name, results, query))
      }
      const id = match?.[2]
      if (id && method === 'GET') {
        const result = canvases.get(account.id, id)
        return api ? json(response, 200, { canvas: result }) : html(response, canvasPage(account.name, result))
      }
      const fields = await readBody(request)
      try {
        const result = id ? canvases.rename(account.id, id, fields.title) : canvases.create(account.id, fields.title)
        const location = `/canvas/${result.id}`
        response.setHeader('location', api ? `/api/v1${location}` : location)
        return api ? json(response, id ? 200 : 201, { canvas: result }) : redirect(response, location)
      } catch (error) {
        if (api || !(error instanceof RequestError) || error.status !== 422) throw error
        const title = typeof fields.title === 'string' ? fields.title.slice(0, 120) : ''
        return html(response, id
          ? canvasPage(account.name, canvases.get(account.id, id), error.message, title)
          : dashboard(account.name, canvases.list(account.id, ''), '', error.message, title), error.status)
      }
    }
    throw new RequestError(404, 'NOT_FOUND', 'This route could not be found.')
  }

  return createServer({ requestTimeout: 15_000, headersTimeout: 10_000 }, (request, response) => {
    void handle(request, response).catch((error: unknown) => {
      if (!request.complete) request.resume()
      if (response.destroyed) return
      const known = error instanceof RequestError
      const status = known ? error.status : 500
      const code = known ? error.code : 'INTERNAL_ERROR'
      const message = known ? error.message : 'DesignDesk could not complete this request.'
      if (!known) console.error(JSON.stringify({ event: 'request_failed', code }))
      if (request.url?.startsWith('/api/')) {
        json(response, status, { error: { code, message } })
      } else {
        html(response, errorPage(status === 404 ? 'Page unavailable' : 'Request unsuccessful', message), status)
      }
    })
  })
}
