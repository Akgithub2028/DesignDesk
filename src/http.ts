import type { ServerResponse } from 'node:http'

const commonHeaders = {
  'cache-control': 'no-store',
  'content-security-policy': "default-src 'none'; style-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
}

export function send(response: ServerResponse, status: number, type: string, body: string) {
  response.writeHead(status, { ...commonHeaders, 'content-type': `${type}; charset=utf-8` })
  response.end(body)
}

export function json(response: ServerResponse, status: number, body: unknown) {
  send(response, status, 'application/json', JSON.stringify(body))
}
