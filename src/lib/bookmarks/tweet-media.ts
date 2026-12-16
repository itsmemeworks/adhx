import { and, eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { bookmarkMedia, type NewBookmarkMedia } from '@/lib/db/schema'

/**
 * Inside the winning tweet save transaction. A quoted copy may already have
 * its own media ids, different from X's media keys. A clip or photo occupies
 * the same numbered slot regardless of the id used to describe it. Keep the
 * existing file metadata and fill missing slots only.
 */
export function addTweetMedia(userId: string, id: string, media: NewBookmarkMedia[]) {
  if (!media.length) return
  const current = db
    .select({ type: bookmarkMedia.mediaType })
    .from(bookmarkMedia)
    .where(
      and(
        eq(bookmarkMedia.userId, userId),
        eq(bookmarkMedia.platform, 'twitter'),
        eq(bookmarkMedia.bookmarkId, id),
      ),
    )
    .all()
  const slots = { photo: 0, video: 0 }
  const kind = (type: string) => (type === 'photo' ? 'photo' : 'video')
  for (const row of current) slots[kind(row.type)]++
  for (const item of media) {
    const slot = kind(item.mediaType)
    if (slots[slot] > 0) {
      slots[slot]--
      continue
    }
    db.insert(bookmarkMedia)
      .values({ ...item, userId, platform: 'twitter', bookmarkId: id })
      .onConflictDoNothing()
      .run()
  }
}
