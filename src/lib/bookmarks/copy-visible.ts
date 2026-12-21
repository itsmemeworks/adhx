import { and, eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { bookmarks, bookmarkLinks, bookmarkMedia, type Bookmark } from '@/lib/db/schema'
import { visibleSave } from '@/lib/people/savers'

/** Inside a transaction. Copy a currently visible post, never someone else's
 * note, debug data, tags, summary or history. Files are already keyed by
 * platform and post, so there's no download or extra copy on disk. */
export function copyVisibleSave(
  userId: string,
  src: Bookmark,
  isPrivate: boolean,
  processedAt: string,
  source: 'manual' | 'channel_keep',
) {
  if (
    !db
      .select({ id: bookmarks.id })
      .from(bookmarks)
      .where(
        and(
          eq(bookmarks.userId, src.userId),
          eq(bookmarks.platform, src.platform),
          eq(bookmarks.id, src.id),
          visibleSave(),
        ),
      )
      .get()
  )
    return false
  const inserted = db
    .insert(bookmarks)
    .values({
      ...src,
      userId,
      source,
      isPrivate,
      processedAt,
      note: null,
      rawJson: null,
      summary: null,
    })
    .onConflictDoNothing()
    .run()
  if (!inserted.changes) return false
  const media = db
    .select()
    .from(bookmarkMedia)
    .where(
      and(
        eq(bookmarkMedia.userId, src.userId),
        eq(bookmarkMedia.platform, src.platform),
        eq(bookmarkMedia.bookmarkId, src.id),
      ),
    )
    .all()
  if (media.length) {
    db.insert(bookmarkMedia)
      .values(media.map((m) => ({ ...m, userId })))
      .onConflictDoNothing()
      .run()
  }
  const links = db
    .select()
    .from(bookmarkLinks)
    .where(
      and(
        eq(bookmarkLinks.userId, src.userId),
        eq(bookmarkLinks.platform, src.platform),
        eq(bookmarkLinks.bookmarkId, src.id),
      ),
    )
    .all()
  if (links.length) {
    db.insert(bookmarkLinks)
      .values(links.map(({ id: _id, ...l }) => ({ ...l, userId })))
      .onConflictDoNothing()
      .run()
  }
  return true
}
