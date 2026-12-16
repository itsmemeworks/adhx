/**
 * FxEmbed Media Proxy Utilities
 *
 * FxEmbed (fxtwitter.com) is a proxy service that serves Twitter media
 * with proper embed support. This eliminates the need for local media storage.
 *
 * URL Patterns:
 * - Videos: https://d.fxtwitter.com/{author}/status/{tweetId}.mp4
 * - Photos: https://d.fixupx.com/{author}/status/{tweetId}/photo/{index}
 * - Embed:  https://fxtwitter.com/{author}/status/{tweetId}
 */

import { keptSrc } from '@/lib/keep/src'
import { normalizeEntityMap } from '@/lib/utils/article-text'
import { isValidTweetAuthor, isValidTweetId } from '@/lib/media/proxy'
import { noteServiceCall } from '@/lib/ops/service-calls'

export interface MediaUrlOptions {
  tweetId: string
  author: string
  mediaType: 'photo' | 'video' | 'animated_gif'
  mediaIndex?: number // 1-based index for multiple photos
  mediaKey?: string // Twitter media key for original URL fallback
}

/**
 * Get FxEmbed video URL (works for videos and GIFs)
 */
export function getVideoUrl(author: string, tweetId: string): string {
  return `https://d.fxtwitter.com/${author}/status/${tweetId}.mp4`
}

/**
 * Get FxEmbed photo URL
 * @param index 1-based index for multiple photos (default: 1)
 */
export function getPhotoUrl(author: string, tweetId: string, index: number = 1): string {
  return `https://d.fixupx.com/${author}/status/${tweetId}/photo/${index}`
}

/** Same-origin photo proxy — Twitter's CDN often 403s hotlinks from localhost / Safari. */
export function proxiedPhotoSrc(author: string, tweetId: string, index: number = 1): string {
  return keptSrc('twitter', tweetId, `photo-${index}`, author)
}

/**
 * Get original Twitter image URL (pbs.twimg.com)
 * These URLs are more reliable but may expire
 */
export function getTwitterImageUrl(
  mediaKey: string,
  size: 'small' | 'medium' | 'large' | 'orig' = 'large',
): string {
  return `https://pbs.twimg.com/media/${mediaKey}?format=jpg&name=${size}`
}

/**
 * Get FxTwitter embed URL (for sharing)
 */
export function getEmbedUrl(author: string, tweetId: string): string {
  return `https://fxtwitter.com/${author}/status/${tweetId}`
}

/**
 * Resolve the best URL for a media item
 */
export function resolveMediaUrl(options: MediaUrlOptions): string {
  const { tweetId, author, mediaType, mediaIndex = 1 } = options

  switch (mediaType) {
    case 'video':
    case 'animated_gif':
      return getVideoUrl(author, tweetId)
    case 'photo':
      return getPhotoUrl(author, tweetId, mediaIndex)
    default:
      return getPhotoUrl(author, tweetId, mediaIndex)
  }
}

/**
 * Get a shareable URL for the media (direct download/embed)
 */
export function getShareableUrl(options: MediaUrlOptions): string {
  const { tweetId, author, mediaType, mediaIndex = 1 } = options

  switch (mediaType) {
    case 'video':
    case 'animated_gif':
      // Direct MP4 URL
      return getVideoUrl(author, tweetId)
    case 'photo':
      // Direct photo URL
      return getPhotoUrl(author, tweetId, mediaIndex)
    default:
      // Embed URL as fallback
      return getEmbedUrl(author, tweetId)
  }
}

/**
 * Get the download URL for a media item
 * Same as shareable URL - FxEmbed URLs can be used directly
 */
export function getDownloadUrl(options: MediaUrlOptions): string {
  return getShareableUrl(options)
}

/**
 * Get thumbnail URL for a media item
 * For videos, we use the preview image URL from Twitter
 * For photos, we use a smaller version
 */
export function getThumbnailUrl(options: MediaUrlOptions & { previewUrl?: string }): string {
  const { mediaType, previewUrl } = options

  // For videos, use the preview image from Twitter API
  if ((mediaType === 'video' || mediaType === 'animated_gif') && previewUrl) {
    return previewUrl
  }

  // For photos, use the same URL (browsers will handle sizing)
  return resolveMediaUrl(options)
}

