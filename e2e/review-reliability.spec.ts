import { readFileSync } from 'node:fs'
import { expect } from '@playwright/test'
import { authedTest as test } from './helpers'

const clip = readFileSync(new URL('./fixtures/sound.webm', import.meta.url))
const item = (n: number) => ({
  saved: true,
  matched: [],
  post: {
    id: `review-${n}`,
    platform: 'twitter',
    author: `review${n}`,
    authorName: `Review ${n}`,
    authorProfileImageUrl: null,
    text: `Review caption ${n}`,
    tweetUrl: `https://x.com/review${n}/status/${n}`,
    processedAt: '2026-10-21T09:00:00Z',
    isArchived: false,
    links: null,
    tags: [],
    media: [
      {
        id: `media-${n}`,
        mediaType: 'video',
        width: 320,
        height: 240,
        durationMs: 4000,
        url: `/api/files/twitter/review-${n}/video-1`,
        thumbnailUrl: null,
      },
    ],
  },
})

for (const viewport of [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
]) {
  test(`reactions paging and original sheet hold the real video at ${viewport.width}px`, async ({
    page,
  }, info) => {
    await page.setViewportSize(viewport)
    await page.route('**/api/posts/reacted?*', (route) => {
      const offset = Number(new URL(route.request().url()).searchParams.get('offset') ?? 0)
      return route.fulfill({
        json: {
          name: 'Reactions',
          items: offset === 0 ? Array.from({ length: 50 }, (_, i) => item(i + 1)) : [item(51)],
          total: 51,
          nextOffset: offset === 0 ? 50 : null,
        },
      })
    })
    await page.route('**/api/files/twitter/review-*/video-1*', (route) =>
      route.fulfill({ contentType: 'video/webm', body: clip }),
    )
    await page.route('**/api/activity/processing/posts?*', (route) =>
      route.fulfill({ json: { posts: [] } }),
    )
    await page.goto('/play?reacted=1&start=twitter:review-50')
    const video = page.locator('video').first()
    await expect(video).toBeVisible()
    await video.evaluate(async (element) => {
      const v = element as HTMLVideoElement
      v.loop = true
      v.currentTime = 0
      await v.play()
      ;(window as unknown as { reviewVideo: HTMLVideoElement }).reviewVideo = v
    })
    await expect.poll(() => video.evaluate((v) => (v as HTMLVideoElement).paused)).toBe(false)
    await page.getByRole('button', { name: 'The original post on X', exact: true }).click()
    const sheet = page.getByRole('dialog', { name: 'The original post on X' })
    await expect(sheet.getByText('Review 50', { exact: true })).toBeVisible()
    await expect.poll(() => video.evaluate((v) => (v as HTMLVideoElement).paused)).toBe(true)
    await video.evaluate((v) => v.dispatchEvent(new Event('ended')))
    await expect(sheet.getByText('Review caption 50', { exact: true })).toBeVisible()
    expect(
      await video.evaluate(
        (v) => v === (window as unknown as { reviewVideo: HTMLVideoElement }).reviewVideo,
      ),
    ).toBe(true)
    await page.screenshot({
      path: info.outputPath(`adhx-nine-${info.project.name}-${viewport.width}.png`),
    })
    await sheet.getByRole('button', { name: 'Close', exact: true }).click()
    await expect(sheet).toBeHidden()
    await expect.poll(() => video.evaluate((v) => (v as HTMLVideoElement).paused)).toBe(false)
    await page.keyboard.press('ArrowRight')
    await expect(
      page
        .getByRole('region', { name: 'Now playing' })
        .getByRole('heading', { name: 'Review caption 51', exact: true }),
    ).toBeAttached()
    expect(
      await video.evaluate(
        (v) => v === (window as unknown as { reviewVideo: HTMLVideoElement }).reviewVideo,
      ),
    ).toBe(true)
  })
}

test('My saves keeps a long YouTube description off the video until the original post opens', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const description =
    'A long description belongs in the original post. '.repeat(35) + 'Last line of the description.'
  const source = item(7).post
  const post = {
    ...source,
    id: 'ytfixture01',
    platform: 'youtube',
    author: 'testchannel',
    authorName: 'Test channel',
    tweetUrl: 'https://www.youtube.com/watch?v=ytfixture01',
    text: 'A whole video\n\n' + description,
    media: [{ ...source.media[0], url: '/api/files/youtube/ytfixture01/video-1' }],
  }
  await page.route('**/api/feed?*', (r) => r.fulfill({ json: { items: [post], nextCursor: null } }))
  await page.route('**/api/files/youtube/ytfixture01/video-1*', (r) =>
    r.fulfill({ contentType: 'video/webm', body: clip }),
  )
  await page.route('**/api/activity/processing/posts?*', (r) => r.fulfill({ json: { posts: [] } }))
  await page.goto('/play?recent=1')
  const video = page.locator('video').first()
  await expect(video).toBeVisible()
  await video.evaluate((element) => {
    ;(element as HTMLVideoElement).loop = true
  })
  // The accessible caption must remain available to screen readers.
  const text = page.getByText(/Last line of the description/)
  await expect(text).toHaveCSS('width', '1px')
  await expect(text).toHaveCSS('height', '1px')
  await expect(text).toHaveClass(/sr-only/)
  const open = page.getByRole('button', { name: 'The original post on YouTube', exact: true })
  await expect(open).toBeInViewport()
  await open.click()
  const sheet = page.getByRole('dialog', { name: 'The original post on YouTube' })
  await expect(sheet).toContainText('Last line of the description.')
  await sheet.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(text).toHaveClass(/sr-only/)
  await expect(video).toBeVisible()
})
