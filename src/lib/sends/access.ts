import { sql, type SQL } from 'drizzle-orm'
import { db } from '@/lib/db'
import { ownedSave, visibleSave } from '@/lib/people/savers'

// These predicates are deliberately restricted to an addressed send (alias s).
// A delivery is never a save, a public contribution, or permission to discover
// the sender's other data through search, channels, reactions or presence.
export function liveDelivery(viewer: string | SQL) {
  return sql`s.to_user_id = ${viewer}
    AND EXISTS (SELECT 1 FROM users sender WHERE sender.id = s.from_user_id AND sender.approval = 'approved')
    AND NOT EXISTS (SELECT 1 FROM user_bans ban WHERE ban.user_id = s.from_user_id)
    AND NOT EXISTS (SELECT 1 FROM moderated_posts m
      WHERE m.platform = s.platform AND m.bookmark_id = s.post_id AND m.hidden = 1)
    AND NOT EXISTS (SELECT 1 FROM post_embeddings e WHERE e.platform = s.platform
      AND e.post_id = s.post_id AND e.status = 'none' AND e.error IS NOT NULL)
    AND EXISTS (SELECT 1 FROM bookmarks b WHERE b.platform = s.platform AND b.id = s.post_id
      AND ((s.direct = 1 AND b.user_id = s.from_user_id AND COALESCE(b.source,'') != 'quoted')
        OR (s.direct = 0 AND ${visibleSave('b')} AND (s.welcome_position IS NULL OR b.user_id=s.from_user_id))))`
}

/** Correlated with one exact owner copy. Never applied by ordinary search. */
export function deliveredCopy(viewer: string) {
  return sql`EXISTS (SELECT 1 FROM post_sends s WHERE s.direct = 1
    AND s.from_user_id = bookmarks.user_id AND s.platform = bookmarks.platform
    AND s.post_id = bookmarks.id AND ${liveDelivery(viewer)})`
}

export function hasDelivery(viewer: string, platform: string, id: string): boolean {
  if (!viewer) return false
  return !!db.get(sql`SELECT 1 FROM post_sends s WHERE s.platform = ${platform} AND s.post_id = ${id}
    AND s.direct = 1 AND ${liveDelivery(viewer)}
    AND EXISTS (SELECT 1 FROM users r WHERE r.id = s.to_user_id AND r.approval = 'approved'
      AND NOT EXISTS (SELECT 1 FROM user_bans ban WHERE ban.user_id = r.id)) LIMIT 1`)
}

/** Resolves once to an immutable account. Never deliver queued work by name. */
export function recipientFor(sender: string, username: unknown): string | null {
  if (typeof username !== 'string' || !/^[a-z0-9_]{1,40}$/i.test(username)) return null
  return (
    db.get<{ id: string }>(sql`SELECT id FROM users u WHERE username = ${username} COLLATE NOCASE
    AND id <> ${sender} AND approval = 'approved'
    AND NOT EXISTS (SELECT 1 FROM user_bans ub WHERE ub.user_id = u.id)`)?.id ?? null
  )
}

/** An explicit one-person grant for the post, never the owner's note. */
export function grantDelivery(
  sender: string,
  recipient: string,
  platform: string,
  id: string,
  note: string | null,
  at: string,
): boolean {
  if (sender === recipient) return false
  const result = db.run(sql`
    INSERT INTO post_sends(from_user_id,to_user_id,platform,post_id,note,created_at,direct)
    SELECT ${sender}, ${recipient}, ${platform}, ${id}, ${note}, ${at}, 1
    WHERE EXISTS (SELECT 1 FROM bookmarks b WHERE b.platform = ${platform}
      AND b.id = ${id} AND ${ownedSave(sender, 'b')})
    AND (SELECT COUNT(*) FROM users u WHERE u.id IN (${sender},${recipient}) AND u.approval = 'approved'
      AND NOT EXISTS (SELECT 1 FROM user_bans ban WHERE ban.user_id = u.id)) = 2
    AND NOT EXISTS (SELECT 1 FROM moderated_posts m WHERE m.platform = ${platform}
      AND m.bookmark_id = ${id} AND m.hidden = 1)
    AND NOT EXISTS (SELECT 1 FROM post_embeddings e WHERE e.platform = ${platform}
      AND e.post_id = ${id} AND e.status = 'none' AND e.error IS NOT NULL)
    ON CONFLICT (from_user_id,to_user_id,platform,post_id) DO UPDATE SET
      direct = 1, created_at = excluded.created_at, seen_at = NULL, note = excluded.note, welcome_position = NULL
      WHERE post_sends.direct = 0
  `)
  return result.changes > 0
}