/**
 * Extract media index from a composite media ID
 * Media IDs are formatted as: {tweetId}_{mediaKey}
 */
export function extractMediaIndex(mediaId: string, allMediaIds: string[]): number {
  const index = allMediaIds.findIndex((id) => id === mediaId)
  return index >= 0 ? index + 1 : 1 // 1-based index
}

/**
 * FxTwitter API response types
 */
export interface FxTwitterResponse {
  code: number
  message: string
  tweet?: {
    id: string
    url: string
    text: string
    raw_text?: {
      text: string
      facets?: Array<{
        type: string
        indices: [number, number]
        original: string // t.co URL
        replacement: string // expanded URL
        display: string // truncated display URL
      }>
    }
    author: {
      id: string
      name: string
      screen_name: string
      avatar_url: string
      banner_url?: string
    }
    created_at: string
    replies: number
    retweets: number
    likes: number
    views?: number
    media?: {
      photos?: Array<{
        url: string
        width: number
        height: number
      }>
      videos?: Array<{
        url: string
        thumbnail_url: string
        width: number
        height: number
        duration: number
      }>
      // Combined array with type field (used by add endpoint)
      all?: Array<{
        type: 'photo' | 'video' | 'animated_gif'
        url: string
        thumbnail_url?: string
        width: number
        height: number
        duration?: number
      }>
    }
    // URLs extracted from tweet text
    urls?: Array<{
      url: string
      expanded_url?: string
      display_url?: string
      domain?: string
    }>
    // External link preview (Twitter Card)
    twitter_card?: 'summary' | 'summary_large_image' | 'player'
    external?: {
      url: string
      display_url: string
      expanded_url: string
      title?: string
      description?: string
      thumbnail_url?: string
    }
    // Quote tweet (when this tweet quotes another)
    quote?: {
      id: string
      url: string
      text: string
      author: {
        id: string
        name: string
        screen_name: string
        avatar_url: string
      }
      created_at: string
      replies: number
      retweets: number
      likes: number
      views?: number
      media?: {
        photos?: Array<{
          url: string
          width: number
          height: number
        }>
        videos?: Array<{
          url: string
          thumbnail_url: string
          width: number
          height: number
        }>
      }
      // Article in quoted tweet
      article?: {
        id: string
        title: string
        preview_text?: string
        cover_media?: {
          media_info?: {
            original_img_url?: string
          }
        }
      }
      // External link in quoted tweet
      external?: {
        url: string
        expanded_url?: string
        title?: string
        description?: string
        thumbnail_url?: string
      }
    }
    // X Article content
    article?: {
      id: string
      title: string
      preview_text?: string
      created_at?: string
      modified_at?: string
      cover_media?: {
        media_key?: string
        media_id?: string
        media_info?: {
          __typename: string
          original_img_url?: string
          original_img_width?: number
          original_img_height?: number
        }
      }
      // Media entities with actual image URLs
      media_entities?: Array<{
        media_id: string
        media_key?: string
        media_info?: {
          __typename: string
          original_img_url?: string
          original_img_width?: number
          original_img_height?: number
        }
      }>
      content?: {
        blocks: Array<{
          key: string
          text: string
          type: string // 'unstyled' | 'header-one' | 'header-two' | 'atomic' | etc
          data?: Record<string, unknown>
          entityRanges?: Array<{ key: number; length: number; offset: number }>
          inlineStyleRanges?: Array<{ length: number; offset: number; style: string }>
        }>
        // FxTwitter may return entityMap in multiple formats:
        // - Array: [{key, value: {type, data}}]
        // - Dict with wrappers: {"0": {key, value: {type, data}}}
        // - Already normalized: {"0": {type, data}}
        // Use normalizeEntityMap() before accessing entries.
        entityMap?: unknown
      }
    }
  }
}

/**
 * Extract URLs from raw_text.facets when tweet.urls is missing
 * Filters out tweet/status links (those are quote tweets, not external links)
 */
