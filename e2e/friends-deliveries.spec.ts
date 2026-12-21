import { expect, test, type Page } from '@playwright/test'
import { randomBytes } from 'node:crypto'
import { copyFileSync, mkdirSync, statSync, unlinkSync } from 'node:fs'
import { dirname, join } from 'node:path'
import Database from 'better-sqlite3'
import { E2E_CURATOR_ID, E2E_CURATOR_USERNAME, E2E_ORIGIN } from './constants'
import { E2E_DB_PATH } from './env'
import { addSessionCookie } from './helpers'

test.use({ storageState: { cookies: [], origins: [] } })

// Do not time Playwright's polling interval or log a URL, ID or private message.
// Use the same browser clock across both a hard navigation and a client transition.
const measure = process.env.ADHX_TIMINGS === '1'
const browserClock = (page: Page) => page.evaluate(() => performance.timeOrigin + performance.now())

async function firstPlay(page: Page, mark: string, start: number) {
  await page.waitForFunction((name) => performance.getEntriesByName(name, 'mark').length > 0, mark)
  const end = await page.evaluate((name) => {
    const [entry] = performance.getEntriesByName(name, 'mark')
    return performance.timeOrigin + entry.startTime
  }, mark)
  return Math.round(end - start)
}

async function fits(page: Page, label: string) {
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
  ).toBe(true)
  if (process.env.ADHX_QA_DIR)
    await page.screenshot({
      path: join(process.env.ADHX_QA_DIR, label + '-' + test.info().project.name + '.png'),
    })
}

