import type { DatabaseSync } from 'node:sqlite'
import type { Canvas } from './canvases.js'
import { applyComponent, componentDesign, readComponents, saveComponents } from './components.js'
import type { Fields } from './components.js'
import { createFrameWithLayers } from './frames.js'
import { RequestError } from './http.js'
import type { Workspace } from './workspaces.js'

type PublishedComponent = Fields & { id: string, revision: number }
type Release = { canvas: string, title: string, version: number, components: PublishedComponent[] }

export function listLibraries(database: DatabaseSync, workspace: string): Release[] {
  const rows = database.prepare(`
    SELECT source_canvas_id AS canvas, title, version, components FROM workspace_library_releases r
    WHERE workspace_id = ? AND active = 1 ORDER BY title, canvas LIMIT 100
  `).all(workspace)
  return rows.map(row => ({ canvas: String(row.canvas), title: String(row.title), version: Number(row.version),
    components: JSON.parse(String(row.components)) as PublishedComponent[] }))
}

export function publishLibrary(database: DatabaseSync, workspace: Workspace, source: Canvas, fields: Record<string, unknown>) {
  if (!workspace.can_publish_library || !workspace.allow_links || source.workspace_id !== workspace.id ||
      (source.role !== 'owner' && source.role !== 'edit')) {
    throw new RequestError(403, 'LIBRARY_PUBLISH_REQUIRED', 'Your workspace policy does not permit this publication.')
  }
  database.exec('BEGIN IMMEDIATE')
  try {
    const latest = Number(database.prepare(`
      SELECT max(version) AS version FROM workspace_library_releases WHERE workspace_id = ? AND source_canvas_id = ?
    `).get(workspace.id, source.id)?.version ?? 0)
    if (fields.version !== latest && fields.version !== String(latest)) throw new RequestError(409, 'STALE_LIBRARY', 'Reload the workspace before changing this release.')
    if (fields.operation !== 'publish' && fields.operation !== 'unpublish') throw new RequestError(422, 'INVALID_LIBRARY', 'Choose to publish or withdraw.')
    database.prepare('UPDATE workspace_library_releases SET active = 0 WHERE workspace_id = ? AND source_canvas_id = ? AND active = 1')
      .run(workspace.id, source.id)
    if (fields.operation === 'publish') {
      const catalog = readComponents(database, source.id)
      if (fields.revision !== catalog.revision && fields.revision !== String(catalog.revision)) {
        throw new RequestError(409, 'STALE_COMPONENTS', 'The source component definitions changed.')
      }
      const snapshot = catalog.definitions.filter(item => !item.deleted)
        .map(item => ({ ...componentDesign(catalog.definitions, item), id: item.id, revision: item.revision }))
      const serialized = JSON.stringify(snapshot)
      if (!snapshot.length || Buffer.byteLength(serialized) > 1024 * 1024) {
        throw new RequestError(422, 'INVALID_LIBRARY_SIZE', 'Publish a collection of components under 1 MiB.')
      }
      database.prepare('INSERT INTO workspace_library_releases VALUES (?, ?, ?, ?, ?, 1)')
        .run(workspace.id, source.id, latest + 1, source.title, serialized)
      database.prepare('DELETE FROM workspace_library_releases WHERE workspace_id = ? AND source_canvas_id = ? AND version <= ?')
        .run(workspace.id, source.id, latest - 8)
    }
    database.exec('COMMIT')
    return fields.operation === 'publish' ? latest + 1 : latest
  } catch (error) {
    database.exec('ROLLBACK')
    throw error
  }
}

export function applyLibrary(database: DatabaseSync, workspace: Workspace, destination: Canvas, actor: string, fields: Record<string, unknown>) {
  if (destination.role !== 'owner' && destination.role !== 'edit') throw new RequestError(403, 'CANVAS_EDIT_REQUIRED', 'Choose an editable destination.')
  if (!workspace.allow_links || typeof fields.source !== 'string') throw new RequestError(404, 'LIBRARY_UNAVAILABLE', 'This release is unavailable.')
  database.exec('BEGIN IMMEDIATE')
  try {
    const active = listLibraries(database, workspace.id).find(release => release.canvas === fields.source)
    if (!active) throw new RequestError(404, 'LIBRARY_UNAVAILABLE', 'This release is unavailable.')
    if (fields.version !== active.version && fields.version !== String(active.version)) {
      throw new RequestError(409, 'STALE_LIBRARY', 'This release changed. Review the latest version.')
    }
    const catalog = readComponents(database, destination.id)
    if (fields.revision !== catalog.revision && fields.revision !== String(catalog.revision)) {
      throw new RequestError(409, 'STALE_COMPONENTS', 'Reload the destination before applying a release.')
    }
    let frame: string | undefined
    if (fields.operation === 'import') {
      const component = active.components.find(item => item.id === fields.component)
      if (!component || typeof fields.page !== 'string' || catalog.instances.length >= 100) {
        throw new RequestError(422, 'INVALID_LIBRARY_IMPORT', 'Choose an available component and destination page.')
      }
      frame = createFrameWithLayers(database, destination.id, fields.page, actor, component, '[]')
      catalog.instances.push({ frame, component: component.id, overrides: {}, library: { workspace: workspace.id, id: active.canvas, revision: active.version } })
    } else if (fields.operation === 'update' || fields.operation === 'override') {
      const applicable = catalog.instances.filter(item => item.library?.workspace === workspace.id && item.library.id === active.canvas &&
        (fields.operation === 'update' ? item.library.revision !== active.version : item.frame === fields.frame))
      for (const item of applicable) {
        const component = active.components.find(entry => entry.id === item.component)
        if (!component || !database.prepare('SELECT 1 FROM frames WHERE id = ? AND canvas_id = ?').get(item.frame, destination.id)) continue
        if (fields.operation === 'override') {
          if (fields.title !== '' && (typeof fields.title !== 'string' || !fields.title.trim() || fields.title.length > 120) ||
              fields.fill !== '' && (typeof fields.fill !== 'string' || !/^#[a-f0-9]{6}$/i.test(fields.fill))) {
            throw new RequestError(422, 'INVALID_LIBRARY_OVERRIDE', 'Enter a valid title and fill, or leave them blank to inherit.')
          }
          item.overrides = {
            ...(typeof fields.title === 'string' && fields.title ? { title: fields.title.trim() } : {}),
            ...(typeof fields.fill === 'string' && fields.fill ? { fill: fields.fill.toLowerCase() } : {}),
          }
        }
        applyComponent(database, destination, actor, item.frame, { ...component, ...item.overrides })
        item.library!.revision = active.version
      }
    } else throw new RequestError(422, 'INVALID_LIBRARY_ACTION', 'Choose a library action.')
    saveComponents(database, destination.id, catalog)
    database.exec('COMMIT')
    return { frame, revision: catalog.revision }
  } catch (error) {
    database.exec('ROLLBACK')
    throw error
  }
}
