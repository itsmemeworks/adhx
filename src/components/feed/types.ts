/**
 * Type definitions for the feed components
 */
import type { Saver } from '@/lib/people/types'
import type { WhyReason } from '@/lib/feed/blend'

export interface MediaItem {
  id: string
  mediaType: string
  width?: number | null
  height?: number | null
  durationMs?: number | null
  url: string
  thumbnailUrl: string
  shareUrl: string
  /** Source CDN URL (e.g. pbs.twimg.com) — onError fallback when the proxy fails. */
  originalUrl?: string | null
}

export interface LinkItem {
  id: number
  bookmarkId: string
  originalUrl?: string | null
  expandedUrl: string
  linkType?: string | null
  domain?: string | null
}

export interface QuoteContext {
  tweetId: string
  author: string
  authorName?: string
  authorProfileImageUrl?: string
  text: string
  media?: {
    photos?: Array<{ url: string; width: number; height: number }>
    videos?: Array<{ url: string; thumbnail_url: string; width: number; height: number }>
  } | null
  article?: {
    url: string | null
    title: string
    description?: string | null
    imageUrl?: string | null
  } | null
  external?: {
    url: string
    title?: string | null
    description?: string | null
    imageUrl?: string | null
  } | null
}

export interface RetweetContext {
  tweetId: string
  author: string
  authorName?: string
  authorProfileImageUrl?: string
  text: string
  media?: {
    photos?: Array<{ url: string; width: number; height: number }>
    videos?: Array<{ url: string; thumbnail_url: string; width: number; height: number }>
  } | null
}

export interface ArticlePreview {
  title?: string | null
  description?: string | null
  imageUrl?: string | null
  url: string
  domain?: string | null
}

export interface ArticleContentBlock {
  key: string
  text: string
  type: string
  data?: Record<string, unknown>
  entityRanges?: Array<{ key: number; length: number; offset: number }>
  inlineStyleRanges?: Array<{ length: number; offset: number; style: string }>
}

export interface ArticleEntityMap {
  [key: string]: {
    type: string
    mutability?: string
    data: {
      url?: string
      src?: string
      width?: number
      height?: number
      alt?: string
      caption?: string
      mediaItems?: Array<{ mediaId: string; localMediaId?: string; mediaCategory?: string }>
    }
  }
}

export interface MediaEntitiesMap {
  [mediaId: string]: {
    url: string
    width?: number
    height?: number
  }
}

export interface ArticleContent {
  blocks: ArticleContentBlock[]
  entityMap?: ArticleEntityMap
  mediaEntities?: MediaEntitiesMap
}

export type Platform = 'twitter' | 'instagram' | 'tiktok'

/**
 * Library-rich saved-post shape (media[], quotes, article body, tags).
 * Theater / trending use the narrower `TrendingItem` (`TheaterItem`).
 * Convert at the edges with `feedItemToTheaterItem` — do not add the same
 * field to both types.
 */
export interface FeedItem {
  id: string
  platform?: Platform // 'twitter' (default) | 'instagram' | 'tiktok'
  author: string
  authorName?: string | null
  authorProfileImageUrl?: string | null
  text: string
  tweetUrl: string
  createdAt?: string | null
  processedAt: string
  category?: string | null
  isArchived: boolean
  isQuote?: boolean
  quoteContext?: QuoteContext | null
  quotedTweetId?: string | null
  quotedTweet?: FeedItem | null // Full quoted tweet when stored as separate bookmark
  isRetweet?: boolean
  retweetContext?: RetweetContext | null
  media: MediaItem[] | null
  links: LinkItem[] | null
  articlePreview?: ArticlePreview | null
  articleContent?: ArticleContent | null
  isXArticle?: boolean
  tags: string[]
  parentTweets?: FeedItem[] | null // Tweets that quote this one (for reverse navigation)
  summary?: string | null // AI-generated summary
  /** Members who saved it, newest first. Set only for signed-in viewers. */
  savers?: Saver[]
  /** The viewer's own save is just for them ("Just for me"). Set only for signed-in viewers. */
  isPrivate?: boolean
  directOnly?: boolean
  /** The blended feed only: why it's here ("Ana and Ben saved this"). */
  why?: string
  /** The blended feed only: every reason, headline first ("Why this one"). */
  whyReasons?: WhyReason[]
}

