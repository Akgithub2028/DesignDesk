import { open, writeFile } from 'node:fs/promises'
import { basename } from 'node:path'
import { parseArgs } from 'node:util'
import { chromium } from 'playwright-core'

async function readIndex(url) {
  const reply = await fetch(new URL('index.json', url), { redirect: 'error', signal: AbortSignal.timeout(10000) })
  if (!reply.ok || !reply.body) throw new Error('This Storybook did not return index.json.')
  const chunks = []
  let size = 0
  for await (const chunk of reply.body) {
    size += chunk.length
    if (size > 1024 * 1024) throw new Error('The Storybook index exceeds 1 MiB.')
    chunks.push(chunk)
  }
  const index = JSON.parse(Buffer.concat(chunks, size).toString('utf8'))
  if (!index.entries || typeof index.entries !== 'object') throw new Error('Use a Storybook build with a story index.')
  return Object.values(index.entries).filter(item => item?.type === 'story' && /^[a-z0-9-]+$/.test(item.id) &&
    item.id.length <= 140 && typeof item.title === 'string' && typeof item.name === 'string')
}

function readStory(root) {
  const supported = new Set(['article', 'aside', 'b', 'blockquote', 'br', 'button', 'code', 'div', 'em', 'footer',
    'h1', 'h2', 'h3', 'h4', 'header', 'hr', 'i', 'label', 'li', 'main', 'nav', 'ol', 'p', 'pre', 'section',
    'small', 'span', 'strong', 'table', 'tbody', 'td', 'th', 'thead', 'tr', 'ul'])
  const excluded = new Set(['script', 'style', 'link', 'iframe', 'object', 'embed', 'input', 'textarea', 'select',
    'img', 'picture', 'canvas', 'svg', 'video', 'audio', 'template'])
  const properties = ['display', 'gap', 'padding', 'margin', 'color', 'background-color', 'border-color',
    'border-radius', 'border-style', 'border-width', 'font-size', 'font-weight', 'line-height', 'text-align', 'flex-direction']
  let count = 0
  function copy(node, target, depth) {
    if (++count > 650 || depth > 30) throw new Error('The story is too complex to capture as static source.')
    if (node.nodeType === Node.TEXT_NODE) {
      target.append(document.createTextNode(node.textContent))
      return
    }
    if (node.nodeType !== Node.ELEMENT_NODE || excluded.has(node.localName) || node.hidden || node.isContentEditable) return
    const style = getComputedStyle(node)
    if (style.display === 'none' || style.visibility !== 'visible') return
    const element = document.createElement(supported.has(node.localName) ? node.localName : 'span')
    for (const property of properties) element.style.setProperty(property, style.getPropertyValue(property))
    for (const child of node.childNodes) copy(child, element, depth + 1)
    target.append(element)
  }
  const rendered = document.createElement('main')
  for (const child of root.childNodes) copy(child, rendered, 0)
  const tokens = []
  const style = getComputedStyle(root)
  for (const property of Array.from(style)) {
    if (!/^--[a-z][a-z0-9-]{0,59}$/.test(property)) continue
    const value = style.getPropertyValue(property).trim()
    const kind = /^#[0-9a-f]{6}$/i.test(value) ? 'color' : /^-?\d{1,5}(?:\.\d{1,4})?(?:px|rem|em|%)$/.test(value) ? 'size' : null
    if (kind) tokens.push({ name: property.slice(2), kind, value })
    if (tokens.length >= 32) break
  }
  return { source: rendered.outerHTML, tokens }
}

async function font(file) {
  const handle = await open(file, 'r')
  try {
    const info = await handle.stat()
    if (!info.isFile() || info.size > 512 * 1024) throw new Error('Choose a WOFF2 font under 512 KiB.')
    const bytes = await handle.readFile()
    if (bytes.length > 512 * 1024 || bytes.toString('ascii', 0, 4) !== 'wOF2') throw new Error('Choose a WOFF2 font.')
    const name = basename(file).replace(/\.woff2$/i, '').slice(0, 80)
    return { name, bytes: bytes.toString('base64') }
  } finally { await handle.close() }
}

