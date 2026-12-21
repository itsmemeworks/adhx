import { and, desc, eq, sql } from 'drizzle-orm'
import { db, runInTransaction } from '@/lib/db'
import { bookmarks } from '@/lib/db/schema'
import { visibleSave, ownedSave } from '@/lib/people/savers'
import { copyVisibleSave } from '@/lib/bookmarks/copy-visible'
import { readPostModeration } from '@/lib/admin/moderation'
import { noteSaved } from '@/lib/semantic'
import { recordActivity, previewPath } from '@/lib/activity/record'
import { keptSrc } from '@/lib/keep/src'
import { grantDelivery, recipientFor } from './access'
import { notifyInbox } from './changes'
import { cleanNote } from '@/lib/people/note-text'

/** One tap from the player. Only a shared post is a source. Never convert a
 * private delivery into a copy of another person's private bookmark. An old
 * player or a second tab must not silently republish a pre-existing save. */
export function keepVisiblePost(
  viewer: string,
  platform: string,
  id: string,
  intent: { private: boolean; to?: string; message?: string },
) {
  const recipient = intent.to !== undefined ? recipientFor(viewer, intent.to) : null
  if (intent.to !== undefined && !recipient) return null
  const at = new Date().toISOString()
  const result = runInTransaction(() => {
    const moderation = readPostModeration(platform, id)
    if (!moderation.ok) throw moderation.error
    if (
      moderation.value ||
      db.get(sql`SELECT 1 FROM post_embeddings WHERE platform=${platform}
       AND post_id=${id} AND status='none' AND error IS NOT NULL`)
    )
      return null
    const key = and(eq(bookmarks.platform, platform), eq(bookmarks.id, id))
    const existing = db
      .select()
      .from(bookmarks)
      .where(and(key, ownedSave(viewer)))
      .get()
    if (existing && existing.isPrivate !== intent.private) return 'changed' as const
    const source =
      existing ??
      db
        .select()
        .from(bookmarks)
        .where(and(key, visibleSave()))
        .orderBy(desc(bookmarks.processedAt))
        .get()
    if (!source) return null
    if (!existing && !copyVisibleSave(viewer, source, intent.private, at, 'manual')) return null
    const sent = recipient
      ? grantDelivery(viewer, recipient, platform, id, cleanNote(intent.message ?? ''), at)
      : false
    return { source, already: !!existing, sent }
  })
  if (!result || result === 'changed') return result
  if (result.sent && recipient) notifyInbox(recipient)
  if (!result.already) {
    noteSaved([{ platform, postId: id }])
    if (!intent.private) {
      const { author, authorName, text, category } = result.source
      recordActivity({
        action: 'save',
        platform,
        bookmarkId: id,
        userId: viewer,
        author,
        authorName,
        text,
        contentType: category,
        thumbnailUrl: category === 'text' ? null : keptSrc(platform, id, 'poster', author),
        url: previewPath(platform, author, id, category),
        source: 'manual',
      })
    }
  }
  return { saved: true, private: intent.private, alreadySaved: result.already, sent: result.sent }
}
