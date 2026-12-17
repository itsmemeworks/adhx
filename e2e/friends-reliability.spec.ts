import { readFileSync } from 'node:fs'
import Database from 'better-sqlite3'
import { expect } from '@playwright/test'
import { authedTest as test } from './helpers'
import { FROG_POSTS, FROG_SAVER_IDS, FROG_TITLE } from './constants'
import { E2E_DB_PATH } from './env'

/** Real rendering and interaction in Chromium and mobile WebKit. All data and
 * requests stay on the isolated fixture server; no external service is touched. */
for (const viewport of [
  { width: 320, height: 568 },
  { width: 390, height: 844 },
  { width: 568, height: 320 },
  { width: 844, height: 390 },
  { width: 1024, height: 768 },
  { width: 1440, height: 900 },
]) {
  test(`live reaction recovery fits ${viewport.width}×${viewport.height}`, async ({
    page,
  }, info) => {
    test.setTimeout(90_000)
    await page.setViewportSize(viewport)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto('/now')
    const card = page
      .locator('article')
      .filter({ has: page.getByRole('heading', { name: FROG_TITLE, exact: true }) })
    const href = await card
      .getByRole('link', { name: /Tune in/ })
      .getAttribute('href', { timeout: 60_000 })
    expect(href).toBeTruthy()
    await page.goto(href!)
    const react = page.getByRole('button', { name: 'React', exact: true })
    await expect(react).toBeVisible({ timeout: 60_000 })
    const sent: Record<string, unknown>[] = []
    await page.route('**/api/moments/*/react', async (route) => {
      sent.push(route.request().postDataJSON())
      await route.fulfill({
        status: sent.length === 1 ? 503 : 200,
        contentType: 'application/json',
        body: JSON.stringify(sent.length === 1 ? { error: 'retry' } : { ok: true }),
      })
    })
    await react.click({ timeout: 10_000 })
    const dialog = page.getByRole('dialog', { name: 'React', exact: true })
    await expect(dialog).toBeVisible()
    const words = dialog.getByRole('textbox', { name: 'Say something' })
    await words.fill('Worth watching 💀')
    await dialog.getByRole('button', { name: 'Send', exact: true }).click()
    await expect(dialog.getByRole('button', { name: 'Retry', exact: true })).toBeVisible()
    await expect(words).toHaveValue('Worth watching 💀')
    await expect(dialog.getByRole('status')).toContainText('didn’t send')
    // Large text and a short landscape viewport must keep every action reachable.
    if (viewport.width === 320 || viewport.height === 390) {
      await page.addStyleTag({
        content:
          '[role="dialog"][aria-label="React"] p { font-size: 24px !important; line-height: 1.4 !important; }',
      })
    }
    const box = await dialog.boundingBox()
    expect(box!.x).toBeGreaterThanOrEqual(0)
    expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width + 1)
    expect(box!.height).toBeLessThanOrEqual(viewport.height)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      viewport.width + 1,
    )
    await page.screenshot({
      path: info.outputPath(`adhx562-web-${info.project.name}-${viewport.width}.png`),
    })
    await dialog.getByRole('button', { name: 'Retry', exact: true }).click()
    await expect(dialog).toBeHidden()
    expect(sent).toHaveLength(2)
    expect(sent[0]).toEqual(sent[1])
    const more = page
      .getByRole('navigation', { name: 'Post actions' })
      .getByRole('button', { name: 'More options' })
    await more.scrollIntoViewIfNeeded()
    const action = await more.boundingBox()
    expect(action!.y).toBeGreaterThanOrEqual(0)
    expect(action!.y + action!.height).toBeLessThanOrEqual(viewport.height + 1)
  })
}

test('processing errors show recovery without pretending the queue is empty', async ({ page }) => {
  let failing = true
  await page.route('**/api/activity/processing?*', async (route) => {
    await route.fulfill({
      status: failing ? 503 : 200,
      contentType: 'application/json',
      body: JSON.stringify({
        items: [],
        summary: {
          onTheirWay: 0,
          keeping: 0,
          learning: 0,
          needsYou: 0,
          ready: 0,
          freeBytes: null,
          processing: 'remote',
          remoteConnected: true,
        },
      }),
    })
  })
  await page.goto('/doing')
  await expect(page.getByText('Couldn’t update progress. Trying again shortly.')).toBeVisible()
  await expect(page.getByText('All kept, all learned.')).toHaveCount(0)
  failing = false
  await page.getByRole('button', { name: 'Try again', exact: true }).click()
  await expect(page.getByText('All kept, all learned.')).toBeVisible()
})

