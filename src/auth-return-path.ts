export const frameRoute = /^\/(?:api\/v1\/)?canvas\/([a-f0-9-]{36})\/frames(?:\/([a-f0-9-]{36})(?:\/(preview|history|replay|handoff|png|image-link))?)?$/
export const shareRoute = /^\/share\/([a-f0-9]{64})$/
const returnRoute = /^\/(?:canvas\/[a-f0-9-]{36}(?:\/prototype)?|workspace\/[a-f0-9-]{36})$/
export const nestedCanvasTargets = ['page', 'frame', 'element'] as const
export const canvasIdPattern = /^[a-f0-9-]{36}$/

export function returnPath(value: unknown) {
  if (typeof value !== 'string' || value.length > 512) return '/'
  const [path, query] = value.split('?')
  if (!path) return '/'
  if (!query) {
    return path === '/app' || path === '/workspace' || path === '/gallery' || path === '/native/signin' ||
      returnRoute.test(path) || shareRoute.test(path) ? path : '/'
  }
  if (path === '/oauth/agent/consent') {
    const request = new URLSearchParams(query).get('request')
    return request && /^[a-zA-Z0-9_-]{43}$/.test(request) ? path + '?request=' + request : '/'
  }
  const source = new URLSearchParams(query)
  const frame = frameRoute.exec(path)
  if (frame?.[3] === 'preview' && path.startsWith('/canvas/')) {
    const revision = source.get('revision')
    return revision && /^\d{1,16}$/.test(revision) && Number.isSafeInteger(Number(revision))
      ? path + '?revision=' + Number(revision) : '/'
  }
  if (!path.startsWith('/canvas/') || !returnRoute.test(path)) return '/'
  const nested = new URLSearchParams()
  for (const target of nestedCanvasTargets) {
    const id = source.get(target)
    if (id && canvasIdPattern.test(id)) nested.set(target, id)
  }
  return nested.size ? `${path}?${nested.toString()}` : path
}
