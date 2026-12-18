import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { NextRequest } from 'next/server'
import * as schema from '@/lib/db/schema'
import { createTestDb, type TestDbInstance } from './setup'
import { eq, and } from 'drizzle-orm'

/**
 * API Route Tests: /api/tweets/add
 *
 * Tests adding tweets by URL, duplicate detection, and category classification.
 */

let testInstance: TestDbInstance
let mockUserId: string | null = 'user-123'
let beforeTransaction: (() => void) | null = null

vi.mock('@/lib/db', () => ({
  get db() {
    return testInstance.db
  },
  runInTransaction<R>(fn: () => R): R {
    const hook = beforeTransaction
    beforeTransaction = null
    hook?.()
    return testInstance.sqlite.transaction(fn)()
  },
}))

vi.mock('@/lib/auth/session', () => ({
  getCurrentUserId: vi.fn(() => Promise.resolve(mockUserId)),
}))

vi.mock('@/lib/sentry', () => ({
  metrics: {
    bookmarkAdded: vi.fn(),
  },
  captureException: vi.fn(),
}))

// Mock fetch for FxTwitter API
const mockFetch = vi.fn()
global.fetch = mockFetch

// yt-dlp describes a post FxTwitter can't read; by default it can't either.
const mockYtdlpInfo = vi.fn()
vi.mock('@/lib/keep/ytdlp', async () => {
  const actual = await vi.importActual<typeof import('@/lib/keep/ytdlp')>('@/lib/keep/ytdlp')
  return { ...actual, ytdlpInfo: (...args: unknown[]) => mockYtdlpInfo(...args) }
})

