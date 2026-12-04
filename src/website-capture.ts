import { get } from 'node:https'
import { parse, serialize } from 'parse5'
import type { DefaultTreeAdapterTypes as Tree } from 'parse5'
import { publicLookup } from './asset-import.js'
import { framePreview, staticFrameMarkup } from './frame-preview.js'
import { frameSourceLimit } from './frame-streams.js'
import { RequestError } from './http.js'

const maxHtml = 256 * 1024
const maxLinks = 12
const maxUrl = 2048
export const websiteCaptureNotes = 'Captures the first viewport of static HTML. Scripts, forms and remote styles, images and fonts are omitted.'

export function websiteViewport(width: unknown, height: unknown) {
  function dimension(value: unknown, fallback: number, min: number, max: number) {
    if (value === undefined) return fallback
    const number = typeof value === 'string' && /^\d{1,4}$/.test(value) ? Number(value) : value
    if (typeof number !== 'number' || !Number.isInteger(number) || number < min || number > max) {
      throw new RequestError(422, 'WEBSITE_VIEWPORT', 'Choose a viewport from 320 × 240 to 1600 × 1200 pixels.')
    }
    return number
  }
  return { width: dimension(width, 1280, 320, 1600), height: dimension(height, 720, 240, 1200) }
}

export type DownloadWebsite = (url: URL, signal: AbortSignal) => Promise<Buffer>

function denied() {
  return new RequestError(422, 'WEBSITE_URL_DENIED', 'Enter an HTTPS page on an operator-approved public host.')
}

function unavailable(message: string) {
  return new RequestError(422, 'WEBSITE_SOURCE_UNAVAILABLE', message)
}

function websiteUrl(value: unknown, hosts: Set<string>, base?: URL) {
  if (typeof value !== 'string' || !value.trim() || value.length > maxUrl) throw denied()
  let url: URL
  try {
    url = new URL(value, base)
  } catch {
    throw denied()
  }
  if (url.href.length > maxUrl || url.protocol !== 'https:' || url.port || url.username || url.password ||
      !hosts.has(url.hostname) || (base && base.origin !== url.origin)) throw denied()
  url.hash = ''
  return url
}

const downloadWebsite: DownloadWebsite = (url, signal) => new Promise((resolve, reject) => {
  const request = get(url, { agent: false, family: 4, lookup: publicLookup, signal, maxHeaderSize: 8192,
    headers: { accept: 'text/html', 'accept-encoding': 'identity' } }, async response => {
    try {
      const type = response.headers['content-type']?.split(';')[0]?.trim().toLowerCase()
      const encoding = response.headers['content-encoding']
      const length = response.headers['content-length']
      if (response.statusCode !== 200 || type !== 'text/html' || (encoding && encoding !== 'identity')) {
        throw unavailable('The selected address must return HTML directly. Redirects, sign-in pages requiring credentials and compressed responses are unsupported.')
      }
      if (length !== undefined && Number(length) > maxHtml) throw unavailable('The page HTML exceeds 256 KiB.')
      const chunks: Buffer[] = []
      let size = 0
      for await (const chunk of response as AsyncIterable<Buffer>) {
        size += chunk.length
        if (size > maxHtml) throw unavailable('The page HTML exceeds 256 KiB.')
        chunks.push(chunk)
      }
      if (!size || (length !== undefined && Number(length) !== size)) throw unavailable('The page download is incomplete.')
      resolve(Buffer.concat(chunks, size))
    } catch (failure) {
      response.destroy()
      reject(failure instanceof RequestError ? failure : unavailable('The page could not be downloaded.'))
    }
  })
  request.on('error', () => reject(unavailable('The approved website could not be reached securely.')))
})

function *elements(root: Tree.ParentNode): Generator<Tree.Element> {
  const stack = [...root.childNodes].reverse()
  while (stack.length) {
    const node = stack.pop()!
    if (!('tagName' in node) || node.namespaceURI !== 'http://www.w3.org/1999/xhtml') continue
    yield node
    for (let index = node.childNodes.length - 1; index >= 0; index--) stack.push(node.childNodes[index]!)
  }
}