export function extractUrlsFromFacets(tweet: FxTwitterResponse['tweet']): Array<{
  url: string // t.co original
  expanded_url: string // full expanded URL
  domain: string
}> {
  if (!tweet?.raw_text?.facets) return []

  return tweet.raw_text.facets
    .filter((f) => f.type === 'url' && f.replacement && !/\/status\//.test(f.replacement))
    .map((f) => {
      let domain = ''
      try {
        domain = new URL(f.replacement).hostname.replace(/^www\./, '')
      } catch {
        /* invalid URL */
      }
      return {
        url: f.original,
        expanded_url: f.replacement,
        domain,
      }
    })
}

/**
 * FxTwitter request URL. Override the host with `FXTWITTER_API_BASE` (e2e
 * mock); production leaves it unset and talks to api.fxtwitter.com.
 */
export function buildFxTwitterUrl(author: string, tweetId: string): URL {
  const raw = process.env.FXTWITTER_API_BASE?.trim()
  const fxUrl = new URL(raw && raw.length > 0 ? raw : 'https://api.fxtwitter.com')
  fxUrl.pathname = `/${encodeURIComponent(author)}/status/${encodeURIComponent(tweetId)}`
  fxUrl.search = ''
  fxUrl.hash = ''
  return fxUrl
}

/**
 * Fetch tweet data from FxTwitter API
 * Returns author profile image and external link preview data
 */
export async function fetchTweetData(
  author: string,
  tweetId: string,
  opts: { timeoutMs?: number } = {},
): Promise<FxTwitterResponse | null> {
  const result = await fetchTweetResult(author, tweetId, opts)
  return result.ok ? result.data : null
}

/**
 * What FxTwitter said about a tweet. `gone` is true when it answered that the
 * tweet doesn't exist or can't be read (deleted, private, suspended: 404/401),
 * and false when it couldn't be asked (timeout, network, 5xx), so a save can
 * say "unavailable" for the first and "try again" for the second.
 */
export type TweetFetchResult = { ok: true; data: FxTwitterResponse } | { ok: false; gone: boolean }

const isGoneCode = (code: number | undefined) => code === 404 || code === 401

export async function fetchTweetResult(
  author: string,
  tweetId: string,
  opts: { timeoutMs?: number } = {},
): Promise<TweetFetchResult> {
  // Callers pass author/tweetId straight from route params in several places
  // (preview pages, /api/share/tweet, /api/og/tweet) without validating them
  // first — reject anything outside the expected charset before it can reach
  // the request URL, and build that URL from a `URL` object (validated,
  // encoded path segments) rather than raw template-literal interpolation of
  // the caller-supplied strings.
  if (!isValidTweetAuthor(author) || !isValidTweetId(tweetId)) {
    console.error(`Invalid tweet author/id for FxTwitter fetch: ${author}/${tweetId}`)
    return { ok: false, gone: false }
  }

  // Keep the deadline active through response parsing. `fetch()` resolves once
  // headers arrive, but a slow or stalled JSON body must not escape the same
  // operation timeout.
  const timeoutMs = opts.timeoutMs ?? 5000
  const started = Date.now()
  const answered = () =>
    noteServiceCall('fxtwitter', 'post details', { ok: true, ms: Date.now() - started })
  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs)

  try {
    const fxUrl = buildFxTwitterUrl(author, tweetId)

    const response = await fetch(fxUrl.toString(), {
      headers: {
        'User-Agent': 'ADHX/1.0',
      },
      signal: controller.signal,
      // Next Data Cache: dedupe repeat crawler hits to the same tweet for an
      // hour. Independent of full-route caching, so it works on the dynamic
      // (cookie-reading) preview routes. The AbortSignal timeout is unaffected —
      // only cache:'no-store' / revalidate:0 would disable caching.
      next: { revalidate: 3600 },
    })

    if (!response.ok) {
      await response.body?.cancel()
      console.error(`FxTwitter API error: ${response.status}`)
      // A deleted or private post is an answer; anything else is FxTwitter failing.
      if (isGoneCode(response.status)) answered()
      else
        noteServiceCall('fxtwitter', 'post details', {
          ok: false,
          error: new Error(`HTTP ${response.status}`),
        })
      return { ok: false, gone: isGoneCode(response.status) }
    }

    const data = (await response.json()) as FxTwitterResponse
    // Combined media can omit the type even when the exact same clip is
    // listed in videos. Keep the order and file slots consistent for the
    // importer, player and downloader. Never infer a type from a URL suffix.
    const media = data.tweet?.media
    if (media && Array.isArray(media.all) && Array.isArray(media.videos) && media.videos.length) {
      const clips = new Map(media.videos.map((video) => [video.url, video]))
      media.all = media.all.map((item) => {
        if (item.type) return item
        const clip = clips.get(item.url)
        return clip ? { ...clip, ...item, type: 'video' as const } : item
      })
    }
    answered()
    if (!data.tweet && isGoneCode(data.code)) return { ok: false, gone: true }
    return { ok: true, data }
  } catch (error) {
    noteServiceCall('fxtwitter', 'post details', { ok: false, error })
    // AbortError means timeout - log differently for clarity
    if (error instanceof Error && error.name === 'AbortError') {
      console.error(`FxTwitter API request timed out after ${timeoutMs}ms`)
    } else {
      console.error('Failed to fetch tweet data from FxTwitter:', error)
    }
    return { ok: false, gone: false }
  } finally {
    clearTimeout(timeoutId)
  }
}

