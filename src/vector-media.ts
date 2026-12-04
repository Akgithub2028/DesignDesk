import { parseFragment } from 'parse5'
import type { DefaultTreeAdapterTypes as Tree } from 'parse5'
import { RequestError } from './http.js'

const namespace = 'http://www.w3.org/2000/svg'
const geometry = new Set(['x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'rx', 'ry',
  'width', 'height', 'viewBox', 'points', 'stroke-width', 'stroke-dasharray', 'stroke-dashoffset',
  'stroke-miterlimit', 'opacity', 'fill-opacity', 'stroke-opacity'])
const elements = new Set(['svg', 'g', 'rect', 'circle', 'ellipse', 'path', 'polygon', 'polyline', 'line', 'title', 'desc'])

function invalid() {
  return new RequestError(422, 'INVALID_VECTOR_MEDIA', 'Choose a simple static SVG with explicit dimensions or a viewBox.')
}

function escape(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

function validAttribute(name: string, value: string) {
  if (geometry.has(name)) return /^[0-9eE+., %\s-]+(?:px)?$/.test(value)
  if (name === 'd') return /^[MmZzLlHhVvCcSsQqTtAa0-9eE+.,\s-]+$/.test(value)
  if (name === 'transform') return /^[a-zA-Z0-9+.,()\s-]+$/.test(value)
  if (name === 'fill' || name === 'stroke') return /^(#[0-9a-fA-F]{3,8}|[a-zA-Z]+|rgba?\([0-9., %]+\))$/.test(value)
  if (name === 'fill-rule' || name === 'clip-rule') return /^(nonzero|evenodd)$/.test(value)
  if (name === 'stroke-linecap') return /^(butt|round|square)$/.test(value)
  if (name === 'stroke-linejoin') return /^(miter|round|bevel)$/.test(value)
  if (name === 'preserveAspectRatio') return /^(none|x(Min|Mid|Max)Y(Min|Mid|Max)( (meet|slice))?)$/.test(value)
  return false
}

export function normalizeVector(input: Buffer) {
  if (!input.length || input.length > 256 * 1024) throw invalid()
  let text
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(input)
  } catch {
    throw invalid()
  }
  const source = text.trim().replace(/^<\?xml\s+[^?<>]*\?>\s*/i, '')
  if (!source.startsWith('<svg') || !/<\/svg>\s*$/i.test(source) || /<!doctype|<!entity/i.test(source)) throw invalid()
  const nodes = parseFragment(source).childNodes.filter(node => node.nodeName !== '#comment')
  const root = nodes[0]
  if (nodes.length !== 1 || !root || !('tagName' in root) || root.tagName !== 'svg' || root.namespaceURI !== namespace) throw invalid()
  const rawBounds = root.attrs.find(attr => attr.name === 'viewBox')?.value
  const bounds = rawBounds?.trim().split(/[\s,]+/).map(Number)
  if (bounds && (bounds.length !== 4 || !bounds.every(Number.isFinite) || bounds[2]! <= 0 || bounds[3]! <= 0)) throw invalid()

  function dimension(key: 'width' | 'height', fallback?: number) {
    const value = rootElement.attrs.find(attr => attr.name === key)?.value.trim()
    if (value !== undefined && !/^\d+(?:\.\d+)?(?:px)?$/.test(value)) throw invalid()
    const size = value === undefined ? fallback : Number(value.replace(/px$/, ''))
    if (size === undefined || size < 1 || size > 4096) throw invalid()
    return Math.ceil(size)
  }

  const rootElement = root
  const width = dimension('width', bounds?.[2])
  const height = dimension('height', bounds?.[3])
  let count = 0
  function serialize(node: Tree.ChildNode, depth: number, parent?: string): string {
    if (++count > 2048 || depth > 32) throw invalid()
    if (node.nodeName === '#comment') return ''
    if ('value' in node) {
      if (parent === 'title' || parent === 'desc') return escape(node.value)
      if (node.value.trim()) throw invalid()
      return ''
    }
    if (!('tagName' in node) || node.namespaceURI !== namespace || !elements.has(node.tagName) ||
        (node.tagName === 'svg' && depth !== 0)) throw invalid()
    const attributes = node.attrs.map(({ name, value, namespace: attrNamespace }) => {
      if (depth === 0 && name === 'xmlns' && value === namespace) return ''
      if (attrNamespace || !validAttribute(name, value)) throw invalid()
      if (depth === 0 && (name === 'width' || name === 'height')) return ''
      return ` ${name}="${escape(value)}"`
    }).join('')
    const document = depth === 0 ? ` xmlns="${namespace}" width="${width}" height="${height}"` : ''
    return `<${node.tagName}${document}${attributes}>${node.childNodes.map(child =>
      serialize(child, depth + 1, node.tagName)).join('')}</${node.tagName}>`
  }
  return { bytes: Buffer.from(serialize(root, 0)), width, height }
}
