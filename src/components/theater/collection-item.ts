import { keptSrc } from '@/lib/keep/src'
/**
 * Converts Saved (`FeedItem`) rows into `TheaterItem`s so TheaterShell
 * can reuse the read-only theater stage components
 * (`StageText`/`StageArticle`/`StageInstagram`) without those
 * components needing to know anything about the richer `FeedItem` shape.
 *
 * `TheaterItem` (== `TrendingItem`) is deliberately narrower than `FeedItem` —
 * it has no `media[]`. Quote cards go through `TheaterItem.quote` (mapped from
 * `quotedTweet` / `quoteContext`). The stage still keeps the original
 * `FeedItem` for video playback fidelity.
 */

import type { FeedItem, LinkItem } from '@/components/feed/types'
import { feedItemType } from '@/components/feed/feedItemMeta'
import { quoteRefFromSource, quoteRefFromStoredContext } from '@/lib/theater/quote-ref'
import { linkPreviewFromArticlePreview } from '@/lib/theater/link-preview'
import type { TextLinkRef, TheaterItem } from './types'
import { theaterItemKey } from './types'

/** Max short-link expansions attached per post (spec §6b) — mirrors trending/query.ts. */
const MAX_TEXT_LINKS = 8

/**
 * Map a saved item's resolved links into `TextLinkRef[]` (spec §6b), capped
 * and deduped by `expandedUrl` — same shape/limits as `getTrendingItems()`'s
 * `bookmark_links` enrichment, so the theater's link-in-text policy behaves
 * identically across the public and Collection surfaces.
 */
function toTextLinks(links: LinkItem[] | null | undefined): TextLinkRef[] | undefined {
  if (!links || links.length === 0) return undefined
  const refs: TextLinkRef[] = []
  for (const link of links) {
    if (!link.expandedUrl) continue
    if (refs.some((ref) => ref.expandedUrl === link.expandedUrl)) continue
    refs.push({
      shortUrl: link.originalUrl,
      expandedUrl: link.expandedUrl,
      linkType: link.linkType,
    })
    if (refs.length >= MAX_TEXT_LINKS) break
  }
  return refs.length > 0 ? refs : undefined
}

export type CollectionContentType = 'video' | 'photo' | 'text' | 'article'

/**
 * Real content type for a saved item. Same function as `feedItemType` —
 * {@link inferContentType} in `src/lib/content-type.ts`.
 */
export function inferCollectionContentType(item: FeedItem): CollectionContentType {
  return feedItemType(item)
}

/** The poster/hero image for a saved item. */
function heroThumbnail(item: FeedItem): string | null {
  if (item.media?.[0]?.thumbnailUrl) return item.media[0].thumbnailUrl
  if (item.articlePreview?.imageUrl) return item.articlePreview.imageUrl
  return null
}

/**
 * Convert one `FeedItem` to a `TheaterItem`. Deliberately carries no `userId`
 * (there isn't one on `FeedItem` client-side anyway) — keeps the same
 * anonymity-safe shape the public theater surfaces use.
 */
export function feedItemToTheaterItem(item: FeedItem): TheaterItem {
  const platform = item.platform ?? 'twitter'
  const contentType = inferCollectionContentType(item)
  const quote = quoteFromFeedItem(item)
  const linkPreview = linkPreviewFromArticlePreview(item.articlePreview)
  return {
    action: 'save',
    platform,
    bookmarkId: item.id,
    author: item.author,
    authorName: item.authorName ?? null,
    authorAvatarUrl: item.authorProfileImageUrl ?? null,
    // X Articles show the article headline. Off-site link cards keep the
    // tweet body (the headline lives on the card).
    text:
      (contentType === 'article' && !linkPreview && item.articlePreview?.title) ||
      item.text ||
      null,
    thumbnailUrl: heroThumbnail(item),
    url: item.tweetUrl,
    createdAt: item.createdAt || item.processedAt,
    // THIS user's own save time — `bookmarks.processedAt` for their row, not
    // the community-wide "first added to ADHX" MIN the live pulse shows.
    //
    // Owner rule: "if somebody adds something to their own collection, we
    // should override the time if it was added to ADHX before this user saved
    // it. The time we want to store for that user for their collection is the
    // time that they saved that to their collection." So on a user-owned
    // surface the user's own timestamp always wins; the global MIN is for the
    // community feed only. Don't "unify" these — they answer different
    // questions. (And never the source platform's publish date, for any
    // platform.)
    addedAt: item.processedAt || null,
    contentType,
    textLinks: toTextLinks(item.links),
    ...(quote ? { quote } : {}),
    ...(linkPreview ? { linkPreview } : {}),
    ...sourceAlbum(item),
  }
}