// Independent accounts, genuine kept files and a real recipient stream.
// Do not replace network membership checks, player or feed with mocks.
test('a personal welcome, private delivery and history after watching', async ({
  browser,
  page,
  hasTouch,
}) => {
  test.setTimeout(150000)
  const db = new Database(E2E_DB_PATH, { fileMustExist: true })
  const owner = await browser.newContext({
    baseURL: E2E_ORIGIN,
    storageState: { cookies: [], origins: [] },
  })
  const admin = await owner.newPage()
  const username = 'friend' + randomBytes(4).toString('hex')
  const source = 'delivery-' + username + '.webm'
  const cover = 'delivery-' + username + '.png'
  const media = join(dirname(E2E_DB_PATH), 'media')
  const file = join(media, source)
  const poster = join(media, cover)
  mkdirSync(media, { recursive: true })
  // Same four seconds of real VP8 as the sound suite, without an audio
  // device on the CI runner. Recreate with the following command in fixtures.
  // ffmpeg -i sound.webm -map 0:v:0 -c:v copy -an -map_metadata -1 -fflags +bitexact silent.webm
  copyFileSync(new URL('./fixtures/silent.webm', import.meta.url), file)
  // The browser job has no FFmpeg. Use a real retained poster just like
  // a server whose media worker has finished, including the thumbnail route.
  copyFileSync(new URL('../public/icon-192.png', import.meta.url), poster)
  const bytes = statSync(file).size
  const posterBytes = statSync(poster).size
  // Every run owns its rows even if a process dies during a previous run.
  const prefix = String(Date.now()) + String(randomBytes(2).readUInt16BE()).padStart(5, '0')
  const ids = [1, 2, 3, 4].map((n) => prefix + n)
  const role = (
    db.prepare('SELECT role FROM users WHERE id=?').get(E2E_CURATOR_ID) as { role: string }
  ).role
  let invitation = ''
  let recipient = ''
  try {
    db.prepare("UPDATE users SET role='admin' WHERE id=?").run(E2E_CURATOR_ID)
    db.transaction(() => {
      ids.forEach((id, index) => {
        const privateClip = index === 3
        const at = new Date(Date.now() - index * 1000).toISOString()
        db.prepare(
          "INSERT INTO bookmarks(user_id,platform,id,author,text,tweet_url,processed_at,created_at,category,source,is_private,note) VALUES(?,'twitter',?,'clipmaker',?,?,?,?,'video','manual',?,?)",
        ).run(
          E2E_CURATOR_ID,
          id,
          'Club clip ' + (index + 1),
          'https://x.com/clipmaker/status/' + id,
          at,
          at,
          privateClip ? 1 : 0,
          privateClip ? 'my personal note' : null,
        )
        db.prepare(
          "INSERT INTO bookmark_media(id,user_id,platform,bookmark_id,media_type,original_url,width,height,duration_ms) VALUES(?,?,'twitter',?,'video',?,180,320,4000)",
        ).run(id + '_video', E2E_CURATOR_ID, id, 'https://example.org/' + source)
        db.prepare(
          "INSERT INTO kept_files(platform,post_id,slot,path,mime,bytes,width,height,duration_ms,created_at) VALUES('twitter',?,'video-1',?,'video/webm',?,180,320,4000,?)",
        ).run(id, source, bytes, at)
        db.prepare(
          "INSERT INTO kept_files(platform,post_id,slot,path,mime,bytes,width,height,created_at) VALUES('twitter',?,'poster',?,'image/png',?,192,192,?)",
        ).run(id, cover, posterBytes, at)
        db.prepare(
          "INSERT INTO keep_jobs(platform,post_id,status,bytes,updated_at) VALUES('twitter',?,'done',?,?)",
        ).run(id, bytes, at)
      })
    })()
    await addSessionCookie(admin, { userId: E2E_CURATOR_ID, username: E2E_CURATOR_USERNAME })
    await admin.goto('/admin/invites')
    await admin.getByRole('button', { name: /Pick a personal welcome/ }).click()
    await expect(admin.getByText('Club clip 1', { exact: true })).toBeVisible()
    await expect(admin.getByText('Club clip 4', { exact: true })).toHaveCount(0)
    for (const index of [2, 1, 3]) {
      await admin.getByRole('button', { name: new RegExp('Club clip ' + index) }).click()
    }
    await admin.getByLabel('Personal message for video 1').fill('Exactly that shot from Sunday')
    await fits(admin, 'picker')
    const create = admin.waitForResponse(
      (r) => r.url().endsWith('/api/invites') && r.request().method() === 'POST',
    )
    await admin.getByRole('button', { name: 'Invite one person' }).click()
    const result = await create
    expect(result.status()).toBe(201)
    const data = await result.json()
    invitation = data.id
    const timings: Record<string, number> = {}
    if (measure) {
      await page.addInitScript(
        ([first, second]) => {
          document.addEventListener(
            'playing',
            (e) => {
              if (!(e.target instanceof HTMLVideoElement)) return
              const src = e.target.currentSrc
              const name = src.includes('/' + first + '/')
                ? 'first-pick'
                : src.includes('/' + second + '/')
                  ? 'second-pick'
                  : null
              if (name && !performance.getEntriesByName(name, 'mark').length) performance.mark(name)
            },
            true,
          )
        },
        [ids[1], ids[0]],
      )
    }
    await page.goto(data.url)
    await page.getByLabel('Your name').fill(username)
    await page.getByRole('button', { name: /Join/ }).click()
    const enter = page.getByRole('link', { name: 'Open the feed' })
    await expect(enter).toBeVisible()
    recipient = (await (await page.request.get('/api/auth/me')).json()).user.id
    const connected = page.waitForResponse((r) => r.url().includes('/api/feed/blend?inbox=1'))
    const lineup = page.waitForResponse((r) => r.url().includes('/api/feed/blend?mode=lineup'))
    const startup: string[] = []
    const onStartup = (r: { url(): string }) => startup.push(new URL(r.url()).pathname)
    page.on('request', onStartup)
    const firstAt = measure ? await browserClock(page) : 0
    await enter.click()
    expect(
      (await (await lineup).json()).items.slice(0, 3).map((p: { id: string }) => p.id),
    ).toEqual([ids[1], ids[0], ids[2]])
    await expect(page.getByRole('heading', { name: /picked these for you/ })).toBeVisible()
    await expect(
      page.getByRole('button', { name: /Exactly that shot from Sunday/ }).first(),
    ).toBeVisible()
    const first = page.locator('video[src*="' + ids[1] + '"]').first()
    await expect
      .poll(() => first.evaluate((n) => (n as HTMLVideoElement).readyState))
      .toBeGreaterThanOrEqual(2)
    if (measure) timings.firstPlay = await firstPlay(page, 'first-pick', firstAt)
    page.off('request', onStartup)
    // A client navigation can reuse the invitation's account check. A new
    // document needs one, shared between the shell and the reading settings.
    expect(startup.filter((p) => p === '/api/auth/me').length).toBeLessThanOrEqual(1)
    expect(startup.filter((p) => ['/', '/channels', '/now', '/search'].includes(p))).toEqual([])
    const uiFace = await page.evaluate(() => {
      const body = getComputedStyle(document.body)
      const firstFace = (value: string) => value.split(',')[0].trim().replace(/["']/g, '')
      const ui = firstFace(body.getPropertyValue('--font-hanken-grotesk'))
      return !!ui && firstFace(body.fontFamily) === ui
    })
    expect(uiFace).toBe(true)
    await first.evaluate((n) => (n as HTMLVideoElement).pause())
    await fits(page, 'welcome')
    const swipeAt = measure ? await browserClock(page) : 0
    const pick = page.getByRole('button', { name: 'Play pick 2 of 3' })
    if (hasTouch) await pick.tap()
    else await pick.click()
    await expect(pick).toHaveAttribute('aria-pressed', 'true')
    await expect
      .poll(() =>
        page
          .locator('video[src*="' + ids[0] + '"]')
          .first()
          .evaluate((n) => (n as HTMLVideoElement).readyState),
      )
      .toBeGreaterThanOrEqual(2)
    if (measure) timings.nextPick = await firstPlay(page, 'second-pick', swipeAt)
    const second = page.locator('video[src*="' + ids[0] + '"]').first()
    await expect(second).toBeVisible()
    await second.evaluate((n) => (n as HTMLVideoElement).pause())
    const save = page
      .getByRole('region', { name: 'Your welcome' })
      .getByRole('button', { name: 'Save just for me', exact: true })
    await expect(save).toBeVisible()
    await expect(save).toBeEnabled()
    const [keep] = await Promise.all([
      page.waitForResponse(
        (r) => r.url().endsWith('/api/posts/send') && r.request().method() === 'POST',
        { timeout: 20000 },
      ),
      hasTouch ? save.tap() : save.click(),
    ])
    expect(keep.request().postDataJSON()).toMatchObject({ id: ids[0], keep: true, private: true })
    expect(await keep.json()).toMatchObject({ saved: true, private: true })
    await expect(
      page.getByRole('region', { name: 'Your welcome' }).getByText('Saved', { exact: true }),
    ).toBeVisible()
    await connected
    const privateId = ids[3]
    const fileUrl = '/api/files/twitter/' + privateId + '/video-1'
    const range = () =>
      page.request.get(fileUrl, { headers: { Range: 'bytes=0-1' }, maxRedirects: 0 })
    expect((await range()).status()).not.toBe(206)
    const params = {
      platform: 'twitter',
      id: privateId,
      to: [username],
      direct: true,
      note: 'This one is for Thursday',
    }
    const sentAt = Date.now()
    const send = await admin.request.post('/api/posts/send', { data: params })
    expect(await send.json()).toMatchObject({ sent: [username] })
    const arrival = page.getByRole('button', { name: 'New in Sent to me' })
    await expect(arrival).toBeVisible()
    if (measure) timings.arrival = Date.now() - sentAt
    const welcome = await page.getByRole('region', { name: 'Your welcome' }).boundingBox()
    const prompt = await arrival.boundingBox()
    if (welcome && prompt) expect(prompt.y).toBeGreaterThanOrEqual(welcome.y + welcome.height - 1)
    await fits(page, 'arrival')
    const ready = await range()
    expect(ready.status()).toBe(206)
    expect(ready.headers()['cache-control']).toContain('no-store')
    expect((await ready.body()).length).toBe(2)
    const history = page.waitForResponse((r) => r.url().includes('/api/feed/blend?mode=sent'))
    await arrival.click()
    const body = await (await history).json()
    expect(body.items[0]).toMatchObject({ id: privateId, directOnly: true, savers: [] })
    expect(JSON.stringify(body)).not.toContain('my personal note')
    await expect(page.getByText(/This one is for Thursday/).first()).toBeVisible()
    await expect(page.getByRole('button', { name: 'React', exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Share', exact: true })).toHaveCount(0)
    // Hold the private post while the real view receipt is batched. A short
    // fixture can otherwise finish and advance during a slow database poll.
    const only = page.locator('video[src*="' + privateId + '"]').first()
    const hold = async () => {
      await expect
        .poll(() => only.evaluate((n) => (n as HTMLVideoElement).readyState))
        .toBeGreaterThanOrEqual(2)
      await only.evaluate((n) => (n as HTMLVideoElement).pause())
    }
    await hold()
    await fits(page, 'sent')
    // Let the real player's dwell timer and durable outbox submit the view.
    // This post must leave New without losing its history or identifying the viewer.
    const seen = db.prepare(`SELECT s.seen_at, v.is_private FROM post_sends s
      JOIN post_views v ON v.user_id=s.to_user_id AND v.platform=s.platform AND v.post_id=s.post_id
      WHERE s.to_user_id=? AND s.platform=? AND s.post_id=?`)
    await expect
      .poll(() => seen.get(recipient, 'twitter', privateId), { timeout: 20000 })
      .toMatchObject({ seen_at: expect.any(String), is_private: 1 })
    const press = async (name: string) => {
      const button = page.getByRole('button', { name, exact: true })
      if (hasTouch) await button.tap({ timeout: 15000 })
      else await button.click({ timeout: 15000 })
    }
    await press('Search Sent to me')
    const box = page.getByRole('searchbox', { name: 'Search Sent to me' })
    await box.fill('thursday')
    const filtered = page.waitForResponse(
      (r) => r.url().includes('/api/feed/blend?mode=sent') && r.url().includes('q=thursday'),
    )
    const searchAt = Date.now()
    await box.press('Enter')
    expect((await (await filtered).json()).items).toHaveLength(1)
    await expect(page.getByText(/This one is for Thursday/).first()).toBeVisible()
    if (measure) timings.inboxSearch = Date.now() - searchAt
    await hold()
    await fits(page, 'filtered')
    // With one matching post, a single skip reaches the end. Exercise the
    // actual tap target there without racing the loading of multiple sources.
    const end = page.getByText('That’s everything sent to you', { exact: true })
    await page.keyboard.press('ArrowRight')
    await expect(end).toBeVisible()
    await fits(page, 'sent-end')
    await press('thursday')
    await expect(box).toHaveValue('thursday')
    await box.press('Escape')
    await expect(box).toBeHidden()
    await expect(end).toBeVisible()
    // Replaying a single result must restart the same player from a known pause.
    await press('Play again')
    await expect(end).toBeHidden()
    await expect
      .poll(() =>
        only.evaluate((n) => {
          const video = n as HTMLVideoElement
          return !video.paused && video.currentTime > 0
        }),
      )
      .toBe(true)
    const revoke = await admin.request.post('/api/posts/send', {
      data: { ...params, revoke: true },
    })
    expect(revoke.ok()).toBe(true)
    expect((await range()).status()).not.toBe(206)
    await expect(page.getByText(/This one is for Thursday/)).toHaveCount(0)
    const removed = await page.request.get('/api/feed/blend?mode=sent&q=thursday')
    expect((await removed.json()).items).toEqual([])
    await page.goto('/play?feed=weekly')
    const highlights = page.getByText(/Weekly highlights/).first()
    await expect(highlights).toBeVisible()
    await fits(page, 'weekly')
    await page.goto(
      '/share/receive?url=' + encodeURIComponent('https://x.com/clipmaker/status/' + ids[2]),
    )
    await page.getByText('One friend', { exact: true }).click()
    await page.getByText('@' + E2E_CURATOR_USERNAME, { exact: true }).click()
    await page.getByLabel('Private message').fill('See you on Friday')
    await fits(page, 'audience')
    const queued = page.waitForResponse(
      (r) => r.url().endsWith('/api/share/queue') && r.request().method() === 'POST',
    )
    const submitAt = Date.now()
    await page.getByRole('button', { name: 'Save and send to @' + E2E_CURATOR_USERNAME }).click()
    expect((await queued).status()).toBe(202)
    await expect(page.getByText('Queued', { exact: true })).toBeVisible()
    if (measure) {
      timings.queueReceipt = Date.now() - submitAt
      console.log('Friends timings (ms)', test.info().project.name, JSON.stringify(timings))
      await test.info().attach('friends-timings.json', {
        body: JSON.stringify(timings),
        contentType: 'application/json',
      })
    }
    await expect(page.getByText(/Saved privately and sent to/)).toBeVisible({ timeout: 25000 })
    const check = await admin.request.get('/api/feed/blend?mode=sent&q=friday')
    expect((await check.json()).items[0]?.id).toBe(ids[2])
  } finally {
    // Context teardown can fail after a browser crash. Clean the shared
    // fixture database and restore the curator's role before awaiting it.
    db.transaction(() => {
      db.prepare('UPDATE users SET role=? WHERE id=?').run(role, E2E_CURATOR_ID)
      const guest =
        recipient ||
        (
          db.prepare('SELECT id FROM users WHERE username=?').get(username) as
            { id: string } | undefined
        )?.id
      if (guest) {
        for (const table of [
          'user_identities',
          'post_views',
          'user_preferences',
          'phone_save_queue',
          'post_watch_counts',
        ])
          db.prepare('DELETE FROM ' + table + ' WHERE user_id=?').run(guest)
        db.prepare('DELETE FROM post_sends WHERE from_user_id=? OR to_user_id=?').run(guest, guest)
      }
      if (invitation) db.prepare('DELETE FROM invites WHERE id=?').run(invitation)
      for (const id of ids) {
        for (const table of ['kept_files', 'keep_jobs'])
          db.prepare('DELETE FROM ' + table + " WHERE platform='twitter' AND post_id=?").run(id)
        db.prepare(
          "DELETE FROM bookmark_media WHERE platform='twitter' AND bookmark_id=? AND user_id IN (?,?)",
        ).run(id, E2E_CURATOR_ID, guest ?? '')
        db.prepare(
          "DELETE FROM bookmarks WHERE platform='twitter' AND id=? AND user_id IN (?,?)",
        ).run(id, E2E_CURATOR_ID, guest ?? '')
      }
      if (guest) db.prepare('DELETE FROM users WHERE id=? AND username=?').run(guest, username)
    })()
    db.close()
    unlinkSync(file)
    unlinkSync(poster)
    await owner.close()
  }
})