async function main() {
  const { values } = parseArgs({ options: {
    url: { type: 'string' }, story: { type: 'string', multiple: true }, out: { type: 'string' },
    list: { type: 'boolean' }, variant: { type: 'string' }, args: { type: 'string' }, font: { type: 'string', multiple: true },
  } })
  const source = new URL(values.url ?? '')
  const local = source.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(source.hostname)
  if ((!local && source.protocol !== 'https:') || source.username || source.password || source.search || source.hash) {
    throw new Error('Use an HTTPS Storybook origin or an HTTP loopback origin without credentials.')
  }
  if (!source.pathname.endsWith('/')) source.pathname += '/'
  const entries = await readIndex(source)
  if (values.list) {
    console.log(JSON.stringify(entries.map(({ id, title, name }) => ({ id, title, name }))))
    return
  }
  const selected = values.story ?? []
  if (!values.out || selected.length < 1 || selected.length > 12 || new Set(selected).size !== selected.length) {
    throw new Error('Select one to twelve distinct --story IDs and an output file with --out.')
  }
  if ((values.args && !values.variant) || (values.variant && (selected.length !== 1 || !/^[a-z0-9-]{1,19}$/.test(values.variant)))) {
    throw new Error('Use --variant with one story and a short lowercase variant ID before setting Storybook --args.')
  }
  if ((values.args?.length ?? 0) > 1024 || (values.font?.length ?? 0) > 2) throw new Error('The capture options exceed their limits.')
  const fonts = await Promise.all((values.font ?? []).map(font))
  const stories = []
  const tokens = new Map()
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, serviceWorkers: 'block' })
    await page.route('**/*', async route => {
      if (new URL(route.request().url()).origin !== source.origin || route.request().method() !== 'GET') return route.abort()
      try {
        const fetched = await route.fetch({ maxRedirects: 0, timeout: 8000 })
        if (fetched.status() >= 300 && fetched.status() < 400) return route.abort()
        await route.fulfill({ response: fetched })
      } catch { await route.abort() }
    })
    await page.routeWebSocket('**/*', socket => socket.close())
    for (const id of selected) {
      const entry = entries.find(item => item.id === id)
      if (!entry) throw new Error('A selected story is missing from the index.')
      const url = new URL('iframe.html', source)
      url.searchParams.set('id', id)
      url.searchParams.set('viewMode', 'story')
      if (values.args) url.searchParams.set('args', values.args)
      const response = await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 10000 })
      if (!response?.ok() || new URL(page.url()).origin !== source.origin) throw new Error('The selected story could not be opened.')
      await page.waitForFunction(() => document.querySelector('#storybook-root')?.childNodes.length, null, { timeout: 8000 })
      const captured = await page.locator('#storybook-root').evaluate(readStory)
      if (Buffer.byteLength(captured.source) > 24 * 1024) throw new Error('A captured story exceeds 24 KiB.')
      for (const token of captured.tokens) if (tokens.size < 32 && !tokens.has(token.name)) tokens.set(token.name, token)
      const variant = values.variant ? ' · ' + values.variant : ''
      stories.push({ id: values.variant ? id + '@' + values.variant : id,
        title: (entry.title + ' / ' + entry.name + variant).replace(/[\p{Cc}]/gu, ' ').slice(0, 120), source: captured.source })
    }
  } finally { await browser.close() }
  const output = JSON.stringify({ version: 1, source: source.href, stories, tokens: [...tokens.values()], fonts })
  if (Buffer.byteLength(output) > 2 * 1024 * 1024) throw new Error('The capture package exceeds 2 MiB.')
  await writeFile(values.out, output + '\n', { flag: 'wx', mode: 0o600 })
  console.log(JSON.stringify({ file: values.out, stories: stories.map(item => item.id) }))
}

try { await main() } catch (failure) {
  process.stderr.write((failure instanceof Error ? failure.message : 'Storybook capture failed.') + '\n')
  process.exitCode = 1
}
