import { sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { keysToHits } from '@/lib/channels/channels'
import { postKeyWhere } from '@/lib/db/post-keys'
import { decodeCursor, encodeCursor, FEED_KINDS, type WhyReason } from '@/lib/feed/blend'
import type { BlendPage } from '@/lib/feed/blend-db'
import { visibleSave } from '@/lib/people/savers'
import { loadSearchItems } from '@/lib/semantic/items'
import { liveDelivery } from './access'

/** History is independent of read state. A play queue has one entry per
 * post, with every sender's own words, even for equal display names. */
export async function sentPage(
  viewer: string,
  opts: { limit: number; cursor?: string | null; query?: string; now?: number },
): Promise<BlendPage> {
  const cursor = decodeCursor(opts.cursor)
  const offset = cursor?.o ?? 0
  const now = opts.now ?? Date.now()
  const until = cursor ? Math.min(Number.parseInt(cursor.s, 36), now) : now
  const at = new Date(until).toISOString()
  const query = opts.query?.trim().slice(0, 120)
  const match = query
    ? sql`AND (
    instr(lower(coalesce(s.note,'')), lower(${query})) OR
    EXISTS (SELECT 1 FROM users sender WHERE sender.id = s.from_user_id AND
      instr(lower('@'||sender.username||' '||coalesce(sender.display_name,'')), lower(${query}))) OR
    EXISTS (SELECT 1 FROM bookmarks b WHERE b.platform=s.platform AND b.id=s.post_id
      AND (${visibleSave('b')} OR (s.direct=1 AND b.user_id=s.from_user_id AND coalesce(b.source,'')!='quoted'))
      AND instr(lower(b.author||' '||b.text), lower(${query})))
  )`
    : sql``
  const rows = db.all<{ platform: string; id: string; total: number }>(sql`
    SELECT s.platform, s.post_id AS id, count(*) OVER () AS total
    FROM post_sends s WHERE ${liveDelivery(viewer)} AND s.created_at <= ${at} ${match}
    GROUP BY s.platform,s.post_id ORDER BY max(s.created_at) DESC,s.platform,s.post_id
    LIMIT ${opts.limit} OFFSET ${offset}
  `)
  const items = await loadSearchItems(
    keysToHits(rows.map((r) => r.platform + ':' + r.id)),
    viewer,
    { deliveries: true },
  )
  const reasons = new Map<string, WhyReason[]>()
  if (rows.length) {
    const deliveries = db.all<{
      platform: string
      id: string
      username: string
      name: string | null
      note: string | null
      at: string
      direct: number
      position: number | null
    }>(sql`
      SELECT s.platform,s.post_id AS id,u.username,u.display_name AS name,s.note,s.created_at AS at,s.direct,s.welcome_position AS position
      FROM post_sends s JOIN users u ON u.id=s.from_user_id
      WHERE ${liveDelivery(viewer)} AND s.created_at <= ${at}
        AND ${postKeyWhere(sql`s.platform`, sql`s.post_id`, rows)}
      ORDER BY s.created_at DESC,u.username
    `)
    for (const row of deliveries) {
      const key = row.platform + ':' + row.id
      const list = reasons.get(key) ?? []
      const label = row.position
        ? ' picked this for you'
        : row.direct
          ? ' sent this privately'
          : ' sent you this'
      list.push({
        kind: 'sent',
        username: row.username,
        text: (row.name?.trim() || row.username) + label,
        at: Date.parse(row.at),
        ...(row.note ? { note: row.note } : {}),
        ...(row.direct ? { direct: true } : {}),
        ...(row.position ? { welcome: row.position } : {}),
      })
      reasons.set(key, list)
    }
  }
  const total = rows[0]?.total ?? 0
  const next = offset + rows.length
  return {
    items: items.flatMap(({ post }) => {
      const whyReasons = reasons.get(post.platform + ':' + post.id)
      return whyReasons?.length ? [{ ...post, whyReasons, why: whyReasons[0].text }] : []
    }),
    total,
    nextCursor: next < total ? encodeCursor({ s: until.toString(36), o: next }) : null,
    caughtUp: next >= total,
    nothingYet: !total,
    types: [...FEED_KINDS],
    waiting: {},
  }
}
