import type { ServerResponse } from 'node:http'

const commonHeaders = {
  'cache-control': 'no-store',
  'content-security-policy': "default-src 'none'; style-src 'self'; font-src 'self'; img-src 'self'; script-src 'self'; connect-src 'self'; frame-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  'referrer-policy': 'same-origin',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
}

export function send(response: ServerResponse, status: number, type: string, body: string | Uint8Array,
  referrerPolicy = commonHeaders['referrer-policy'], options?: { inlineImages: boolean }) {
  const csp = commonHeaders['content-security-policy']
  response.writeHead(status, { ...commonHeaders, 'content-security-policy': options?.inlineImages ? csp.replace("img-src 'self'", "img-src 'self' data:") : csp,
    'referrer-policy': referrerPolicy, 'content-type': typeof body === 'string' ? `${type}; charset=utf-8` : type })
  response.end(body)
}

export function redirect(response: ServerResponse, location: string) {
  response.setHeader('location', location)
  send(response, 303, 'text/plain', '')
}

export function json(response: ServerResponse, status: number, body: unknown) {
  send(response, status, 'application/json', JSON.stringify(body))
}

export class RequestError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message)
  }
}

export async function readBytes(request: import('node:http').IncomingMessage, limit: number) {
  if (Number(request.headers['content-length']) > limit) {
    throw new RequestError(413, 'BODY_TOO_LARGE', 'The submission is too large.')
  }

  const chunks: Buffer[] = []
  let length = 0
  // Keep the response writable if the streamed body exceeds the limit.
  for await (const chunk of request.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>) {
    length += chunk.length
    if (length > limit) {
      request.resume()
      throw new RequestError(413, 'BODY_TOO_LARGE', 'The submission is too large.')
    }
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

export async function readBody(request: import('node:http').IncomingMessage, limit = 8192) {
  const type = request.headers['content-type']?.split(';')[0]?.trim().toLowerCase()
  if (type !== 'application/json' && type !== 'application/x-www-form-urlencoded') {
    throw new RequestError(415, 'UNSUPPORTED_BODY', 'Use a JSON or form request.')
  }
  const text = (await readBytes(request, limit)).toString('utf8')
  if (type === 'application/x-www-form-urlencoded') {
    return Object.fromEntries(new URLSearchParams(text)) as Record<string, unknown>
  }
  try {
    const value: unknown = JSON.parse(text)
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      return value as Record<string, unknown>
    }
  } catch {
    // All invalid JSON receives the same response.
  }
  throw new RequestError(400, 'INVALID_BODY', 'Submit a valid JSON object.')
}
