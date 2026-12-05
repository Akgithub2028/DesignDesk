import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Sql } from 'postgres'
import { returnPath } from '../auth-return-path.js'
import { digest } from '../passwords.js'
import { readBody, redirect, RequestError, send } from '../http.js'
import { createSessionCookies } from '../session-cookies.js'
import { authPage } from '../ui.js'
import { createPostgresAccounts } from './accounts.js'

export function createPostgresAuthHttp(pool: Sql, origin: URL, inviteSignupEnabled = false) {
  const accounts = createPostgresAccounts(pool)
  const cookies = createSessionCookies(origin)

  return {
    sessionDigest(request: IncomingMessage) {
      const token = cookies.token(request.headers.cookie)
      return token ? digest(token) : undefined
    },
    current(request: IncomingMessage) {
      return accounts.find(cookies.token(request.headers.cookie))
    },

    async handle(request: IncomingMessage, response: ServerResponse, url: URL, address: string) {
      const signup = url.pathname === '/register'
      const signout = url.pathname === '/signout'
      if (!signup && !signout && url.pathname !== '/signin') return false
      if (signup && !inviteSignupEnabled) throw new RequestError(403, 'SIGNUP_DISABLED', 'Account creation is disabled.')
      const token = cookies.token(request.headers.cookie)
      const options = {
        signup, canSignup: inviteSignupEnabled, canUseOidc: false, canReset: false,
        inviteRequired: true, workspaceStyle: true, next: returnPath(url.searchParams.get('next')),
      }
      if (request.method === 'GET' && !signout) {
        if (await accounts.find(token)) redirect(response, options.next)
        else send(response, 200, 'text/html', authPage(options))
        return true
      }
      if (request.method !== 'POST') {
        response.setHeader('allow', signout ? 'POST' : 'GET, POST')
        throw new RequestError(405, 'METHOD_NOT_ALLOWED', 'Use a supported sign-in method.')
      }
      if (request.headers.origin !== origin.origin) {
        throw new RequestError(403, 'ORIGIN_DENIED', 'Submit this form from DesignDesk.')
      }
      if (signout) {
        await accounts.signOut(token)
        response.setHeader('set-cookie', cookies.end())
        redirect(response, '/signin')
        return true
      }
      const fields = await readBody(request)
      options.next = returnPath(fields.next)
      try {
        const result = signup ? await accounts.register(fields, address, token) : await accounts.signIn(fields, address, token)
        response.setHeader('set-cookie', cookies.begin(result.token))
        redirect(response, options.next)
      } catch (error) {
        if (!(error instanceof RequestError)) throw error
        send(response, error.status, 'text/html', authPage({
          ...options,
          email: typeof fields.email === 'string' ? fields.email.slice(0, 254) : undefined,
          name: typeof fields.name === 'string' ? fields.name.slice(0, 80) : undefined,
          error: error.message,
        }))
      }
      return true
    },
  }
}
