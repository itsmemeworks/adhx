import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { syncLogs, bookmarks } from '@/lib/db/schema'
import { eq, desc, and, count, sql } from 'drizzle-orm'
import { autoSyncEveryMinutes } from '@/lib/sync/config'
import { withAuth } from '@/lib/api/with-auth'

// GET /api/sync/history - Last 5 completed syncs + bookmark counts.
// Feeds the Settings "Sync history" card and the "Last sync … synced from X" line.
// X's bookmarks API does not expose a total (it returns at most ~800 recent
// items), so `xSynced` / `xOnAdhx` are what we actually hold — not X's own pile.
export const GET = withAuth(async (_request, userId) => {
  const [syncs, [totals]] = await Promise.all([
    db
      .select({
        id: syncLogs.id,
        startedAt: syncLogs.startedAt,
        completedAt: syncLogs.completedAt,
        status: syncLogs.status,
        newBookmarks: syncLogs.newBookmarks,
        totalFetched: syncLogs.totalFetched,
        triggerType: syncLogs.triggerType,
      })
      .from(syncLogs)
      .where(and(eq(syncLogs.userId, userId), eq(syncLogs.status, 'completed')))
      .orderBy(desc(syncLogs.completedAt))
      .limit(5),
    // A quoted post supports its parent. It isn't another bookmark.
    db
      .select({
        totalBookmarks: count(),
        xOnAdhx: sql<number>`count(*) FILTER (WHERE ${bookmarks.platform} = 'twitter')`,
        xSynced: sql<number>`count(*) FILTER (WHERE ${bookmarks.platform} = 'twitter' AND ${bookmarks.source} = 'sync')`,
      })
      .from(bookmarks)
      .where(and(eq(bookmarks.userId, userId), sql`coalesce(${bookmarks.source}, '') != 'quoted'`)),
  ])
  const lastSyncAt = syncs[0]?.completedAt ?? null
  return NextResponse.json({
    syncs,
    lastSyncAt,
    ...totals,
    autoEveryMinutes: autoSyncEveryMinutes(),
  })
})
