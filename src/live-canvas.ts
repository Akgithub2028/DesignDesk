import type { ServerResponse } from 'node:http'
import type { Canvas } from './canvases.js'
import type { FrameSummary } from './frames.js'
import type { CanvasPresence } from './canvas-presence.js'
import { RequestError } from './http.js'

export function designRevision(page: string | undefined, revision: number, frames: FrameSummary[], commentsRevision = 0) {
  return JSON.stringify([page ?? '', revision, commentsRevision, ...frames.map(frame => [frame.id, frame.revision])])
}

type LiveState = (Canvas & { revision?: string, presence?: CanvasPresence[] }) | { location: string } | undefined

export function createLiveCanvases(shutdown?: AbortSignal) {
  let connected = 0
  return (response: ServerResponse, read: () => LiveState | Promise<LiveState>) => {
    if (shutdown?.aborted) throw new RequestError(503, 'SHUTTING_DOWN', 'DesignDesk is restarting.')
    if (connected >= 64) throw new RequestError(503, 'LIVE_CAPACITY', 'Live canvas capacity is temporarily full.')
    response.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store',
      'x-accel-buffering': 'no',
      'x-content-type-options': 'nosniff',
      'cross-origin-resource-policy': 'same-origin',
    })
    connected++
    let last = ''
    let ticks = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    async function update() {
      try {
        const canvas = await read()
        if (response.destroyed || response.writableEnded) return
        if (!canvas) {
          response.end('event: revoked\ndata: {}\n\n')
          return
        }
        if ('location' in canvas) {
          response.end(`event: continue\ndata: ${JSON.stringify(canvas)}\n\n`)
          return
        }
        const snapshot = JSON.stringify({ title: canvas.title, role: canvas.role, revision: canvas.revision, presence: canvas.presence })
        const payload = snapshot === last ? ': keepalive\n\n' : `event: canvas\ndata: ${snapshot}\n\n`
        last = snapshot
        if (!response.write(payload) || ++ticks >= 600) response.end()
        else timer = setTimeout(() => void update(), 1000).unref()
      } catch {
        response.end()
      }
    }
    const endStream = () => response.end()
    shutdown?.addEventListener('abort', endStream, { once: true })
    response.once('close', () => {
      shutdown?.removeEventListener('abort', endStream)
      clearTimeout(timer)
      connected--
    })
    void update()
  }
}
