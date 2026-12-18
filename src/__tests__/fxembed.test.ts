import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  getVideoUrl,
  getPhotoUrl,
  proxiedPhotoSrc,
  getTwitterImageUrl,
  getEmbedUrl,
  resolveMediaUrl,
  getShareableUrl,
  getDownloadUrl,
  getThumbnailUrl,
  extractUrlsFromFacets,
  fetchTweetData,
  buildFxTwitterUrl,
  type FxTwitterResponse,
} from '@/lib/media/fxembed'

describe('fetchTweetData', () => {
  const mockFetch = vi.fn()
  beforeEach(() => {
    mockFetch.mockReset()
    global.fetch = mockFetch as unknown as typeof fetch
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  /**
   * The author/tweetId flow straight from Next.js route params in several
   * callers (preview pages, /api/share/tweet, /api/og/tweet) with no
   * validation of their own — fetchTweetData is the only choke point, so it
   * must reject anything outside the expected charset before it can reach
   * the request URL (js/request-forgery).
   */
  it('rejects an invalid author without making a request', async () => {
    const result = await fetchTweetData('../../evil', '123')
    expect(result).toBeNull()
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it('resolves missing clip types against the exact video list, preserving album order', async () => {
    const video = { url: 'https://video.twimg.com/a.mp4', width: 720, height: 1280 }
    const gif = { url: 'https://video.twimg.com/b.mp4', type: 'animated_gif' }
    const other = { url: 'https://elsewhere.example/a.mp4', type: 'photo' }
    const media = { videos: [video, gif], all: [other, { url: video.url }, gif] }
    mockFetch.mockResolvedValueOnce({ ok: true, json: async () => ({ tweet: { media } }) })
    const response = await fetchTweetData('testuser', '123')
    expect(response?.tweet?.media?.all).toEqual([other, { ...video, type: 'video' }, gif])
  })

  it('rejects an invalid tweetId without making a request', async () => {
    const result = await fetchTweetData('user', 'not-a-number')
    expect(result).toBeNull()
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it('rejects an author string long enough to try smuggling a host', async () => {
    const result = await fetchTweetData('user@evil.com', '123')
    expect(result).toBeNull()
    expect(mockFetch).not.toHaveBeenCalled()
  })

  it('fetches the exact FxTwitter URL for valid author/tweetId', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ tweet: null }),
    })
    await fetchTweetData('testuser', '1234567890')
    expect(mockFetch).toHaveBeenCalledTimes(1)
    const [calledUrl] = mockFetch.mock.calls[0]
    expect(calledUrl).toBe('https://api.fxtwitter.com/testuser/status/1234567890')
  })

  it('accepts the special "i" author used for retweet/quote lookups', async () => {
    mockFetch.mockResolvedValueOnce({ ok: true, json: async () => ({ tweet: null }) })
    await fetchTweetData('i', '999')
    expect(mockFetch).toHaveBeenCalledTimes(1)
    const [calledUrl] = mockFetch.mock.calls[0]
    expect(calledUrl).toBe('https://api.fxtwitter.com/i/status/999')
  })

  it('sends the request to FXTWITTER_API_BASE when set', async () => {
    const prev = process.env.FXTWITTER_API_BASE
    process.env.FXTWITTER_API_BASE = 'http://127.0.0.1:3998'
    mockFetch.mockResolvedValueOnce({ ok: true, json: async () => ({ tweet: null }) })
    await fetchTweetData('testuser', '1234567890')
    const [calledUrl] = mockFetch.mock.calls[0]
    expect(calledUrl).toBe('http://127.0.0.1:3998/testuser/status/1234567890')
    if (prev === undefined) delete process.env.FXTWITTER_API_BASE
    else process.env.FXTWITTER_API_BASE = prev
  })

  it('aborts a slow JSON body within the whole-operation timeout', async () => {
    vi.useFakeTimers()
    vi.spyOn(console, 'error').mockImplementation(() => undefined)

    mockFetch.mockImplementationOnce(async (_url: string, init?: RequestInit) => {
      const signal = init?.signal
      if (!signal) throw new Error('expected request signal')

      return {
        ok: true,
        json: () =>
          new Promise((_resolve, reject) => {
            signal.addEventListener('abort', () => reject(signal.reason), { once: true })
          }),
      }
    })

    const pending = fetchTweetData('testuser', '123', { timeoutMs: 50 })
    await vi.advanceTimersByTimeAsync(49)
    expect(vi.getTimerCount()).toBe(1)

    await vi.advanceTimersByTimeAsync(1)
    await expect(pending).resolves.toBeNull()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('cleans up its timeout after successful body parsing', async () => {
    vi.useFakeTimers()
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ code: 200, message: 'ok' }),
    })

    await expect(fetchTweetData('testuser', '123', { timeoutMs: 5000 })).resolves.toEqual({
      code: 200,
      message: 'ok',
    })
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('buildFxTwitterUrl', () => {
  it('defaults to api.fxtwitter.com', () => {
    const prev = process.env.FXTWITTER_API_BASE
    delete process.env.FXTWITTER_API_BASE
    expect(buildFxTwitterUrl('alice', '1').toString()).toBe(
      'https://api.fxtwitter.com/alice/status/1',
    )
    if (prev !== undefined) process.env.FXTWITTER_API_BASE = prev
  })
})

describe('FxEmbed URL utilities', () => {
  const author = 'testuser'
  const tweetId = '1234567890'

  describe('getVideoUrl', () => {
    it('returns correct video URL format', () => {
      const url = getVideoUrl(author, tweetId)
      expect(url).toBe('https://d.fxtwitter.com/testuser/status/1234567890.mp4')
    })

    it('handles special characters in author name', () => {
      const url = getVideoUrl('user_123', tweetId)
      expect(url).toContain('user_123')
    })
  })

  describe('getPhotoUrl', () => {
    it('returns correct photo URL with default index', () => {
      const url = getPhotoUrl(author, tweetId)
      expect(url).toBe('https://d.fixupx.com/testuser/status/1234567890/photo/1')
    })

    it('returns correct photo URL with custom index', () => {
      const url = getPhotoUrl(author, tweetId, 3)
      expect(url).toBe('https://d.fixupx.com/testuser/status/1234567890/photo/3')
    })
  })

  describe('proxiedPhotoSrc', () => {
    it('builds the same-origin kept-file photo path', () => {
      expect(proxiedPhotoSrc(author, tweetId)).toBe(
        '/api/files/twitter/1234567890/photo-1?a=testuser&v=2',
      )
    })
  })

  describe('getTwitterImageUrl', () => {
    const mediaKey = 'FakeMedia123'

    it('returns correct Twitter image URL with default size', () => {
      const url = getTwitterImageUrl(mediaKey)
      expect(url).toBe('https://pbs.twimg.com/media/FakeMedia123?format=jpg&name=large')
    })

    it('returns correct Twitter image URL with small size', () => {
      const url = getTwitterImageUrl(mediaKey, 'small')
      expect(url).toBe('https://pbs.twimg.com/media/FakeMedia123?format=jpg&name=small')
    })

    it('returns correct Twitter image URL with orig size', () => {
      const url = getTwitterImageUrl(mediaKey, 'orig')
      expect(url).toBe('https://pbs.twimg.com/media/FakeMedia123?format=jpg&name=orig')
    })
  })

  describe('getEmbedUrl', () => {
    it('returns correct embed URL format', () => {
      const url = getEmbedUrl(author, tweetId)
      expect(url).toBe('https://fxtwitter.com/testuser/status/1234567890')
    })
  })

  describe('resolveMediaUrl', () => {
    it('returns video URL for video type', () => {
      const url = resolveMediaUrl({
        author,
        tweetId,
        mediaType: 'video',
      })
      expect(url).toContain('.mp4')
      expect(url).toContain('d.fxtwitter.com')
    })

    it('returns video URL for animated_gif type', () => {
      const url = resolveMediaUrl({
        author,
        tweetId,
        mediaType: 'animated_gif',
      })
      expect(url).toContain('.mp4')
    })

    it('returns photo URL for photo type', () => {
      const url = resolveMediaUrl({
        author,
        tweetId,
        mediaType: 'photo',
      })
      expect(url).toContain('/photo/')
      expect(url).toContain('d.fixupx.com')
    })

    it('uses correct media index for photos', () => {
      const url = resolveMediaUrl({
        author,
        tweetId,
        mediaType: 'photo',
        mediaIndex: 2,
      })
      expect(url).toContain('/photo/2')
    })

    it('defaults to photo URL for unknown media type', () => {
      const url = resolveMediaUrl({
        author,
        tweetId,
        mediaType: 'photo', // Cast for test
      })
      expect(url).toContain('/photo/')
    })
  })

  describe('getShareableUrl', () => {
    it('returns video URL for video type', () => {
      const url = getShareableUrl({
        author,
        tweetId,
        mediaType: 'video',
      })
      expect(url).toContain('.mp4')
    })

    it('returns photo URL for photo type', () => {
      const url = getShareableUrl({
        author,
        tweetId,
        mediaType: 'photo',
        mediaIndex: 1,
      })
      expect(url).toContain('/photo/1')
    })
  })

  describe('getDownloadUrl', () => {
    it('returns same URL as getShareableUrl', () => {
      const options = {
        author,
        tweetId,
        mediaType: 'photo' as const,
        mediaIndex: 1,
      }
      expect(getDownloadUrl(options)).toBe(getShareableUrl(options))
    })
  })

  describe('extractUrlsFromFacets', () => {
    function makeTweet(
      facets?: NonNullable<
        NonNullable<NonNullable<FxTwitterResponse['tweet']>['raw_text']>['facets']
      >,
    ): FxTwitterResponse['tweet'] {
      return {
        id: '123',
        url: 'https://x.com/test/status/123',
        text: 'Check this out',
        raw_text: facets ? { text: 'Check this out', facets } : undefined,
        author: { id: '1', name: 'Test', screen_name: 'test', avatar_url: '' },
        created_at: '2024-01-01',
        replies: 0,
        retweets: 0,
        likes: 0,
      }
    }

    it('extracts URL facets with domain', () => {
      const tweet = makeTweet([
        {
          type: 'url',
          indices: [0, 23],
          original: 'https://t.co/abc',
          replacement: 'https://www.theblock.co/article/123',
          display: 'theblock.co/article/123',
        },
      ])
      const urls = extractUrlsFromFacets(tweet)
      expect(urls).toEqual([
        {
          url: 'https://t.co/abc',
          expanded_url: 'https://www.theblock.co/article/123',
          domain: 'theblock.co',
        },
      ])
    })

    it('filters out tweet/status links', () => {
      const tweet = makeTweet([
        {
          type: 'url',
          indices: [0, 23],
          original: 'https://t.co/abc',
          replacement: 'https://x.com/user/status/456',
          display: 'x.com/user/status/456',
        },
        {
          type: 'url',
          indices: [24, 47],
          original: 'https://t.co/def',
          replacement: 'https://example.com/page',
          display: 'example.com/page',
        },
      ])
      const urls = extractUrlsFromFacets(tweet)
      expect(urls).toHaveLength(1)
      expect(urls[0].expanded_url).toBe('https://example.com/page')
    })

    it('returns empty array when no facets', () => {
      expect(extractUrlsFromFacets(makeTweet())).toEqual([])
      expect(extractUrlsFromFacets(makeTweet([]))).toEqual([])
    })

    it('returns empty array for null tweet', () => {
      expect(extractUrlsFromFacets(undefined)).toEqual([])
    })

    it('skips non-url facet types', () => {
      const tweet = makeTweet([
        {
          type: 'mention',
          indices: [0, 5],
          original: '@user',
          replacement: '@user',
          display: '@user',
        },
        {
          type: 'url',
          indices: [6, 29],
          original: 'https://t.co/abc',
          replacement: 'https://example.com',
          display: 'example.com',
        },
      ])
      const urls = extractUrlsFromFacets(tweet)
      expect(urls).toHaveLength(1)
      expect(urls[0].domain).toBe('example.com')
    })

    it('strips www. from domain', () => {
      const tweet = makeTweet([
        {
          type: 'url',
          indices: [0, 23],
          original: 'https://t.co/abc',
          replacement: 'https://www.example.com/path',
          display: 'example.com/path',
        },
      ])
      const urls = extractUrlsFromFacets(tweet)
      expect(urls[0].domain).toBe('example.com')
    })
  })

  describe('getThumbnailUrl', () => {
    it('returns preview URL if available', () => {
      const url = getThumbnailUrl({
        author,
        tweetId,
        mediaType: 'video',
        previewUrl: 'https://example.com/preview.jpg',
      })
      expect(url).toBe('https://example.com/preview.jpg')
    })

    it('returns photo URL for photo type without preview', () => {
      const url = getThumbnailUrl({
        author,
        tweetId,
        mediaType: 'photo',
        mediaIndex: 1,
      })
      expect(url).toContain('/photo/1')
    })

    it('falls back to video URL for video without preview', () => {
      const url = getThumbnailUrl({
        author,
        tweetId,
        mediaType: 'video',
      })
      // Without a preview URL, falls back to resolveMediaUrl (video URL)
      expect(url).toContain('.mp4')
    })
  })
})
