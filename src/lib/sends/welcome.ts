import { sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { keptSrc, sizedSrc } from '@/lib/keep/src'
import { cleanNote } from '@/lib/people/note-text'
import { visibleSave } from '@/lib/people/savers'
import { validPost } from './sends'

export type WelcomePick = { platform: string; id: string; note?: string | null }
export type WelcomeOption = {
  platform: string
  id: string
  author: string
  text: string
  poster: string
}

// Only the inviter's own, currently shared, playable saves are pickable.
// Repeat the predicate on admission, including for long-lived group links.
function eligible(sender: string) {
  return sql`b.user_id=${sender} AND ${visibleSave('b')}
    AND EXISTS (SELECT 1 FROM users u WHERE u.id=b.user_id AND u.approval='approved')
    AND EXISTS (SELECT 1 FROM bookmark_media v WHERE v.user_id=b.user_id AND v.platform=b.platform
      AND v.bookmark_id=b.id AND v.media_type IN ('video','animated_gif'))
    AND NOT EXISTS (SELECT 1 FROM keep_jobs k WHERE k.platform=b.platform AND k.post_id=b.id AND k.status='unavailable')
    AND NOT EXISTS (SELECT 1 FROM moderated_posts m WHERE m.platform=b.platform AND m.bookmark_id=b.id AND m.hidden=1)
    AND NOT EXISTS (SELECT 1 FROM post_embeddings e WHERE e.platform=b.platform AND e.post_id=b.id AND e.status='none' AND e.error IS NOT NULL)`
}

export function welcomeOptions(sender: string, q: string): WelcomeOption[] {
  const query = q.trim().slice(0, 120)
  return db
    .all<Omit<WelcomeOption, 'poster'>>(
      sql`
    SELECT b.id,b.platform,b.author,substr(b.text,1,140) AS text FROM bookmarks b
    WHERE ${eligible(sender)}
      ${query ? sql`AND instr(lower(b.author||' '||b.text),lower(${query}))` : sql``}
    ORDER BY b.processed_at DESC,b.id,b.platform LIMIT 24
  `,
    )
    .map((row) => ({
      ...row,
      poster: sizedSrc(keptSrc(row.platform, row.id, 'poster', row.author), 160),
    }))
}

function cleanPicks(value: unknown): WelcomePick[] | null {
  if (!Array.isArray(value) || value.length > 3) return null
  const picks: WelcomePick[] = []
  for (const v of value) {
    if (
      !validPost(v?.platform, v?.id) ||
      (v.note != null && (typeof v.note !== 'string' || v.note.length > 4096)) ||
      picks.some((p) => p.id === v.id && p.platform === v.platform)
    )
      return null
    picks.push({ platform: v.platform, id: v.id, note: v.note ? cleanNote(v.note) : null })
  }
  return picks
}

export function validatePicks(sender: string, value: unknown): WelcomePick[] | null {
  const picks = cleanPicks(value)
  if (
    !picks ||
    !picks.every((p) =>
      db.get(sql`SELECT 1 FROM bookmarks b
    WHERE b.platform=${p.platform} AND b.id=${p.id} AND ${eligible(sender)}`),
    )
  )
    return null
  return picks
}

/** Called in the transaction that admits a new member. Do not put notes,
 * selected posts or internal identifiers on the public invite or audit log. */
export function welcomeMember(
  inviteId: string,
  recipient: string,
  now: number,
  override?: { sender: string; picks: WelcomePick[] },
) {
  const invite = db.get<{ sender: string; picks: string | null }>(sql`
    SELECT i.created_by AS sender,coalesce(parent.welcome_picks, i.welcome_picks) AS picks
    FROM invites i LEFT JOIN invites parent ON parent.id=i.group_id AND parent.created_by=i.created_by
    WHERE i.id=${inviteId} AND i.used_by=${recipient}
  `)
  if (!invite) return
  const sender = override?.sender ?? invite.sender
  let picks = override?.picks
  if (!picks && invite.picks) {
    try {
      picks = cleanPicks(JSON.parse(invite.picks)) ?? []
    } catch {
      return
    }
  }
  if (!picks?.length || sender === recipient) return
  let position = 1
  for (const pick of picks) {
    const result = db.run(sql`
      INSERT INTO post_sends (from_user_id,to_user_id,platform,post_id,note,created_at,welcome_position)
      SELECT b.user_id,${recipient},b.platform,b.id,${pick.note ?? null},${new Date(now).toISOString()},${position}
      FROM bookmarks b WHERE b.platform=${pick.platform} AND b.id=${pick.id} AND ${eligible(sender)}
      AND EXISTS (SELECT 1 FROM users r WHERE r.id=${recipient} AND r.approval='approved'
        AND NOT EXISTS (SELECT 1 FROM user_bans ub WHERE ub.user_id=r.id))
      ON CONFLICT(from_user_id,to_user_id,platform,post_id) DO NOTHING
    `)
    position += result.changes
  }
}
