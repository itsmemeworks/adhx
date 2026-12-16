import { NextResponse } from 'next/server'
import { db, runInTransaction } from '@/lib/db'
import { bookmarks, bookmarkMedia, type NewBookmarkLink } from '@/lib/db/schema'
import { addTweetMedia } from '@/lib/bookmarks/tweet-media'
import { upsertBookmarkLinks } from '@/lib/db/bookmark-link-merge'
import { eq, and } from 'drizzle-orm'
import { metrics, captureException } from '@/lib/sentry'
import { parseTweetUrl, determineCategory } from '@/lib/tweets/processor'
import {
  extractUrlsFromFacets,
  fetchTweetResult,
  type FxTwitterResponse,
} from '@/lib/media/fxembed'
import { hasYtdlpCookies } from '@/lib/keep/config'
import { ytdlpInfo } from '@/lib/keep/ytdlp'
import { fetchOgMetadata } from '@/lib/utils/og-fetch'
import { normalizeEntityMap } from '@/lib/utils/article-text'
import { recordActivity, previewPath } from '@/lib/activity/record'
import { noteSaved } from '@/lib/semantic'
import { cancelledSave, type SaveGuard } from './save-guard'
import { applyRepeatSave, newSavePrivate, withPrivateDefault, type SaveOptions } from './privacy'
import { newSaveNote } from './note'

/**
 * Save a tweet by its URL for `userId` (POST /api/tweets/add, and the X branch
 * of /api/bookmarks/add and /api/app/save). Answers as the route does.
 * `options.private` saves it just for the user (no pulse); on a repeat save
 * it updates the flag.
 */