/**
 * Extract enrichment data from FxTwitter response
 */
export function extractEnrichmentData(data: FxTwitterResponse) {
  if (!data.tweet) return null

  // Build correct article URL using author and tweet ID
  const articleUrl = data.tweet.article
    ? `https://x.com/${data.tweet.author.screen_name}/article/${data.tweet.id}`
    : null

  return {
    authorProfileImageUrl: data.tweet.author.avatar_url,
    authorName: data.tweet.author.name,
    // External link preview
    external: data.tweet.external
      ? {
          url: data.tweet.external.expanded_url || data.tweet.external.url,
          title: data.tweet.external.title,
          description: data.tweet.external.description,
          imageUrl: data.tweet.external.thumbnail_url,
        }
      : null,
    // X Article data with full content including entityMap for images/links
    article: data.tweet.article
      ? {
          url: articleUrl,
          title: data.tweet.article.title,
          description: data.tweet.article.preview_text,
          imageUrl: data.tweet.article.cover_media?.media_info?.original_img_url,
          // Include full article content with blocks, entityMap, and media_entities for rendering
          content: data.tweet.article.content
            ? {
                blocks: data.tweet.article.content.blocks,
                entityMap: normalizeEntityMap(data.tweet.article.content.entityMap),
                // Include media_entities to map mediaId to actual image URLs
                mediaEntities: data.tweet.article.media_entities?.reduce(
                  (
                    acc: Record<string, { url: string; width?: number; height?: number }>,
                    entity,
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
                ),
              }
            : null,
        }
      : null,
  }
}

/**
 * Build media URLs for a bookmark with all its media items
 */
export function buildMediaUrls(
  bookmark: { id: string; author: string },
  media: Array<{
    id: string
    mediaType: string
    previewUrl?: string | null
    originalUrl: string
  }>,
): Array<{
  id: string
  type: string
  url: string
  thumbnailUrl: string
  shareUrl: string
  downloadUrl: string
}> {
  return media.map((item, index) => {
    const mediaType = item.mediaType as 'photo' | 'video' | 'animated_gif'
    const options: MediaUrlOptions = {
      tweetId: bookmark.id,
      author: bookmark.author,
      mediaType,
      mediaIndex: index + 1, // 1-based
    }

    return {
      id: item.id,
      type: item.mediaType,
      url: resolveMediaUrl(options),
      thumbnailUrl: getThumbnailUrl({ ...options, previewUrl: item.previewUrl || undefined }),
      shareUrl: getShareableUrl(options),
      downloadUrl: getDownloadUrl(options),
    }
  })
}
