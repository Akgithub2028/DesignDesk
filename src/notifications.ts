import type { DatabaseSync } from 'node:sqlite'

export type SendDigest = (recipient: string, link: URL, total: number) => Promise<void>

export function createNotifications(database: DatabaseSync, canRead: (actor: string, canvas: string) => boolean,
  origin: URL, send?: SendDigest, now = Date.now,
  onDeliveryFailure = () => console.error(JSON.stringify({ event: 'comment_digest_delivery_uncertain' }))) {
  let busy = false
  return {
    enabled(actor: string) {
      return database.prepare('SELECT comment_digest FROM accounts WHERE id = ?').get(actor)?.comment_digest === 1
    },
    setEnabled(actor: string, enabled: boolean) {
      database.prepare('UPDATE accounts SET comment_digest = ? WHERE id = ?').run(Number(enabled), actor)
      if (!enabled) database.prepare('DELETE FROM comment_notifications WHERE account_id = ?').run(actor)
    },
    seen(actor: string, canvas: string) {
      database.prepare('DELETE FROM comment_notifications WHERE account_id = ? AND canvas_id = ?').run(actor, canvas)
    },
    enqueue(canvas: string, author: string, comment: number) {
      if (!send) return
      database.prepare(`
        INSERT OR IGNORE INTO comment_notifications (canvas_id, account_id, comment_id, due_at)
        SELECT ?, a.id, ?, ? FROM accounts a WHERE a.comment_digest = 1 AND a.email_verified_at IS NOT NULL
          AND a.id <> ? AND a.id IN (
            SELECT owner_id FROM canvases WHERE id = ?
            UNION SELECT account_id FROM canvas_members WHERE canvas_id = ?
            UNION SELECT w.owner_id FROM workspaces w JOIN canvases c ON c.workspace_id = w.id WHERE c.id = ?
            UNION SELECT w.account_id FROM workspace_members w JOIN canvases c ON c.workspace_id = w.workspace_id WHERE c.id = ?
          )
      `).run(canvas, comment, now() + 300_000, author, canvas, canvas, canvas, canvas)
    },
    async flush() {
      if (!send || busy) return
      busy = true
      try {
        const due = database.prepare(`
          SELECT canvas_id, account_id FROM comment_notifications WHERE due_at <= ?
          GROUP BY canvas_id, account_id ORDER BY min(due_at) LIMIT 10
        `).all(now()) as { canvas_id: string, account_id: string }[]
        for (const { canvas_id: canvas, account_id: actor } of due) {
          const recipient = database.prepare(`
            SELECT email FROM accounts WHERE id = ? AND email_verified_at IS NOT NULL AND comment_digest = 1
          `).get(actor)
          const eligible = recipient && canRead(actor, canvas)
          // Claim before dispatch. An uncertain relay outcome is never retried automatically.
          const claimed = database.prepare('DELETE FROM comment_notifications WHERE canvas_id = ? AND account_id = ?').run(canvas, actor)
          if (!eligible || !claimed.changes) continue
          try {
            await send(String(recipient.email), new URL('/canvas/' + canvas + '#comments', origin), Number(claimed.changes))
          } catch {
            onDeliveryFailure()
          }
        }
      } finally {
        busy = false
      }
    },
  }
}
