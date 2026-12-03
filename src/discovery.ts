import type { DatabaseSync } from 'node:sqlite'
import type { Workspace } from './workspaces.js'

export type DiscoveryView = {
  query: string
  ownership: 'all' | 'owned' | 'shared'
  workspace: string
  sort: 'recent' | 'title'
  layout: 'grid' | 'list'
  workspaceUnavailable: boolean
}

export function readDiscovery(params: URLSearchParams, teams: Workspace[], preferences?: Pick<DiscoveryView, 'sort' | 'layout'>): DiscoveryView {
  const ownership = params.get('ownership')
  const requested = params.get('workspace') ?? 'all'
  const available = requested === 'all' || requested === 'personal' || teams.some(team => team.id === requested)
  const sort = params.get('sort')
  const layout = params.get('layout')
  return {
    query: (params.get('q') ?? '').trim(),
    ownership: ownership === 'owned' || ownership === 'shared' ? ownership : 'all',
    workspace: available ? requested : 'all',
    workspaceUnavailable: !available,
    sort: sort === 'title' || sort === 'recent' ? sort : preferences?.sort ?? 'recent',
    layout: layout === 'grid' || layout === 'list' ? layout : preferences?.layout ?? 'grid',
  }
}

export function discoveryPreferences(database: DatabaseSync, accountId: string) {
  return database.prepare('SELECT sort, layout FROM discovery_preferences WHERE account_id = ?')
    .get(accountId) as Pick<DiscoveryView, 'sort' | 'layout'> | undefined
}

export function saveDiscoveryPreferences(database: DatabaseSync, accountId: string, view: DiscoveryView) {
  database.prepare(`
    INSERT INTO discovery_preferences VALUES (?, ?, ?)
    ON CONFLICT(account_id) DO UPDATE SET sort = excluded.sort, layout = excluded.layout
  `).run(accountId, view.sort, view.layout)
}