export type FilterType = 'all' | 'photos' | 'videos' | 'text' | 'articles'

export type PlatformFilter = 'all' | 'twitter' | 'instagram' | 'tiktok'

export const PLATFORM_OPTIONS: { value: PlatformFilter; label: string }[] = [
  { value: 'all', label: 'All platforms' },
  { value: 'twitter', label: 'X / Twitter' },
  { value: 'instagram', label: 'Instagram' },
  { value: 'tiktok', label: 'TikTok' },
]

export type SortType = 'added' | 'posted'

export type SortDirection = 'desc' | 'asc'

export interface TagItem {
  tag: string
  count: number
  isPublic?: boolean
  shareUrl?: string | null
  /** Discovery view/save stats for this tag (docs/specs/discovery-leaderboards.md §6) —
   * zero/null when private or not charting on this week's leaderboard. */
  viewCount?: number
  cloneCount?: number
  rank?: number | null
}

export const FILTER_OPTIONS: { value: FilterType; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'photos', label: 'Photos' },
  { value: 'videos', label: 'Videos' },
  { value: 'text', label: 'Text' },
  { value: 'articles', label: 'Articles' },
]

const FILTER_VALUES = new Set<string>(FILTER_OPTIONS.map((o) => o.value))

/** Coerce a URL/search param. Unknown values (old `quoted` / `manual`) → All. */
export function parseFilterType(raw: string | null | undefined): FilterType {
  return raw && FILTER_VALUES.has(raw) ? (raw as FilterType) : 'all'
}

/**
 * Bookmark data streamed during sync (lighter than full FeedItem)
 * Used by both the sync API route and the client-side sync handler
 */
export interface StreamedBookmark {
  id: string
  platform?: Platform
  author: string
  authorName: string | null
  authorProfileImageUrl: string | null
  text: string
  tweetUrl: string
  createdAt: string | null
  processedAt: string
  category: string | null
  isArchived: boolean
  isQuote: boolean
  isRetweet: boolean
  media: Array<{
    id: string
    mediaType: string
    url: string
    thumbnailUrl: string
  }> | null
  articlePreview: {
    title: string | null
    imageUrl: string | null
  } | null
  tags: string[]
}

/**
 * Sync progress data sent via SSE during bookmark sync
 */
export interface SyncProgress {
  phase: 'fetching' | 'categorizing' | 'complete'
  current: number
  total: number
  pagesProcessed?: number
  categorized?: number
}

/**
 * Helper to convert StreamedBookmark to full FeedItem format
 */
export function streamedBookmarkToFeedItem(bookmark: StreamedBookmark): FeedItem {
  return {
    id: bookmark.id,
    platform: bookmark.platform || 'twitter',
    author: bookmark.author,
    authorName: bookmark.authorName,
    authorProfileImageUrl: bookmark.authorProfileImageUrl,
    text: bookmark.text,
    tweetUrl: bookmark.tweetUrl,
    createdAt: bookmark.createdAt,
    processedAt: bookmark.processedAt,
    category: bookmark.category,
    isArchived: bookmark.isArchived,
    isQuote: bookmark.isQuote,
    isRetweet: bookmark.isRetweet,
    media:
      bookmark.media?.map((m) => ({
        ...m,
        width: null,
        height: null,
        shareUrl: m.url,
      })) ?? null,
    links: null,
    articlePreview: bookmark.articlePreview
      ? {
          ...bookmark.articlePreview,
          description: null,
          url: bookmark.tweetUrl,
          domain: null,
        }
      : null,
    tags: bookmark.tags,
  }
}
