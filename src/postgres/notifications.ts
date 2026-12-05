import type { Sql, TransactionSql } from 'postgres'
import { RequestError } from '../http.js'
import type { SendDigest } from '../notifications.js'
import { getCanvas, lockCanvasRow } from './canvases.js'

export function createPostgresNotifications(pool: Sql, origin: URL, send?: SendDigest, now = Date.now,
  onFailure = () => console.error(JSON.stringify({ event: 'postgres_digest_delivery_uncertain' }))) {
  let busy = false
  return {
    async preference(actor: string, fields?: Record<string, unknown>) {
      if (fields && ![true, false, 'on', 'off'].includes(fields.enabled as boolean | string)) {
        throw new RequestError(422, 'INVALID_DIGEST_PREFERENCE', 'Choose whether to receive comment digests.')
      }
      return pool.begin(async sql => {
        if (fields) {
          const enabled = fields.enabled === true || fields.enabled === 'on'
          await sql`UPDATE designdesk.accounts SET comment_digest = ${enabled} WHERE id = ${actor}`
          if (!enabled) await sql`DELETE FROM designdesk.comment_notifications WHERE account_id = ${actor}`
        }
        const [account] = await sql<{ comment_digest: boolean }[]>`
          SELECT comment_digest FROM designdesk.accounts WHERE id = ${actor}`
        return { enabled: account?.comment_digest ?? false, configured: Boolean(send) }
      })
    },

    async enqueue(sql: TransactionSql, canvas: string, author: string, comment: number) {
      if (!send) return
      await sql`
        INSERT INTO designdesk.comment_notifications (canvas_id, account_id, comment_id, due_at)
        SELECT ${canvas}, a.id, ${comment}, ${now() + 300_000}
        FROM designdesk.accounts a WHERE a.comment_digest AND a.email_verified_at IS NOT NULL
          AND a.id <> ${author} AND a.id IN (
            SELECT owner_id FROM designdesk.canvases WHERE id = ${canvas}
            UNION SELECT account_id FROM designdesk.canvas_members WHERE canvas_id = ${canvas}
            UNION SELECT w.owner_id FROM designdesk.workspaces w JOIN designdesk.canvases c ON c.workspace_id = w.id WHERE c.id = ${canvas}
            UNION SELECT w.account_id FROM designdesk.workspace_members w JOIN designdesk.canvases c ON c.workspace_id = w.workspace_id WHERE c.id = ${canvas}
          ) ORDER BY a.id FOR SHARE OF a
        ON CONFLICT DO NOTHING`
    },

    async seen(sql: TransactionSql, actor: string, canvas: string) {
      await sql`DELETE FROM designdesk.comment_notifications WHERE account_id = ${actor} AND canvas_id = ${canvas}`
    },

    async flush() {
      if (!send || busy) return
      busy = true
      try {
        const due = await pool<{ canvas_id: string, account_id: string }[]>`
          SELECT canvas_id, account_id FROM designdesk.comment_notifications WHERE due_at <= ${now()}
          GROUP BY canvas_id, account_id ORDER BY min(due_at), canvas_id, account_id LIMIT 10`
        for (const { canvas_id: canvas, account_id: actor } of due) {
          const delivery = await pool.begin(async sql => {
            await lockCanvasRow(sql, canvas)
            const [recipient] = await sql<{ email: string }[]>`
              SELECT email FROM designdesk.accounts WHERE id = ${actor} AND email_verified_at IS NOT NULL AND comment_digest
              FOR SHARE`
            if (!(await sql`SELECT 1 FROM designdesk.comment_notifications
              WHERE canvas_id = ${canvas} AND account_id = ${actor} AND due_at <= ${now()} LIMIT 1`).length) return
            // Claim the group before dispatch. An uncertain relay outcome is never replayed.
            const claimed = await sql`DELETE FROM designdesk.comment_notifications
              WHERE canvas_id = ${canvas} AND account_id = ${actor}`
            if (!recipient || !claimed.count) return
            try {
              await getCanvas(sql, actor, canvas)
            } catch (error) {
              if (error instanceof RequestError && error.status === 404) return
              throw error
            }
            return { ...recipient, count: claimed.count }
          })
          if (!delivery) continue
          try {
            await send(delivery.email, new URL('/canvas/' + canvas + '#comments', origin), delivery.count)
          } catch {
            onFailure()
          }
        }
      } finally {
        busy = false
      }
    },
  }
}
