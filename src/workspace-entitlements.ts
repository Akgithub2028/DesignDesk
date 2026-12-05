import type { DatabaseSync } from 'node:sqlite'
import { RequestError } from './http.js'

export const billableStates = ['active', 'trialing', 'past_due'] as const

export function occupiedSeats(database: DatabaseSync, workspace: string) {
  return Number(database.prepare(`
    SELECT 1 + (SELECT count(*) FROM workspace_members WHERE workspace_id = ?)
             + (SELECT count(*) FROM workspace_invitations WHERE workspace_id = ?) AS seats
  `).get(workspace, workspace)?.seats)
}

export function requireWorkspaceGrowth(database: DatabaseSync, workspace: string, addedSeats = 0) {
  const billing = database.prepare('SELECT state, seats FROM workspace_billing WHERE workspace_id = ? AND subscription IS NOT NULL')
    .get(workspace) as { state: string, seats: number } | undefined
  if (!billing) return
  if (!billableStates.some(state => state === billing.state)) {
    throw new RequestError(409, 'WORKSPACE_PLAN_INACTIVE', 'Renew the workspace plan before adding people or canvases.')
  }
  if (addedSeats && occupiedSeats(database, workspace) + addedSeats > billing.seats) {
    throw new RequestError(409, 'WORKSPACE_SEATS_FULL', 'Increase the workspace seat count or free a seat first.')
  }
}


export function requireWorkspaceBillingClosed(database: DatabaseSync, workspace: string) {
  const open = database.prepare(`
    SELECT 1 FROM workspace_billing WHERE workspace_id = ?
      AND (checkout_key IS NOT NULL OR (subscription IS NOT NULL AND state NOT IN ('canceled', 'incomplete_expired')))
  `).get(workspace)
  if (open) throw new RequestError(409, 'WORKSPACE_BILLING_OPEN', 'Resolve the workspace checkout and cancel its subscription before deletion.')
}
