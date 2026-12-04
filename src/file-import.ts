import type { DatabaseSync } from 'node:sqlite'
import type { Canvas } from './canvases.js'
import { saveMedia, setFrameMedia } from './frame-media.js'
import { createFrameWithLayers, getFrame, listFrames } from './frames.js'
import { frameSourceLimit } from './frame-streams.js'
import { RequestError } from './http.js'
import { normalizeVector } from './vector-media.js'

type Design = { title: string, width: number, height: number, source?: string, image?: Buffer }

export function selectedPdfPages(value: FormDataEntryValue | null) {
  const values = typeof value === 'string' && value.length <= 20 ? value.split(',').map(entry => entry.trim()) : []
  if (!values.length || values.length > 4 || values.some(entry => !/^(?:[1-9][0-9]?|100)$/.test(entry)) ||
      new Set(values).size !== values.length) {
    throw new RequestError(422, 'INVALID_PDF_SELECTION', 'Enter up to four distinct PDF page numbers from 1 to 100, separated by commas.')
  }
  return values.map(Number)
}

export function editableSvg(title: string, input: Buffer): Design {
  const image = normalizeVector(input)
  const { width, height } = image
  return image.bytes.length <= frameSourceLimit ? { title, width, height, source: image.bytes.toString() }
    : { title, width, height, image: image.bytes }
}

export function placeImportedDesigns(database: DatabaseSync, canvas: Canvas, page: string, actor: string,
  designs: Design[], type: 'image/svg+xml' | 'image/png') {
  if (canvas.role !== 'owner' && canvas.role !== 'edit') {
    throw new RequestError(403, 'CANVAS_EDIT_REQUIRED', 'Your role cannot import designs.')
  }
  database.exec('BEGIN IMMEDIATE')
  try {
    const existing = listFrames(database, canvas.id, page)
    const y = existing.reduce((bottom, frame) => Math.max(bottom, frame.y + frame.height + 24), 24)
    if (y > 8192) throw new RequestError(422, 'IMPORT_POSITION', 'Import into a page with room below its existing frames.')
    let x = 24
    const frames = designs.map(({ title, width, height, source, image }) => {
      const id = createFrameWithLayers(database, canvas.id, page, actor, { title, x, y, width, height, source }, '[]')
      x += width + 24
      if (image) {
        const asset = saveMedia(database, canvas, { kind: 'image', name: title.slice(0, 66) + ' ' + id.slice(0, 12),
          type, bytes: image })
        return setFrameMedia(database, canvas, actor, { frame: id, revision: 0, image: asset })
      }
      return getFrame(database, canvas.id, id)
    })
    database.exec('COMMIT')
    return frames.map(({ id, title, width, height, revision }) => ({ id, title, width, height, revision }))
  } catch (error) {
    database.exec('ROLLBACK')
    throw error
  }
}
