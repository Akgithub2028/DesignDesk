import { createInterface } from 'node:readline'

const maxRequest = 160 * 1024
const maxResponse = 8 * 1024 * 1024

function config() {
  const url = new URL(process.env.DESIGNDESK_URL ?? '')
  const local = url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  const key = process.env.DESIGNDESK_AGENT_KEY
  if ((!local && url.protocol !== 'https:') || url.username || url.password || url.pathname !== '/' || url.search || url.hash ||
      !/^dd_agent_[a-f0-9]{64}$/.test(key ?? '')) throw new Error('Invalid MCP configuration')
  return { endpoint: new URL('/api/v1/mcp', url), key }
}

async function bodyOf(response) {
  const chunks = []
  let length = 0
  for await (const chunk of response.body) {
    length += chunk.length
    if (length > maxResponse) throw new Error('MCP response exceeds the local limit')
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks, length).toString('utf8'))
}

async function main() {
  const { endpoint, key } = config()
  const input = createInterface({ input: process.stdin, crlfDelay: Infinity, terminal: false })
  let version
  const print = payload => process.stdout.write(JSON.stringify(payload) + '\n')
  const fail = (id, code, message) => print({ jsonrpc: '2.0', id, error: { code, message } })
  for await (const line of input) {
    let message
    try {
      if (Buffer.byteLength(line) > maxRequest) throw new Error('MCP request exceeds the local limit')
      message = JSON.parse(line)
    } catch {
      fail(null, -32700, 'Expected one bounded JSON-RPC message per line.')
      continue
    }
    if (!message || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
      fail(null, -32600, 'Invalid JSON-RPC request.')
      continue
    }
    const expectsResponse = Object.hasOwn(message, 'id')
    try {
      const reply = await fetch(endpoint, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20000),
        headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream',
          authorization: 'Bearer ' + key, ...(version ? { 'mcp-protocol-version': version } : {}) },
        body: line,
      })
      if (!expectsResponse) {
        await reply.body?.cancel()
        continue
      }
      if (!reply.ok) {
        await reply.body?.cancel()
        fail(message.id, -32000, reply.status === 401 || reply.status === 403
          ? 'Connect with an active DesignDesk key.' : 'The DesignDesk instance rejected the request.')
        continue
      }
      const response = await bodyOf(reply)
      if (response.jsonrpc !== '2.0' || response.id !== message.id) throw new Error('Mismatched response')
      if (message.method === 'initialize' && typeof response.result?.protocolVersion === 'string') {
        version = response.result.protocolVersion
      }
      print(response)
    } catch {
      if (expectsResponse) fail(message.id, -32000, 'The DesignDesk instance did not return a usable response.')
    }
  }
}

try {
  await main()
} catch {
  process.stderr.write('Set DESIGNDESK_URL and an active DESIGNDESK_AGENT_KEY in the client environment.\n')
  process.exitCode = 2
}