export async function addTweet(
  userId: string,
  url: unknown,
  source: string = 'manual',
  canSave: SaveGuard = () => true,
  rawOptions: SaveOptions = {},
): Promise<NextResponse> {
  // Without `private`, a new save follows the owner's "Just for me by default".
  const options = withPrivateDefault(userId, rawOptions)
  try {
    if (!canSave()) return cancelledSave()
    if (!url || typeof url !== 'string') {
      return NextResponse.json({ error: 'URL is required' }, { status: 400 })
    }

    // Parse the URL
    const parsed = parseTweetUrl(url)
    if (!parsed) {
      return NextResponse.json(
        {
          error:
            'Invalid tweet URL. Supported formats: twitter.com/user/status/123, x.com/user/status/123',
        },
        { status: 400 },
      )
    }

    // Check for duplicate (composite key: userId + platform + tweetId — this
    // endpoint is twitter-only, so filter explicitly to avoid colliding with a
    // numerically-identical id saved from another platform)
    const key = and(
      eq(bookmarks.userId, userId),
      eq(bookmarks.platform, 'twitter'),
      eq(bookmarks.id, parsed.tweetId),
    )
    const readSave = () => db.select().from(bookmarks).where(key).get()
    const existing = readSave()
    const firstSave = {
      source,
      isPrivate: newSavePrivate(options),
      note: newSaveNote(options),
    }
    if (existing) {
      // Already saved — but the user still acted on it (re-added), so surface it
      // in the Latest pulse. Without this, re-adding a saved tweet is invisible
      // to Trending/Latest (the "missed loop"). De-duped within 60s. Pull the
      // thumbnail from stored media so a saved photo/video tweet still reads
      // rich (getTrendingItems also derives type/cover from the bookmark).
      if (!canSave()) return cancelledSave()
      // A quote stored alongside its parent has never been saved in its
      // own right. Promote only that placeholder, respecting today's defaults.
      const adopted =
        existing.source === 'quoted'
          ? db
              .update(bookmarks)
              .set({ ...firstSave, processedAt: new Date().toISOString() })
              .where(and(key, eq(bookmarks.source, 'quoted')))
              .returning()
              .get()
          : undefined
      const dup =
        adopted ?? applyRepeatSave(existing.source === 'quoted' ? readSave() : existing, options)
      if (!dup) return cancelledSave()
      if (adopted) {
        metrics.bookmarkAdded(source as 'manual' | 'url_prefix' | 'pwa_share' | 'phone_app')
        noteSaved([{ platform: 'twitter', postId: parsed.tweetId }])
      }
      const [firstMedia] = await db
        .select({ previewUrl: bookmarkMedia.previewUrl, originalUrl: bookmarkMedia.originalUrl })
        .from(bookmarkMedia)
        .where(
          and(
            eq(bookmarkMedia.userId, userId),
            eq(bookmarkMedia.platform, 'twitter'),
            eq(bookmarkMedia.bookmarkId, parsed.tweetId),
          ),
        )
        .limit(1)
      if (!canSave()) return cancelledSave()
      // A private save never shows in the pulse.
      if (!dup.isPrivate)
        recordActivity({
          action: 'save',
          platform: 'twitter',
          bookmarkId: parsed.tweetId,
          author: dup.author,
          authorName: dup.authorName,
          text: dup.text || null,
          thumbnailUrl: firstMedia?.previewUrl || firstMedia?.originalUrl || null,
          contentType: dup.category,
          url: previewPath('twitter', dup.author, parsed.tweetId),
          userId,
          source: source as 'manual' | 'url_prefix' | 'pwa_share',
        })
      return NextResponse.json(
        {
          success: !!adopted,
          isDuplicate: !adopted,
          message: adopted
            ? 'Tweet added successfully!'
            : 'This tweet is already in your bookmarks',
          bookmark: dup,
        },
        { status: 200 },
      )
    }

    // Fetch tweet data from fxtwitter, or yt-dlp when fxtwitter can't read it:
    // it was down, or the server has cookies that may see a protected account.
    const fx = await fetchTweetResult(parsed.author, parsed.tweetId)
    const tweet =
      fx.ok && fx.data.tweet
        ? fx.data.tweet
        : !fx.ok && (!fx.gone || hasYtdlpCookies())
          ? await tweetFromYtdlp(parsed.author, parsed.tweetId)
          : null
    if (!tweet && !fx.ok && fx.gone) {
      // Deleted, private or suspended: saying so beats a "try again" that never works.
      return NextResponse.json(
        { error: 'This tweet is no longer available. It may be private or deleted.' },
        { status: 404 },
      )
    }
    if (!tweet) {
      return NextResponse.json({ error: 'Failed to fetch tweet data' }, { status: 500 })
    }

    // Determine category based on content
    const category = determineCategory(tweet)

    // Extract article preview data if available
    // Note: thumbnail_url is often null, use cover_media.media_info.original_img_url instead
    // Note: url is often null, construct it ourselves with /article/ path for proper detection
    // Note: description is often null, use preview_text instead
    const authorUsername = tweet.author?.screen_name || parsed.author
    const articlePreview = tweet.article
      ? {
          title: tweet.article.title,
          description: tweet.article.preview_text || null,
          imageUrl: tweet.article.cover_media?.media_info?.original_img_url || null,
          url: `https://x.com/${authorUsername}/article/${parsed.tweetId}`,
          domain: 'x.com',
        }
      : null

    // Create bookmark
    const now = new Date().toISOString()

    // Process quote tweet if present (FxTwitter includes quote data in tweet.quote)
    let isQuote = false
    let quoteContext: string | null = null
    let quotedTweetId: string | null = null
    let shouldInsertQuotedTweet = false
    let quotedAuthor = 'unknown'
    let quotedCategory = 'text'

    if (tweet.quote) {
      isQuote = true
      quotedTweetId = tweet.quote.id

      // Build quoteContext JSON for display
      quoteContext = JSON.stringify({
        tweetId: tweet.quote.id,
        author: tweet.quote.author?.screen_name,
        authorName: tweet.quote.author?.name,
        authorProfileImageUrl: tweet.quote.author?.avatar_url,
        text: tweet.quote.text,
        media: tweet.quote.media
          ? {
              photos: tweet.quote.media.photos,
              videos: tweet.quote.media.videos,
            }
          : null,
        article: tweet.quote.article
          ? {
              url: `https://x.com/${tweet.quote.author?.screen_name}/article/${tweet.quote.id}`,
              title: tweet.quote.article.title,
              description: tweet.quote.article.preview_text,
              imageUrl: tweet.quote.article.cover_media?.media_info?.original_img_url,
            }
          : null,
        external: tweet.quote.external || null,
        createdAt: tweet.quote.created_at,
      })

      // Also save the quoted tweet as a separate bookmark if it doesn't exist.
      // Filter by platform ('twitter' — quotes always reference a tweet) to
      // avoid colliding with a numerically-identical id on another platform.
      const [existingQuotedTweet] = await db
        .select({ id: bookmarks.id })
        .from(bookmarks)
        .where(
          and(
            eq(bookmarks.userId, userId),
            eq(bookmarks.platform, 'twitter'),
            eq(bookmarks.id, tweet.quote.id),
          ),
        )
        .limit(1)

      shouldInsertQuotedTweet = !existingQuotedTweet
      if (shouldInsertQuotedTweet) {
        quotedAuthor = tweet.quote.author?.screen_name || 'unknown'

        // Determine category for quoted tweet
        if (tweet.quote.article) {
          quotedCategory = 'article'
        } else if (tweet.quote.media?.videos?.length) {
          quotedCategory = 'video'
        } else if (tweet.quote.media?.photos?.length) {
          quotedCategory = 'photo'
        }
      }
    }

    // Pre-fetch OG metadata for facet-extracted links — an external async
    // call, so it must happen before the synchronous transaction below.
    const directUrls =
      tweet.urls && Array.isArray(tweet.urls) && tweet.urls.length > 0 ? tweet.urls : null
    const facetLinksWithOg: Array<{
      link: ReturnType<typeof extractUrlsFromFacets>[number]
      og: Awaited<ReturnType<typeof fetchOgMetadata>>
    }> = []
    if (!directUrls && !tweet.article) {
      // Fallback: extract URLs from raw_text.facets when tweet.urls is missing
      const facetUrls = extractUrlsFromFacets(tweet)
      for (const link of facetUrls) {
        // Fetch OG metadata for rich link previews in the feed
        const og = await fetchOgMetadata(link.expanded_url)
        facetLinksWithOg.push({ link, og })
      }
    }

    // Build X Article contentJson ahead of the transaction — pure JSON
    // transformation, no I/O.
    let articleContentJson: string | null = null
    if (tweet.article?.content) {
      const entityMap = normalizeEntityMap(tweet.article.content.entityMap)

      // Build mediaEntities mapping from media_entities array
      const mediaEntities = tweet.article.media_entities?.reduce(
        (
          acc: Record<string, { url: string; width?: number; height?: number }>,
          entity: {
            media_id: string
            media_info?: {
              original_img_url?: string
              original_img_width?: number
              original_img_height?: number
            }
          },
        ) => {
          if (entity.media_id && entity.media_info?.original_img_url) {
            acc[entity.media_id] = {
              url: entity.media_info.original_img_url,
              width: entity.media_info.original_img_width,
              height: entity.media_info.original_img_height,
            }
          }
          return acc
        },
        {},
      )

      articleContentJson = JSON.stringify({
        blocks: tweet.article.content.blocks,
        entityMap,
        mediaEntities,
      })
    }

    const quotedTweetData = tweet.quote
    const linkCandidates: NewBookmarkLink[] = []

    if (tweet.article && articlePreview) {
      linkCandidates.push({
        userId,
        platform: 'twitter',
        bookmarkId: parsed.tweetId,
        expandedUrl: articlePreview.url,
        domain: 'x.com',
        linkType: 'article',
        previewTitle: articlePreview.title,
        previewDescription: articlePreview.description,
        previewImageUrl: articlePreview.imageUrl,
        contentJson: articleContentJson,
      })
    }

    if (directUrls) {
      for (const link of directUrls) {
        linkCandidates.push({
          userId,
          platform: 'twitter',
          bookmarkId: parsed.tweetId,
          originalUrl: link.url,
          expandedUrl: link.expanded_url || link.url,
          domain: link.domain || null,
        })
      }
    } else if (!tweet.article) {
      for (const { link, og } of facetLinksWithOg) {
        linkCandidates.push({
          userId,
          platform: 'twitter',
          bookmarkId: parsed.tweetId,
          originalUrl: link.url,
          expandedUrl: link.expanded_url,
          domain: link.domain || null,
          previewTitle: og?.title || null,
          previewDescription: og?.description || null,
          previewImageUrl: og?.image || null,
        })
      }
    }

    // All multi-table writes happen atomically: main bookmark + its media +
    // links, plus (optionally) the quoted tweet + its media.
    const inserted = runInTransaction(() => {
      if (!canSave()) return null
      const bookmarkInsert = db
        .insert(bookmarks)
        .values({
          id: parsed.tweetId,
          userId,
          author: tweet.author?.screen_name || parsed.author,
          authorName: tweet.author?.name || null,
          authorProfileImageUrl: tweet.author?.avatar_url || null,
          text: tweet.text || '',
          tweetUrl: `https://twitter.com/${parsed.author}/status/${parsed.tweetId}`,
          createdAt: tweet.created_at ? new Date(tweet.created_at).toISOString() : now,
          processedAt: now,
          category,
          ...firstSave,
          isQuote,
          quoteContext,
          quotedTweetId,
        })
        // A concurrent parent may have brought a quote in during the fetch.
        .onConflictDoUpdate({
          target: [bookmarks.userId, bookmarks.platform, bookmarks.id],
          set: { ...firstSave, processedAt: now, isQuote, quoteContext, quotedTweetId },
          setWhere: eq(bookmarks.source, 'quoted'),
        })
        .run()
      const inserted = bookmarkInsert.changes > 0

      if (inserted) {
        if (quotedTweetData && shouldInsertQuotedTweet) {
          const context = db
            .insert(bookmarks)
            .values({
              id: quotedTweetData.id,
              userId,
              author: quotedAuthor,
              authorName: quotedTweetData.author?.name || null,
              authorProfileImageUrl: quotedTweetData.author?.avatar_url || null,
              text: quotedTweetData.text || '',
              tweetUrl: `https://x.com/${quotedAuthor}/status/${quotedTweetData.id}`,
              createdAt: quotedTweetData.created_at
                ? new Date(quotedTweetData.created_at).toISOString()
                : now,
              processedAt: now,
              category: quotedCategory,
              source: 'quoted',
            })
            .onConflictDoNothing()
            .run()

          if (context.changes > 0) {
            for (const [i, photo] of (quotedTweetData.media?.photos || []).entries()) {
              db.insert(bookmarkMedia)
                .values({
                  id: `${quotedTweetData.id}_photo_${i}`,
                  userId,
                  bookmarkId: quotedTweetData.id,
                  mediaType: 'photo',
                  originalUrl: photo.url,
                  width: photo.width,
                  height: photo.height,
                })
                .onConflictDoNothing()
                .run()
            }
            for (const [i, video] of (quotedTweetData.media?.videos || []).entries()) {
              db.insert(bookmarkMedia)
                .values({
                  id: `${quotedTweetData.id}_video_${i}`,
                  userId,
                  bookmarkId: quotedTweetData.id,
                  mediaType: 'video',
                  originalUrl: video.url,
                  previewUrl: video.thumbnail_url,
                  width: video.width,
                  height: video.height,
                })
                .onConflictDoNothing()
                .run()
            }
          }
        }

        addTweetMedia(
          userId,
          parsed.tweetId,
          (tweet.media?.all ?? []).map((media, i) => ({
            id: `${parsed.tweetId}_${i}`,
            userId,
            bookmarkId: parsed.tweetId,
            mediaType: media.type || 'photo',
            originalUrl: media.url || '',
            previewUrl: media.thumbnail_url || media.url || '',
            width: media.width || null,
            height: media.height || null,
          })),
        )
      }

      // Link enrichment is merge-safe and remains additive when another
      // request inserted the parent between the early check and this write.
      upsertBookmarkLinks(linkCandidates)
      return inserted
    })

    if (inserted === null) return cancelledSave()
    // Fetch the created bookmark
    const newBookmark = readSave()

    if (!inserted) {
      return NextResponse.json(
        {
          success: false,
          isDuplicate: true,
          message: 'This tweet is already in your bookmarks',
          bookmark: applyRepeatSave(newBookmark, options),
        },
        { status: 200 },
      )
    }

    // Track bookmark addition with source
    metrics.bookmarkAdded(source as 'manual' | 'url_prefix')
    noteSaved([{ platform: 'twitter', postId: parsed.tweetId }])

    // Push to the public activity pulse (anonymous, server-resolved content).
    const saveAuthor = tweet.author?.screen_name || parsed.author
    if (!newSavePrivate(options))
      recordActivity({
        action: 'save',
        platform: 'twitter',
        bookmarkId: parsed.tweetId,
        author: saveAuthor,
        authorName: tweet.author?.name || null,
        text: tweet.text || null,
        // Real media only — no avatar fallback, so text tweets stay "text".
        thumbnailUrl: tweet.media?.all?.[0]?.thumbnail_url || tweet.media?.all?.[0]?.url || null,
        url: previewPath('twitter', saveAuthor, parsed.tweetId),
        userId,
        source: source as 'manual' | 'url_prefix' | 'pwa_share',
      })

    return NextResponse.json({
      success: true,
      isDuplicate: false,
      bookmark: newBookmark,
      message: 'Tweet added successfully!',
    })
  } catch (error) {
    console.error('Failed to add tweet:', error)
    captureException(error, { endpoint: '/api/tweets/add' })
    const message = error instanceof Error ? error.message : 'Failed to add tweet'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}

type FxTweet = NonNullable<FxTwitterResponse['tweet']>

/** How long a save waits for yt-dlp to describe a post fxtwitter couldn't. */
const TWEET_YTDLP_WAIT_MS = 8_000

/**
 * A post fxtwitter couldn't read, as yt-dlp describes it: its words, who
 * posted it and when. yt-dlp only knows posts with a video; the video itself
 * is added when it's kept (the keep worker falls back to yt-dlp too).
 */
async function tweetFromYtdlp(author: string, id: string): Promise<FxTweet | null> {
  const info = await ytdlpInfo(`https://x.com/${author}/status/${id}`, {
    timeoutMs: TWEET_YTDLP_WAIT_MS,
  }).catch(() => null)
  if (!info) return null
  const handle = info.uploader_id || author
  return {
    id,
    url: `https://x.com/${handle}/status/${id}`,
    text: info.description || '',
    author: { id: '', name: info.uploader || handle, screen_name: handle, avatar_url: '' },
    created_at: info.timestamp ? new Date(info.timestamp * 1000).toISOString() : '',
    replies: 0,
    retweets: 0,
    likes: 0,
  }
}