function sourceAlbum(
  item: FeedItem,
): Pick<TheaterItem, 'videoCount' | 'videoPosters' | 'photoCount'> {
  const platform = item.platform ?? 'twitter'
  if (platform !== 'twitter' && platform !== 'instagram') return {}
  const media = item.media ?? []
  const videos = media.filter((m) => m.mediaType === 'video' || m.mediaType === 'animated_gif')
  const photos = media.filter((m) => m.mediaType === 'photo')
  const photoSlides = platform === 'instagram' && item.category === 'photo' ? media : photos
  return {
    // Saved feed rows have the complete media list. Mark a known single
    // clip too so the player needn't fetch an external preview to count it.
    ...(platform === 'twitter' && videos.length > 0
      ? {
          videoCount: videos.length,
          videoPosters: videos.map((m) => m.thumbnailUrl).filter((url): url is string => !!url),
        }
      : {}),
    ...(photoSlides.length > 1 ? { photoCount: photoSlides.length } : {}),
  }
}

function quoteFromFeedItem(item: FeedItem): TheaterItem['quote'] {
  const quoted = item.quotedTweet
  if (quoted) {
    const photos = (quoted.media ?? []).filter((m) => m.mediaType === 'photo')
    return quoteRefFromSource({
      id: quoted.id,
      text: quoted.text,
      author: {
        screen_name: quoted.author,
        name: quoted.authorName,
        avatar_url: quoted.authorProfileImageUrl,
      },
      media: {
        photos: photos.map((m) => ({ url: m.url || m.thumbnailUrl })),
        videos: (quoted.media ?? [])
          .filter((m) => m.mediaType === 'video' || m.mediaType === 'animated_gif')
          .map((m) => ({ thumbnailUrl: m.thumbnailUrl })),
      },
    })
  }
  return quoteRefFromStoredContext(item.quoteContext ?? undefined)
}

export interface TheaterQueue {
  theaterItems: TheaterItem[]
  /** Original `FeedItem`s keyed by `theaterItemKey` — for stage/rail fidelity. */
  byKey: Map<string, FeedItem>
}

/** Convert a whole queue, keeping a lookup back to the original `FeedItem`s. */
export function theaterItemsFromFeed(items: FeedItem[]): TheaterQueue {
  const byKey = new Map<string, FeedItem>()
  const theaterItems = items.map((item) => {
    const theaterItem = feedItemToTheaterItem(item)
    byKey.set(theaterItemKey(theaterItem), item)
    return theaterItem
  })
  return { theaterItems, byKey }
}

/**
 * The other way: a shared preview's post (built from the source, maybe never
 * saved) as a `FeedItem`, so the new theater can show it with its word,
 * article and link-card stages and tell what kind of post it is. Media still
 * plays from the original `TheaterItem` (`SearchResultItem.stage`), which keeps
 * album counts and posters this shape can't.
 */
export function theaterItemToFeedItem(item: TheaterItem): FeedItem {
  const platform = (item.platform ?? 'twitter') as FeedItem['platform']
  const id = item.bookmarkId || item.url
  const type = item.contentType
  const thumb = item.thumbnailUrl ?? ''
  const media: FeedItem['media'] = []
  if (type === 'video') {
    const posters = item.videoPosters?.length ? item.videoPosters : [thumb]
    posters.slice(0, Math.max(1, item.videoCount ?? 1)).forEach((poster, i) =>
      media.push({
        id: `${id}-v${i}`,
        mediaType: 'video',
        url: keptSrc(platform ?? 'twitter', id, `video-${i + 1}`, item.author),
        thumbnailUrl: poster || thumb,
        shareUrl: '',
      }),
    )
  } else if (type === 'photo') {
    for (let i = 0; i < Math.max(1, item.photoCount ?? 1); i++) {
      media.push({
        id: `${id}-p${i}`,
        mediaType: 'photo',
        url: thumb,
        thumbnailUrl: thumb,
        shareUrl: '',
      })
    }
  }
  const xArticle = type === 'article' && !item.linkPreview
  const quote = item.quote
  return {
    id,
    platform,
    author: item.author,
    authorName: item.authorName ?? null,
    authorProfileImageUrl: item.authorAvatarUrl ?? null,
    text: item.text ?? '',
    tweetUrl: item.url,
    createdAt: item.createdAt,
    processedAt: item.addedAt || item.createdAt,
    category: type ?? null,
    isArchived: false,
    isXArticle: xArticle || undefined,
    media: media.length ? media : null,
    links:
      item.textLinks?.map((link, i) => ({
        id: i,
        bookmarkId: id,
        originalUrl: link.shortUrl,
        expandedUrl: link.expandedUrl,
        linkType: link.linkType ?? null,
      })) ?? null,
    articlePreview: item.linkPreview
      ? { ...item.linkPreview }
      : xArticle
        ? {
            title: item.text ?? null,
            // Saved X articles link here; the theater reads the whole article inline.
            url: platform === 'twitter' ? `https://x.com/${item.author}/article/${id}` : item.url,
            imageUrl: thumb || null,
          }
        : null,
    isQuote: !!quote,
    quoteContext: quote
      ? {
          tweetId: quote.bookmarkId ?? '',
          author: quote.author,
          authorName: quote.authorName ?? undefined,
          authorProfileImageUrl: quote.authorAvatarUrl ?? undefined,
          text: quote.text ?? '',
        }
      : null,
    tags: [],
  }
}