function createRequest(body: object): NextRequest {
  return new NextRequest('http://localhost:3000/api/tweets/add', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

// Mock tweet data from FxTwitter
const mockTweetData = {
  tweet: {
    id: '123456789',
    text: 'This is a test tweet with some content',
    created_at: '2024-01-15T12:00:00Z',
    author: {
      screen_name: 'testuser',
      name: 'Test User',
      avatar_url: 'https://pbs.twimg.com/profile/avatar.jpg',
    },
  },
}

const mockTweetWithVideo = {
  tweet: {
    ...mockTweetData.tweet,
    media: {
      videos: [{ url: 'https://video.twimg.com/video.mp4' }],
      all: [{ type: 'video', url: 'https://video.twimg.com/video.mp4' }],
    },
  },
}

const mockTweetWithPhoto = {
  tweet: {
    ...mockTweetData.tweet,
    media: {
      all: [{ type: 'photo', url: 'https://pbs.twimg.com/photo.jpg' }],
    },
  },
}

const mockTweetWithArticle = {
  tweet: {
    ...mockTweetData.tweet,
    article: {
      title: 'Test Article',
      preview_text: 'This is a preview',
      thumbnail_url: 'https://example.com/thumb.jpg',
    },
  },
}

const repeatedLinkUrl = 'https://example.com/articles/repeated'
const mockTweetWithRepeatedLinks = {
  tweet: {
    ...mockTweetData.tweet,
    urls: [
      {
        url: 'https://t.co/repeated-one',
        expanded_url: repeatedLinkUrl,
        domain: 'example.com',
      },
      {
        url: 'https://t.co/repeated-two',
        expanded_url: repeatedLinkUrl,
        domain: 'example.com',
      },
    ],
  },
}

const overlappingArticleUrl = 'https://x.com/testuser/article/123456789'
const mockTweetWithOverlappingArticleLink = {
  tweet: {
    ...mockTweetData.tweet,
    urls: [
      {
        url: 'https://t.co/article',
        expanded_url: overlappingArticleUrl,
        domain: 'x.com',
      },
    ],
    article: {
      title: 'Complete article title',
      preview_text: 'Complete article description',
      cover_media: {
        media_info: {
          original_img_url: 'https://pbs.twimg.com/article-cover.jpg',
        },
      },
      content: {
        blocks: [{ type: 'unstyled', text: 'Full article body' }],
        entityMap: {},
      },
    },
  },
}

const mockQuoteTweet = {
  tweet: {
    id: '999888777',
    text: 'This is my commentary on the quoted tweet',
    created_at: '2024-01-15T14:00:00Z',
    author: {
      screen_name: 'quoter',
      name: 'Quote Person',
      avatar_url: 'https://pbs.twimg.com/profile/quoter.jpg',
    },
    quote: {
      id: '111222333',
      text: 'This is the original quoted tweet with important content',
      created_at: '2024-01-14T10:00:00Z',
      author: {
        screen_name: 'originalauthor',
        name: 'Original Author',
        avatar_url: 'https://pbs.twimg.com/profile/original.jpg',
      },
      media: {
        photos: [{ url: 'https://pbs.twimg.com/quoted-photo.jpg', width: 1200, height: 800 }],
      },
    },
  },
}

// Edge case: Tweet with BOTH media AND quote
const mockTweetWithMediaAndQuote = {
  tweet: {
    id: '555666777',
    text: 'Check out this image and also this quoted tweet!',
    created_at: '2024-01-15T16:00:00Z',
    author: {
      screen_name: 'mediaandquoter',
      name: 'Media And Quote Person',
      avatar_url: 'https://pbs.twimg.com/profile/mediaandquoter.jpg',
    },
    media: {
      all: [
        { type: 'photo', url: 'https://pbs.twimg.com/main-photo-1.jpg', width: 1200, height: 800 },
        { type: 'photo', url: 'https://pbs.twimg.com/main-photo-2.jpg', width: 1200, height: 900 },
      ],
    },
    quote: {
      id: '888999000',
      text: 'This is the quoted tweet content',
      created_at: '2024-01-14T08:00:00Z',
      author: {
        screen_name: 'quoteduser',
        name: 'Quoted User',
        avatar_url: 'https://pbs.twimg.com/profile/quoteduser.jpg',
      },
      media: {
        photos: [
          { url: 'https://pbs.twimg.com/quoted-photo-in-combo.jpg', width: 800, height: 600 },
        ],
      },
    },
  },
}
describe('API: /api/tweets/add', () => {
  beforeEach(() => {
    testInstance = createTestDb()
    mockUserId = 'user-123'
    beforeTransaction = null
    vi.clearAllMocks()
    mockYtdlpInfo.mockReset()
    mockYtdlpInfo.mockRejectedValue(new Error('No video could be found in this tweet'))
  })

  afterEach(() => {
    testInstance.close()
    vi.unstubAllEnvs()
  })

  describe('Authentication', () => {
    it('returns 401 when not authenticated', async () => {
      mockUserId = null

      const { POST } = await import('@/app/api/tweets/add/route')
      const response = await POST(createRequest({ url: 'https://twitter.com/user/status/123' }))

      expect(response.status).toBe(401)
    })
  })

  describe('Input validation', () => {
    it('returns 400 when URL is missing', async () => {
      const { POST } = await import('@/app/api/tweets/add/route')
      const response = await POST(createRequest({}))

      expect(response.status).toBe(400)
      const data = await response.json()
      expect(data.error).toContain('URL is required')
    })

    it('returns 400 for invalid tweet URL', async () => {
      const { POST } = await import('@/app/api/tweets/add/route')
      const response = await POST(createRequest({ url: 'https://google.com/search' }))

      expect(response.status).toBe(400)
      const data = await response.json()
      expect(data.error).toContain('Invalid tweet URL')
    })
  })

  describe('URL parsing', () => {
    it('accepts twitter.com URLs', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(mockTweetData),
      })

      const { POST } = await import('@/app/api/tweets/add/route')
      const response = await POST(
        createRequest({ url: 'https://twitter.com/testuser/status/123456789' }),
      )

      expect(response.status).toBe(200)
    })

    it('accepts x.com URLs', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(mockTweetData),
      })

      const { POST } = await import('@/app/api/tweets/add/route')
      const response = await POST(createRequest({ url: 'https://x.com/testuser/status/123456789' }))

      expect(response.status).toBe(200)
    })

    it('accepts mobile.twitter.com URLs', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(mockTweetData),
      })

      const { POST } = await import('@/app/api/tweets/add/route')
      const response = await POST(
        createRequest({ url: 'https://mobile.twitter.com/testuser/status/123456789' }),
      )

      expect(response.status).toBe(200)
    })

    it('accepts vxtwitter.com URLs', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(mockTweetData),
      })

      const { POST } = await import('@/app/api/tweets/add/route')
      const response = await POST(
        createRequest({ url: 'https://vxtwitter.com/testuser/status/123456789' }),
      )

      expect(response.status).toBe(200)
    })
  })

  describe('Duplicate detection', () => {
    it('treats explicitly saving a quoted post as a first save, including private defaults and notes', async () => {
      const url = 'https://x.com/testuser/status/123456789'
      testInstance.db
        .insert(schema.bookmarks)
        .values({
          id: '123456789',
          userId: 'user-123',
          author: 'testuser',
          source: 'quoted',
          tweetUrl: url,
          text: 'quoted post',
          processedAt: '2020-01-01',
        })
        .run()
      testInstance.db
        .insert(schema.userPreferences)
        .values({
          userId: 'user-123',
          key: 'save.privateDefault',
          value: 'true',
        })
        .run()
      const { POST } = await import('@/app/api/tweets/add/route')
      const data = await (
        await POST(createRequest({ url, source: 'quoted', note: 'my note' }))
      ).json()
      expect(data).toMatchObject({
        success: true,
        isDuplicate: false,
        bookmark: {
          source: 'manual',
          isPrivate: true,
          note: 'my note',
          text: 'quoted post',
        },
      })
      expect(data.bookmark.processedAt).not.toBe('2020-01-01')
      const again = await (await POST(createRequest({ url }))).json()
      expect(again).toMatchObject({
        isDuplicate: true,
        bookmark: { isPrivate: true, note: 'my note' },
      })
      expect(mockFetch).not.toHaveBeenCalled()
    })

    it('adopts a quote arriving during a manual fetch without mislabelling it as a duplicate', async () => {
      const url = 'https://x.com/testuser/status/123456789'
      mockFetch.mockResolvedValueOnce({ ok: true, json: () => Promise.resolve(mockTweetData) })
      beforeTransaction = () => {
        testInstance.db
          .insert(schema.bookmarks)
          .values({
            id: '123456789',
            userId: 'user-123',
            author: 'testuser',
            source: 'quoted',
            tweetUrl: url,
            text: 'quoted',
            processedAt: '2020-01-01',
          })
          .run()
      }
      const { POST } = await import('@/app/api/tweets/add/route')
      const data = await (await POST(createRequest({ url, private: true }))).json()
      expect(data).toMatchObject({
        success: true,
        isDuplicate: false,
        bookmark: { source: 'manual', isPrivate: true },
      })
    })

    it('returns isDuplicate when tweet already exists for user', async () => {
      // Insert existing bookmark
      await testInstance.db.insert(schema.bookmarks).values({
        id: '123456789',
        userId: 'user-123',
        author: 'testuser',
        text: 'Existing tweet',
        tweetUrl: 'https://twitter.com/testuser/status/123456789',
        processedAt: new Date().toISOString(),
      })

      const { POST } = await import('@/app/api/tweets/add/route')
      const response = await POST(
        createRequest({ url: 'https://twitter.com/testuser/status/123456789' }),
      )

      expect(response.status).toBe(200)
      const data = await response.json()
      expect(data.isDuplicate).toBe(true)
      expect(data.success).toBe(false)
      expect(data.message).toContain('already in your bookmarks')
    })

    it('allows same tweet for different users', async () => {
      // Insert bookmark for different user
      await testInstance.db.insert(schema.bookmarks).values({
        id: '123456789',
        userId: 'other-user',
        author: 'testuser',
        text: 'Existing tweet',
        tweetUrl: 'https://twitter.com/testuser/status/123456789',
        processedAt: new Date().toISOString(),
      })

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(mockTweetData),
      })

      const { POST } = await import('@/app/api/tweets/add/route')
      const response = await POST(
        createRequest({ url: 'https://twitter.com/testuser/status/123456789' }),
      )

      expect(response.status).toBe(200)
      const data = await response.json()
      expect(data.isDuplicate).toBe(false)
      expect(data.success).toBe(true)
    })

    it('a save as USER_A is not visible to / not a duplicate for USER_B', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(mockTweetData),
      })

      const { POST } = await import('@/app/api/tweets/add/route')

      // USER_A saves the tweet
      mockUserId = 'user-123'
      const firstResponse = await POST(
        createRequest({ url: 'https://twitter.com/testuser/status/123456789' }),
      )
      expect(firstResponse.status).toBe(200)
      const firstData = await firstResponse.json()
      expect(firstData.isDuplicate).toBe(false)

      // USER_B saves the exact same tweet URL — should not see USER_A's bookmark
      // as a duplicate, and should get their own independent row.
      mockUserId = 'user-b-456'
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(mockTweetData),
      })
      const secondResponse = await POST(
        createRequest({ url: 'https://twitter.com/testuser/status/123456789' }),
      )
      expect(secondResponse.status).toBe(200)
      const secondData = await secondResponse.json()
      expect(secondData.isDuplicate).toBe(false)
      expect(secondData.success).toBe(true)

      const userABookmarks = await testInstance.db
        .select()
        .from(schema.bookmarks)
        .where(eq(schema.bookmarks.userId, 'user-123'))
      const userBBookmarks = await testInstance.db
        .select()
        .from(schema.bookmarks)
        .where(eq(schema.bookmarks.userId, 'user-b-456'))

      expect(userABookmarks).toHaveLength(1)
      expect(userBBookmarks).toHaveLength(1)
    })

    it('does not treat a same-id bookmark on a different platform as a duplicate', async () => {
      // Pre-insert a TikTok bookmark with the same numeric id the incoming
      // tweet will use — composite key is (userId, platform, id), so this
      // must not be reported as a duplicate for the twitter-only add endpoint.
      await testInstance.db.insert(schema.bookmarks).values({
        id: '123456789',
        userId: 'user-123',
        platform: 'tiktok',
        author: 'someone',
        text: 'A tiktok video, not a tweet',
        tweetUrl: 'https://tiktok.com/@someone/video/123456789',
        processedAt: new Date().toISOString(),
      })

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(mockTweetData),
      })

      const { POST } = await import('@/app/api/tweets/add/route')
      const response = await POST(
        createRequest({ url: 'https://twitter.com/testuser/status/123456789' }),
      )

      expect(response.status).toBe(200)
      const data = await response.json()
      expect(data.isDuplicate).toBe(false)
      expect(data.success).toBe(true)

      const twitterBookmark = await testInstance.db
        .select()
        .from(schema.bookmarks)
        .where(
          and(
            eq(schema.bookmarks.userId, 'user-123'),
            eq(schema.bookmarks.platform, 'twitter'),
            eq(schema.bookmarks.id, '123456789'),
          ),
        )
      expect(twitterBookmark).toHaveLength(1)

      const tiktokBookmark = await testInstance.db
        .select()
        .from(schema.bookmarks)
        .where(
          and(
            eq(schema.bookmarks.userId, 'user-123'),
            eq(schema.bookmarks.platform, 'tiktok'),
            eq(schema.bookmarks.id, '123456789'),
          ),
        )
      expect(tiktokBookmark).toHaveLength(1)
    })

    it('returns duplicate and merges links when another writer wins after the precheck', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () =>
          Promise.resolve({
            tweet: {
              ...mockTweetWithOverlappingArticleLink.tweet,
              media: {
                all: [
                  {
                    type: 'photo',
                    url: 'https://pbs.twimg.com/loser-photo.jpg',
                    width: 1200,
                    height: 800,
                  },
                ],
              },
            },
          }),
      })
      beforeTransaction = () => {
        testInstance.db
          .insert(schema.bookmarks)
          .values({
            id: '123456789',
            userId: 'user-123',
            platform: 'twitter',
            author: 'testuser',
            text: 'Sparse concurrent winner',
            tweetUrl: 'https://x.com/testuser/status/123456789',
            processedAt: new Date().toISOString(),
          })
          .run()
        testInstance.db
          .insert(schema.bookmarkMedia)
          .values({
            id: 'winner-photo',
            userId: 'user-123',
            platform: 'twitter',
            bookmarkId: '123456789',
            mediaType: 'photo',
            originalUrl: 'https://pbs.twimg.com/winner-photo.jpg',
          })
          .run()
        testInstance.db
          .insert(schema.bookmarkLinks)
          .values({
            userId: 'user-123',
            platform: 'twitter',
            bookmarkId: '123456789',
            originalUrl: 'https://t.co/article',
            expandedUrl: overlappingArticleUrl,
            domain: 'x.com',
          })
          .run()
      }

      const { POST } = await import('@/app/api/tweets/add/route')
      const { metrics } = await import('@/lib/sentry')
      const response = await POST(createRequest({ url: 'https://x.com/testuser/status/123456789' }))
      const data = await response.json()

      expect(response.status).toBe(200)
      expect(data).toMatchObject({
        success: false,
        isDuplicate: true,
        message: 'This tweet is already in your bookmarks',
      })
      expect(
        await testInstance.db
          .select()
          .from(schema.bookmarks)
          .where(
            and(
              eq(schema.bookmarks.userId, 'user-123'),
              eq(schema.bookmarks.platform, 'twitter'),
              eq(schema.bookmarks.id, '123456789'),
            ),
          ),
      ).toHaveLength(1)

      const media = await testInstance.db
        .select()
        .from(schema.bookmarkMedia)
        .where(
          and(
            eq(schema.bookmarkMedia.userId, 'user-123'),
            eq(schema.bookmarkMedia.platform, 'twitter'),
            eq(schema.bookmarkMedia.bookmarkId, '123456789'),
          ),
        )
      expect(media).toHaveLength(1)
      expect(media[0].id).toBe('winner-photo')

      const links = await testInstance.db
        .select()
        .from(schema.bookmarkLinks)
        .where(
          and(
            eq(schema.bookmarkLinks.userId, 'user-123'),
            eq(schema.bookmarkLinks.platform, 'twitter'),
            eq(schema.bookmarkLinks.bookmarkId, '123456789'),
            eq(schema.bookmarkLinks.expandedUrl, overlappingArticleUrl),
          ),
        )
      expect(links).toHaveLength(1)
      expect(links[0]).toMatchObject({
        originalUrl: 'https://t.co/article',
        linkType: 'article',
        domain: 'x.com',
        previewTitle: 'Complete article title',
        previewDescription: 'Complete article description',
        previewImageUrl: 'https://pbs.twimg.com/article-cover.jpg',
      })
      expect(links[0].contentJson).toContain('Full article body')
      expect(metrics.bookmarkAdded).not.toHaveBeenCalled()
      expect(await testInstance.db.select().from(schema.activity)).toHaveLength(0)
    })
  })

  describe('Category detection', () => {
    it('categorizes video tweets as video', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(mockTweetWithVideo),
      })

      const { POST } = await import('@/app/api/tweets/add/route')
      const response = await POST(
        createRequest({ url: 'https://twitter.com/user/status/123456789' }),
      )

      expect(response.status).toBe(200)
      const data = await response.json()
      expect(data.bookmark.category).toBe('video')
    })

    it('categorizes photo tweets as photo', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(mockTweetWithPhoto),
      })

      const { POST } = await import('@/app/api/tweets/add/route')
      const response = await POST(
        createRequest({ url: 'https://twitter.com/user/status/123456789' }),
      )

      expect(response.status).toBe(200)
      const data = await response.json()
      expect(data.bookmark.category).toBe('photo')
    })

    it('categorizes article tweets as article', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(mockTweetWithArticle),
      })

      const { POST } = await import('@/app/api/tweets/add/route')
      const response = await POST(
        createRequest({ url: 'https://twitter.com/user/status/123456789' }),
      )

      expect(response.status).toBe(200)
      const data = await response.json()
      expect(data.bookmark.category).toBe('article')
    })

    it('categorizes plain text tweets as text', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(mockTweetData),
      })

      const { POST } = await import('@/app/api/tweets/add/route')
      const response = await POST(
        createRequest({ url: 'https://twitter.com/user/status/123456789' }),
      )

      expect(response.status).toBe(200)
      const data = await response.json()
      expect(data.bookmark.category).toBe('text')
    })
  })

  describe('Source tracking', () => {
    it('defaults source to manual', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(mockTweetData),
      })

      const { POST } = await import('@/app/api/tweets/add/route')
      await POST(createRequest({ url: 'https://twitter.com/user/status/123456789' }))

      const [bookmark] = await testInstance.db
        .select()
        .from(schema.bookmarks)
        .where(and(eq(schema.bookmarks.userId, 'user-123'), eq(schema.bookmarks.id, '123456789')))

      expect(bookmark.source).toBe('manual')
    })

    it('accepts url_prefix source', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(mockTweetData),
      })

      const { POST } = await import('@/app/api/tweets/add/route')
      await POST(
        createRequest({ url: 'https://twitter.com/user/status/123456789', source: 'url_prefix' }),
      )

      const [bookmark] = await testInstance.db
        .select()
        .from(schema.bookmarks)
        .where(and(eq(schema.bookmarks.userId, 'user-123'), eq(schema.bookmarks.id, '123456789')))

      expect(bookmark.source).toBe('url_prefix')
    })
  })

  describe('Media processing', () => {
    it('saves media attachments', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(mockTweetWithPhoto),
      })

      const { POST } = await import('@/app/api/tweets/add/route')
      await POST(createRequest({ url: 'https://twitter.com/user/status/123456789' }))

      const media = await testInstance.db
        .select()
        .from(schema.bookmarkMedia)
        .where(eq(schema.bookmarkMedia.bookmarkId, '123456789'))

      expect(media).toHaveLength(1)
      expect(media[0].mediaType).toBe('photo')
    })
  })

  describe('Link processing', () => {
    it('consolidates repeated expanded URLs without rolling back the manual save', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(mockTweetWithRepeatedLinks),
      })

      const { POST } = await import('@/app/api/tweets/add/route')
      const response = await POST(createRequest({ url: 'https://x.com/testuser/status/123456789' }))

      expect(response.status).toBe(200)
      expect((await response.json()).success).toBe(true)

      const links = await testInstance.db
        .select()
        .from(schema.bookmarkLinks)
        .where(
          and(
            eq(schema.bookmarkLinks.userId, 'user-123'),
            eq(schema.bookmarkLinks.platform, 'twitter'),
            eq(schema.bookmarkLinks.bookmarkId, '123456789'),
            eq(schema.bookmarkLinks.expandedUrl, repeatedLinkUrl),
          ),
        )
      expect(links).toHaveLength(1)
    })

    it('merges article metadata with a sparse direct-link duplicate', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(mockTweetWithOverlappingArticleLink),
      })

      const { POST } = await import('@/app/api/tweets/add/route')
      const response = await POST(createRequest({ url: 'https://x.com/testuser/status/123456789' }))

      expect(response.status).toBe(200)
      expect((await response.json()).success).toBe(true)

      const [link] = await testInstance.db
        .select()
        .from(schema.bookmarkLinks)
        .where(
          and(
            eq(schema.bookmarkLinks.userId, 'user-123'),
            eq(schema.bookmarkLinks.platform, 'twitter'),
            eq(schema.bookmarkLinks.bookmarkId, '123456789'),
            eq(schema.bookmarkLinks.expandedUrl, overlappingArticleUrl),
          ),
        )
      expect(link).toMatchObject({
        originalUrl: 'https://t.co/article',
        linkType: 'article',
        domain: 'x.com',
        previewTitle: 'Complete article title',
        previewDescription: 'Complete article description',
        previewImageUrl: 'https://pbs.twimg.com/article-cover.jpg',
      })
      expect(link.contentJson).toContain('Full article body')
    })
  })

  describe('Quote tweet handling', () => {
    it('saves quote tweets with quoteContext and quotedTweetId', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(mockQuoteTweet),
      })

      const { POST } = await import('@/app/api/tweets/add/route')
      const response = await POST(
        createRequest({ url: 'https://twitter.com/quoter/status/999888777' }),
      )

      expect(response.status).toBe(200)
      const data = await response.json()
      expect(data.bookmark.isQuote).toBe(true)
      expect(data.bookmark.quotedTweetId).toBe('111222333')
      expect(data.bookmark.quoteContext).toBeTruthy()

      // Verify quoteContext contains the quoted tweet data
      const quoteContext = JSON.parse(data.bookmark.quoteContext)
      expect(quoteContext.tweetId).toBe('111222333')
      expect(quoteContext.author).toBe('originalauthor')
      expect(quoteContext.text).toBe('This is the original quoted tweet with important content')
    })

    it('saves quoted tweet as separate bookmark', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(mockQuoteTweet),
      })

      const { POST } = await import('@/app/api/tweets/add/route')
      await POST(createRequest({ url: 'https://twitter.com/quoter/status/999888777' }))

      // Check that the quoted tweet was saved as its own bookmark
      const quotedBookmark = await testInstance.db
        .select()
        .from(schema.bookmarks)
        .where(and(eq(schema.bookmarks.userId, 'user-123'), eq(schema.bookmarks.id, '111222333')))

      expect(quotedBookmark).toHaveLength(1)
      expect(quotedBookmark[0].author).toBe('originalauthor')
      expect(quotedBookmark[0].text).toBe(
        'This is the original quoted tweet with important content',
      )
      expect(quotedBookmark[0].source).toBe('quoted')
    })

    it('saves media from quoted tweet', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(mockQuoteTweet),
      })

      const { POST } = await import('@/app/api/tweets/add/route')
      await POST(createRequest({ url: 'https://twitter.com/quoter/status/999888777' }))

      // Check that media from the quoted tweet was saved
      const quotedMedia = await testInstance.db
        .select()
        .from(schema.bookmarkMedia)
        .where(eq(schema.bookmarkMedia.bookmarkId, '111222333'))

      expect(quotedMedia).toHaveLength(1)
      expect(quotedMedia[0].mediaType).toBe('photo')
      expect(quotedMedia[0].originalUrl).toBe('https://pbs.twimg.com/quoted-photo.jpg')
    })

    it('does not duplicate quoted tweet if already exists', async () => {
      // Pre-insert the quoted tweet
      await testInstance.db.insert(schema.bookmarks).values({
        id: '111222333',
        userId: 'user-123',
        author: 'originalauthor',
        text: 'Existing quoted tweet',
        tweetUrl: 'https://x.com/originalauthor/status/111222333',
        processedAt: new Date().toISOString(),
      })

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(mockQuoteTweet),
      })

      const { POST } = await import('@/app/api/tweets/add/route')
      await POST(createRequest({ url: 'https://twitter.com/quoter/status/999888777' }))

      // Should still have only one quoted tweet (no duplicate)
      const quotedBookmarks = await testInstance.db
        .select()
        .from(schema.bookmarks)
        .where(and(eq(schema.bookmarks.userId, 'user-123'), eq(schema.bookmarks.id, '111222333')))

      expect(quotedBookmarks).toHaveLength(1)
      // Original text should be preserved (not overwritten)
      expect(quotedBookmarks[0].text).toBe('Existing quoted tweet')
    })
  })

  describe('Tweet with both media AND quote', () => {
    it('saves both media and quote context for combined tweets', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(mockTweetWithMediaAndQuote),
      })

      const { POST } = await import('@/app/api/tweets/add/route')
      const response = await POST(
        createRequest({ url: 'https://twitter.com/mediaandquoter/status/555666777' }),
      )

      expect(response.status).toBe(200)
      const data = await response.json()

      // Should be marked as both a photo (category) and a quote
      expect(data.bookmark.category).toBe('photo')
      expect(data.bookmark.isQuote).toBe(true)
      expect(data.bookmark.quotedTweetId).toBe('888999000')
      expect(data.bookmark.quoteContext).toBeTruthy()
    })

    it('saves main tweet media for combined tweets', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(mockTweetWithMediaAndQuote),
      })

      const { POST } = await import('@/app/api/tweets/add/route')
      await POST(createRequest({ url: 'https://twitter.com/mediaandquoter/status/555666777' }))

      // Check that main tweet's media was saved
      const mainMedia = await testInstance.db
        .select()
        .from(schema.bookmarkMedia)
        .where(eq(schema.bookmarkMedia.bookmarkId, '555666777'))

      expect(mainMedia).toHaveLength(2)
      expect(mainMedia[0].mediaType).toBe('photo')
      expect(mainMedia[0].originalUrl).toBe('https://pbs.twimg.com/main-photo-1.jpg')
      expect(mainMedia[1].originalUrl).toBe('https://pbs.twimg.com/main-photo-2.jpg')
    })

    it('saves quoted tweet as separate bookmark with its media', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(mockTweetWithMediaAndQuote),
      })

      const { POST } = await import('@/app/api/tweets/add/route')
      await POST(createRequest({ url: 'https://twitter.com/mediaandquoter/status/555666777' }))

      // Check quoted tweet was saved as separate bookmark
      const [quotedBookmark] = await testInstance.db
        .select()
        .from(schema.bookmarks)
        .where(and(eq(schema.bookmarks.userId, 'user-123'), eq(schema.bookmarks.id, '888999000')))

      expect(quotedBookmark).toBeTruthy()
      expect(quotedBookmark.author).toBe('quoteduser')
      expect(quotedBookmark.text).toBe('This is the quoted tweet content')
      expect(quotedBookmark.source).toBe('quoted')

      // Check quoted tweet's media was saved
      const quotedMedia = await testInstance.db
        .select()
        .from(schema.bookmarkMedia)
        .where(eq(schema.bookmarkMedia.bookmarkId, '888999000'))

      expect(quotedMedia).toHaveLength(1)
      expect(quotedMedia[0].originalUrl).toBe('https://pbs.twimg.com/quoted-photo-in-combo.jpg')
    })

    it('creates three bookmarks total: main + quoted (both with media)', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(mockTweetWithMediaAndQuote),
      })

      const { POST } = await import('@/app/api/tweets/add/route')
      await POST(createRequest({ url: 'https://twitter.com/mediaandquoter/status/555666777' }))

      // Should have 2 bookmarks: main tweet and quoted tweet
      const allBookmarks = await testInstance.db
        .select()
        .from(schema.bookmarks)
        .where(eq(schema.bookmarks.userId, 'user-123'))

      expect(allBookmarks).toHaveLength(2)

      // Should have 3 media items total: 2 for main tweet, 1 for quoted tweet
      const allMedia = await testInstance.db
        .select()
        .from(schema.bookmarkMedia)
        .where(eq(schema.bookmarkMedia.userId, 'user-123'))

      expect(allMedia).toHaveLength(3)
    })
  })

  describe('Error handling', () => {
    it('says a deleted or private tweet is not available (404), not "try again"', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 404,
      })

      const { POST } = await import('@/app/api/tweets/add/route')
      const response = await POST(
        createRequest({ url: 'https://twitter.com/user/status/123456789' }),
      )

      expect(response.status).toBe(404)
      const data = await response.json()
      expect(data.error).toMatch(/no longer available/)
    })

    it('treats a 200 with no tweet and code 401 as gone too', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ code: 401, message: 'PRIVATE_TWEET', tweet: null }),
      })

      const { POST } = await import('@/app/api/tweets/add/route')
      const response = await POST(
        createRequest({ url: 'https://twitter.com/user/status/123456789' }),
      )

      expect(response.status).toBe(404)
    })

    it('handles FxTwitter server errors as a failure worth retrying', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 503,
      })

      const { POST } = await import('@/app/api/tweets/add/route')
      const response = await POST(
        createRequest({ url: 'https://twitter.com/user/status/123456789' }),
      )

      expect(response.status).toBe(500)
      const data = await response.json()
      expect(data.error).toContain('Failed to fetch tweet')
    })

    it('saves what yt-dlp describes when FxTwitter is down', async () => {
      mockFetch.mockResolvedValueOnce({ ok: false, status: 503 })
      mockYtdlpInfo.mockResolvedValueOnce({
        description: 'A billionaire trader has spent 40 years trying to delete a documentary',
        uploader: 'Veles',
        uploader_id: 'velesxbt',
        timestamp: 1784378373,
      })

      const { POST } = await import('@/app/api/tweets/add/route')
      const response = await POST(createRequest({ url: 'https://x.com/velesxbt/status/123456789' }))

      expect(response.status).toBe(200)
      expect(mockYtdlpInfo).toHaveBeenCalledWith(
        'https://x.com/velesxbt/status/123456789',
        expect.objectContaining({ timeoutMs: expect.any(Number) }),
      )
      const [row] = await testInstance.db
        .select()
        .from(schema.bookmarks)
        .where(eq(schema.bookmarks.userId, 'user-123'))
      expect(row).toMatchObject({
        author: 'velesxbt',
        authorName: 'Veles',
        text: 'A billionaire trader has spent 40 years trying to delete a documentary',
        createdAt: new Date(1784378373 * 1000).toISOString(),
      })
    })

    it('only asks yt-dlp about a gone post when the server has cookies', async () => {
      const { POST } = await import('@/app/api/tweets/add/route')
      mockFetch.mockResolvedValueOnce({ ok: false, status: 401 })
      const without = await POST(createRequest({ url: 'https://x.com/someone/status/123456789' }))
      expect(without.status).toBe(404)
      expect(mockYtdlpInfo).not.toHaveBeenCalled()

      // A protected account the cookies' account follows.
      vi.stubEnv('YTDLP_COOKIES', '/data/yt-dlp-cookies.txt')
      mockFetch.mockResolvedValueOnce({ ok: false, status: 401 })
      mockYtdlpInfo.mockResolvedValueOnce({ description: 'for followers', uploader_id: 'someone' })
      const withCookies = await POST(
        createRequest({ url: 'https://x.com/someone/status/123456789' }),
      )
      expect(withCookies.status).toBe(200)
    })

    it('handles network errors', async () => {
      mockFetch.mockRejectedValueOnce(new Error('Network error'))

      const { POST } = await import('@/app/api/tweets/add/route')
      const response = await POST(
        createRequest({ url: 'https://twitter.com/user/status/123456789' }),
      )

      expect(response.status).toBe(500)
    })
  })
})
