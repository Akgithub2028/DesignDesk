import { RequestError } from './http.js'

export type CanvasPresence = {
  id: string, name: string, page: string, x: number, y: number, scrollLeft: number, scrollTop: number, zoom: number,
}

function bounded(input: unknown, min: number, max: number) {
  if (typeof input !== 'number' || !Number.isFinite(input) || input < min || input > max) {
    throw new RequestError(422, 'INVALID_PRESENCE', 'Use valid viewport and cursor coordinates.')
  }
  return input
}

export function readCanvasPresence(actor: { id: string, name: string }, page: string, fields: Record<string, unknown>): CanvasPresence {
  return { id: actor.id, name: actor.name, page,
    x: bounded(fields.x, -16_384, 32_768), y: bounded(fields.y, -16_384, 32_768),
    scrollLeft: bounded(fields.scrollLeft, 0, 131_072), scrollTop: bounded(fields.scrollTop, 0, 131_072),
    zoom: bounded(fields.zoom, 0.1, 4) }
}

export function createPresence() {
  const entries = new Map<string, { canvas: string, display: CanvasPresence, expires: number, allowed: () => boolean }>()
  function prune() {
    const now = Date.now()
    for (const [key, item] of entries) if (item.expires < now) entries.delete(key)
  }
  return {
    publish(canvas: string, actor: { id: string, name: string }, page: string, fields: Record<string, unknown>, allowed: () => boolean) {
      prune()
      const key = canvas + ':' + actor.id
      if (entries.size >= 256 && !entries.has(key)) throw new RequestError(503, 'PRESENCE_CAPACITY', 'Presence capacity is temporarily full.')
      const display = readCanvasPresence(actor, page, fields)
      entries.set(key, { canvas, display, expires: Date.now() + 12_000, allowed })
    },
    visible(canvas: string, forActor: string) {
      prune()
      const result: CanvasPresence[] = []
      for (const [key, entry] of entries) {
        if (entry.canvas !== canvas || entry.display.id === forActor) continue
        if (entry.allowed()) result.push(entry.display)
        else entries.delete(key)
      }
      return result
    },
  }
}