function checkStructure(root: Tree.ParentNode) {
  const stack = [{ node: root, depth: 0 }]
  while (stack.length) {
    const { node, depth } = stack.pop()!
    if (depth > 60) throw unavailable('The page HTML is nested too deeply to capture.')
    for (const child of node.childNodes) {
      if ('content' in child) stack.push({ node: child.content, depth: depth + 1 })
      else if ('childNodes' in child) stack.push({ node: child, depth: depth + 1 })
    }
  }
}

function textContent(element: Tree.Element) {
  // Discovery labels only need direct text and immediately nested emphasis.
  return element.childNodes.flatMap(node => 'value' in node ? [node.value]
    : 'childNodes' in node ? node.childNodes.flatMap(child => 'value' in child ? [child.value] : []) : [])
    .join('').replace(/[\s\p{Cc}]+/gu, ' ').trim().slice(0, 105)
}

export function createWebsiteCapture(hosts: Set<string>, download = downloadWebsite) {
  let active = false
  return {
    enabled: hosts.size > 0,
    async run(value: unknown, cancellation: AbortSignal) {
      if (!hosts.size) throw new RequestError(503, 'WEBSITE_CAPTURE_DISABLED', 'Website capture needs an operator-approved host.')
      const url = websiteUrl(value, hosts)
      if (active) throw new RequestError(503, 'WEBSITE_CAPTURE_BUSY', 'Website capture is busy. Try again shortly.')
      active = true
      const signal = AbortSignal.any([cancellation, AbortSignal.timeout(8_000)])
      try {
        signal.throwIfAborted()
        const bytes = await download(url, signal)
        signal.throwIfAborted()
        if (!bytes.length || bytes.length > maxHtml) throw unavailable('The page must return HTML under 256 KiB.')
        const parsed = parse(bytes.toString('utf8'), { scriptingEnabled: false })
        checkStructure(parsed)
        const root = parsed.childNodes.find((node): node is Tree.Element => 'tagName' in node && node.tagName === 'html')
        const head = root?.childNodes.find((node): node is Tree.Element => 'tagName' in node && node.tagName === 'head')
        const body = root?.childNodes.find((node): node is Tree.Element => 'tagName' in node && node.tagName === 'body')
        if (!body) throw unavailable('The page could not be parsed.')
        const titleElement = head?.childNodes.find((node): node is Tree.Element => 'tagName' in node && node.tagName === 'title')
        const title = (titleElement && textContent(titleElement)) || (url.hostname + url.pathname).slice(0, 105)
        const links = new Map([[url.href, title]])
        for (const node of elements(body)) {
          if (node.tagName !== 'a') continue
          const href = node.attrs.find(attribute => attribute.name === 'href')?.value
          if (href && links.size < maxLinks) {
            try {
              const candidate = websiteUrl(href, hosts, url)
              if (!links.has(candidate.href)) links.set(candidate.href, textContent(node) || candidate.pathname.slice(0, 105))
            } catch (failure) {
              if (!(failure instanceof RequestError)) throw failure
            }
          }
          // Preserve link labels while removing navigation from the imported design.
          node.tagName = 'span'
        }
        return {
          url: url.href, title, links: [...links].map(([url, title]) => ({ url, title })),
          snapshot(viewport = websiteViewport(undefined, undefined)) {
            const styles = head?.childNodes.filter(node => 'tagName' in node && node.tagName === 'style') ?? []
            const source = staticFrameMarkup(serialize({ ...body, childNodes: [...styles, ...body.childNodes] }))
            if (!source.trim()) throw unavailable('The page has no supported static content. It may require interaction or scripts.')
            const document = framePreview(source, '#ffffff', '[]', undefined, undefined, true)
            return { title, ...viewport, html: document, source: Buffer.byteLength(source) <= frameSourceLimit ? source : undefined }
          },
        }
      } catch (failure) {
        if (signal.aborted) throw unavailable('The website request timed out or was cancelled.')
        throw failure
      } finally {
        active = false
      }
    },
  }
}