test('an open Live post becomes playable when its worker finishes', async ({ page }, info) => {
  test.slow()
  const post = FROG_POSTS[4] // One visible copy, owned by the first fixture saver.
  const db = new Database(E2E_DB_PATH, { fileMustExist: true })
  const id = post.id
  const user = FROG_SAVER_IDS[0]
  const mediaId = id + '_kept_0'
  const kept = 'e2e-completed.webm'
  const job = db
    .prepare(
      "SELECT status, bytes, updated_at FROM keep_jobs WHERE platform='twitter' AND post_id=?",
    )
    .get(id) as { status: string; bytes: number; updated_at: string } | undefined
  let applied = false
  try {
    const clip = readFileSync(new URL('./fixtures/sound.webm', import.meta.url))
    // The fixture owns the bytes. Use the real Live engine, SSE and room API.
    await page.route(`**/api/files/twitter/${id}/**`, (route) =>
      route.request().url().includes('/video-1')
        ? route.fulfill({ contentType: 'video/webm', body: clip })
        : route.fulfill({ status: 404 }),
    )
    const snapshot = await (await page.request.get('/api/moments')).json()
    const room = snapshot.moments.find((m: { title: string }) => m.title === FROG_TITLE)
    const opened = page.waitForResponse((r) => r.url().includes('/api/moments/stream?watch='))
    await page.goto(`/play?moment=${room.slug}&start=twitter:${id}`)
    await opened
    const current = page.getByRole('heading', { name: post.text, exact: true })
    const next = page.getByRole('heading', { name: FROG_POSTS[5].text, exact: true })
    await expect(current).toBeAttached()
    await page.getByRole('button', { name: 'React', exact: true }).click()
    const words = page
      .getByRole('dialog', { name: 'React', exact: true })
      .getByRole('textbox', { name: 'Say something' })
    await words.fill('Still here')
    const video = page.locator('video').first()
    await expect(video).not.toBeVisible()
    // Commit the same rows as a worker, from a separate SQLite connection.
    db.transaction(() => {
      const result = db
        .prepare(
          "UPDATE bookmarks SET category='video' WHERE user_id=? AND platform='twitter' AND id=? AND category='tweet'",
        )
        .run(user, id)
      expect(result.changes).toBe(1)
      db.prepare(
        "INSERT INTO bookmark_media(id,user_id,platform,bookmark_id,media_type,original_url,width,height,duration_ms) VALUES(?,?,'twitter',?,'video',?,320,240,4000)",
      ).run(mediaId, user, id, `https://example.org/${kept}`)
      db.prepare(
        "INSERT INTO kept_files(platform,post_id,slot,path,mime,bytes,width,height,duration_ms,created_at) VALUES('twitter',?,'video-1',?,'video/webm',?,320,240,4000,CURRENT_TIMESTAMP)",
      ).run(id, kept, clip.length)
      db.prepare(
        "INSERT INTO keep_jobs(platform,post_id,status,bytes,updated_at) VALUES('twitter',?,'done',?,?) ON CONFLICT(platform,post_id) DO UPDATE SET status='done',bytes=excluded.bytes,updated_at=excluded.updated_at",
      ).run(id, clip.length, new Date().toISOString())
    })()
    applied = true
    await expect(video).toBeVisible()
    await expect
      .poll(() => video.evaluate((el) => (el as HTMLVideoElement).readyState))
      .toBeGreaterThanOrEqual(2)
    await expect(video).toHaveAttribute('src', new RegExp(`/${id}/video-1`))
    await expect(page.getByText('Getting it ready…')).toHaveCount(0)
    await video.evaluate(async (el) => {
      const clip = el as HTMLVideoElement
      clip.muted = true
      await clip.play()
    })
    await expect
      .poll(() => video.evaluate((el) => (el as HTMLVideoElement).currentTime))
      .toBeGreaterThan(0)
    await expect(words).toHaveValue('Still here')
    await page.screenshot({ path: info.outputPath('live-file-ready.png') })
    await expect.poll(() => video.evaluate((el) => (el as HTMLVideoElement).ended)).toBe(true)
    await expect(words).toHaveValue('Still here')
    await expect(current).toBeAttached()
    await words.press('Escape')
    await expect(next).toBeAttached()
    await expect(current).not.toBeAttached()
  } finally {
    if (applied) {
      db.transaction(() => {
        if (job) {
          db.prepare(
            "UPDATE keep_jobs SET status=?,bytes=?,updated_at=? WHERE platform='twitter' AND post_id=?",
          ).run(job.status, job.bytes, job.updated_at, id)
        } else {
          db.prepare("DELETE FROM keep_jobs WHERE platform='twitter' AND post_id=?").run(id)
        }
        db.prepare("DELETE FROM kept_files WHERE platform='twitter' AND post_id=? AND path=?").run(
          id,
          kept,
        )
        db.prepare(
          "DELETE FROM bookmark_media WHERE user_id=? AND platform='twitter' AND bookmark_id=? AND id=?",
        ).run(user, id, mediaId)
        db.prepare(
          "UPDATE bookmarks SET category='tweet' WHERE user_id=? AND platform='twitter' AND id=?",
        ).run(user, id)
      })()
    }
    db.close()
  }
})
