import type { PreviewMedia } from './frame-media.js'
import { layerOverlay } from './layers.js'
import { parseFragment, serializeOuter } from 'parse5'
import type { DefaultTreeAdapterTypes } from 'parse5'
import { normalizeVector } from './vector-media.js'
import { RequestError } from './http.js'

const htmlNamespace = 'http://www.w3.org/1999/xhtml'
const allowed = new Set([
  'article', 'aside', 'b', 'blockquote', 'br', 'button', 'caption', 'code', 'dd', 'div', 'dl', 'dt',
  'em', 'footer', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'i', 'kbd', 'label', 'li',
  'main', 'mark', 'nav', 'ol', 'p', 'pre', 'section', 'small', 'span', 'strong', 'style', 'sub',
  'sup', 'table', 'tbody', 'td', 'th', 'thead', 'tr', 'u', 'ul',
])
const attributes = new Set(['class', 'id', 'style', 'title', 'aria-label', 'role'])
const voidTags = new Set(['br', 'hr'])

function escape(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
}

function render(node: DefaultTreeAdapterTypes.ChildNode, depth: number): string {
  if (depth > 40) return ''
  if ('value' in node) return escape(node.value)
  if ('tagName' in node && node.tagName === 'svg' && node.namespaceURI === 'http://www.w3.org/2000/svg') {
    try {
      return normalizeVector(Buffer.from(serializeOuter(node))).bytes.toString()
    } catch (error) {
      if (error instanceof RequestError) return ''
      throw error
    }
  }
  if (!('tagName' in node) || node.namespaceURI !== htmlNamespace || !allowed.has(node.tagName)) return ''
  if (node.tagName === 'style') {
    const css = node.childNodes.map(child => 'value' in child ? child.value : '').join('').replaceAll('<', '\\3c ')
    return `<style>${css}</style>`
  }
  const props = node.attrs.filter(attr => !attr.namespace && attributes.has(attr.name))
    .map(attr => ` ${attr.name}="${escape(attr.value)}"`).join('')
  const open = `<${node.tagName}${props}>`
  if (voidTags.has(node.tagName)) return open
  return `${open}${node.childNodes.map(child => render(child, depth + 1)).join('')}</${node.tagName}>`
}

const measureScript = `window.addEventListener('load', () => {
  if (window.parent === window) return
  const root = document.documentElement
  const body = document.body
  window.parent.postMessage({
    type: 'designdesk-frame-size',
    width: Math.max(root.scrollWidth, body.scrollWidth, body.offsetWidth),
    height: Math.max(root.scrollHeight, body.scrollHeight, body.offsetHeight)
  }, '*')
}, { once: true })`

export function staticFrameMarkup(source: string) {
  return parseFragment(source).childNodes.map(node => render(node, 0)).join('')
}

export function framePreview(source: string, fill: string, layers: string, measurementNonce?: string, media?: PreviewMedia, exportFile = false) {
  const content = staticFrameMarkup(source)
  const background = /^#[a-f0-9]{6}$/.test(fill) ? fill : '#ffffff'
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
    ${exportFile ? `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; form-action 'none'; base-uri 'none'">` : ''}
    <title>Frame preview</title><style>html{background:${background}}body{margin:0;font-family:system-ui,sans-serif;overflow-wrap:anywhere}</style>
    ${measurementNonce ? `<script nonce="${measurementNonce}">${measureScript}</script>` : ''}
    ${media?.head ?? ''}</head><body>${media?.image ?? ''}
    ${media?.image ? '<div style="position:relative">' + content + '</div>' : content}${layerOverlay(layers)}</body></html>`
}
