import { expect, test, type Page } from '@playwright/test'
import { randomBytes } from 'node:crypto'
import Database from 'better-sqlite3'
import { E2E_CURATOR_ID, E2E_CURATOR_USERNAME, E2E_ORIGIN } from './constants'
import { E2E_DB_PATH } from './env'
import { addSessionCookie } from './helpers'

// Storage, including the initial feed preference, must start empty. Owner and
// guest use separate cookie jars throughout, including link previews.
test.use({ storageState: { cookies: [], origins: [] } })

async function fits(page: Page) {
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
  ).toBe(true)
}

for (const group of [true, false]) {
  test(
    group
      ? 'one link for a group, name approved in another browser'
      : 'a single invitation works once and goes straight to the feed',
    async ({ page, browser }) => {
      test.setTimeout(100_000)
      const db = new Database(E2E_DB_PATH, { fileMustExist: true })
      const owner = await browser.newContext({
        baseURL: E2E_ORIGIN,
        storageState: { cookies: [], origins: [] },
      })
      const admin = await owner.newPage()
      const username = 'invite' + randomBytes(4).toString('hex')
      const role = (
        db.prepare('SELECT role FROM users WHERE id=?').get(E2E_CURATOR_ID) as { role: string }
      ).role
      let inviteId: string | undefined
      try {
        db.prepare("UPDATE users SET role='admin' WHERE id=?").run(E2E_CURATOR_ID)
        await addSessionCookie(admin, { userId: E2E_CURATOR_ID, username: E2E_CURATOR_USERNAME })
        await admin.goto('/admin/invites')
        const created = admin.waitForResponse(
          (r) => r.url() === E2E_ORIGIN + '/api/invites' && r.request().method() === 'POST',
        )
        await admin
          .getByRole('button', { name: group ? 'Make a group link' : 'Invite one person' })
          .click()
        const res = await created
        expect(res.status()).toBe(201)
        const data = await res.json()
        inviteId = data.id
        await expect(admin.getByLabel('New invitation')).toHaveValue(data.url)
        await fits(admin)
        const link = new URL(data.url)
        expect(link.origin).toBe(E2E_ORIGIN)
        const counters = () =>
          db.prepare('SELECT uses,used_by FROM invites WHERE id=?').get(inviteId)
        const preview = await page.request.head(link.href)
        expect(preview.status()).toBe(200)
        expect(preview.headers()['set-cookie']).toBeUndefined()
        await page.goto(link.href)
        await expect(page.getByLabel('Your name')).toBeVisible()
        const audience = group
          ? 'New saves start as Just for me.'
          : 'Your friends see new saves and notes by default.'
        await expect(page.getByText(audience)).toBeVisible()
        expect(counters()).toEqual({ uses: 0, used_by: null })
        await fits(page)
        const pairCalls: string[] = []
        page.on('request', (req) => {
          if (new URL(req.url()).pathname === '/api/app/pairing') pairCalls.push(req.method())
        })
        await page.getByLabel('Your name').fill(username)
        await page.getByRole('button', { name: /Join/ }).click()
        if (group) {
          await expect(page).toHaveURL(/\/invite\/waiting$/)
          await expect(page.getByRole('heading', { name: /Waiting for/ })).toBeVisible()
          await fits(page)
          expect((await page.request.get('/api/feed/blend')).status()).toBe(401)
          // A return from the chat re-opens the waiting room, even after a refresh.
          await page.goto(link.href)
          await expect(page).toHaveURL(/\/invite\/waiting$/)
          expect(counters()).toEqual({ uses: 1, used_by: null })
          // No reload. The live admin stream should beat the 30-second fallback.
          await expect(admin.getByText(username, { exact: true })).toBeVisible({ timeout: 15_000 })
          await expect(admin.getByLabel('New invitation')).toHaveValue(data.url)
          await admin.getByRole('button', { name: 'Let them in' }).click()
        }
        await expect(page).toHaveURL(/\/invite\/done$/, { timeout: 25000 })
        await expect(page.getByText(audience, { exact: true })).toBeVisible()
        const enter = page.getByRole('link', { name: 'Open the feed' })
        await expect(enter).toBeVisible()
        await fits(page)
        expect(pairCalls).toEqual([])
        const feed = page.waitForResponse((r) => r.url().includes('/api/feed/blend?mode=lineup'))
        await enter.click()
        const feedResponse = await feed
        expect(feedResponse.ok()).toBe(true)
        expect((await feedResponse.json()).items.length).toBeGreaterThan(0)
        await expect(page.locator('[data-app-account-scope="trusted"]')).toHaveCount(1)
        await page.goto(link.href)
        await expect(page.getByRole('link', { name: 'Go to the feed' })).toBeVisible()
        await expect(page.getByLabel('Your name')).toHaveCount(0)
        const me = await (await page.request.get('/api/auth/me')).json()
        expect(me.user.username).toBe(username)
        expect(me.isAdmin).toBe(false)
        expect(me.user.privateDefault).toBe(group)
        await page.goto('/now')
        const notice = page.getByRole('note').filter({ hasText: 'You choose who sees each save.' })
        await expect(notice).toBeVisible()
        await expect(notice).toContainText('Use Just for me')
        await fits(page)
        if (group) {
          // Both Web Share Target and the iPhone Shortcut need an explicit
          // choice, even after the owner approves the new browser.
          const writes: string[] = []
          page.on('request', (request) => {
            if (request.method() === 'POST' && request.url().endsWith('/api/share/queue'))
              writes.push(request.url())
          })
          const first = 'https://x.com/e2ealice/status/9000000000000000101'
          const second = 'https://x.com/e2ebob/status/9000000000000000102'
          await page.goto('/share/receive?text=' + encodeURIComponent('Look ' + first))
          await expect(page.getByRole('radio', { name: 'Just for me' })).toBeChecked()
          await expect(page.getByText(first.slice(8), { exact: true })).toBeVisible()
          await expect(page).toHaveURL(E2E_ORIGIN + '/share/receive')
          await page.getByText('Everyone here', { exact: true }).click()
          await page.goto('/share/receive#url=' + encodeURIComponent(second))
          await expect(page.getByText(second.slice(8), { exact: true })).toBeVisible()
          await expect(page.getByRole('button', { name: 'Save just for me' })).toBeVisible()
          await expect(page).toHaveURL(E2E_ORIGIN + '/share/receive')
          await fits(page)
          expect(writes).toEqual([])

          // A failed write must not promise a new audience. A successful
          // change should also be reflected on a return to the welcome page.
          await page.goto('/settings')
          const setting = page.getByRole('switch', { name: 'Just for me by default' })
          await expect(setting).toBeChecked()
          await expect(page.getByText('New saves start private.')).toBeVisible()
          const blocked = Promise.withResolvers<void>()
          await page.route('**/api/preferences', async (route) => {
            if (route.request().method() !== 'PATCH') return route.continue()
            await blocked.promise
            await route.fulfill({ status: 503 })
          })
          try {
            await setting.click()
            await expect(setting).toBeDisabled()
            await expect(setting).toBeChecked()
          } finally {
            blocked.resolve()
          }
          await expect(page.getByText(/Couldn’t confirm the change/)).toBeVisible()
          await expect(setting).toBeChecked()
          await expect(page.getByText('New saves start private.')).toBeVisible()
          await page.unroute('**/api/preferences')
          // Settings can still be loading an earlier snapshot of this account.
          // Assert on the refresh issued after the preference write succeeded.
          const write = page.waitForResponse(
            (r) =>
              r.url() === E2E_ORIGIN + '/api/preferences' &&
              r.request().method() === 'PATCH' &&
              r.ok(),
          )
          const refresh = write.then(() =>
            page.waitForRequest((r) => r.url() === E2E_ORIGIN + '/api/auth/me'),
          )
          await setting.click()
          await expect(setting).not.toBeChecked()
          const response = await (await refresh).response()
          expect((await response!.json()).user.privateDefault).toBe(false)
          await expect(page.getByText(/Couldn’t confirm the change/)).toHaveCount(0)
          await expect(page.getByText('New saves are shared with your friends.')).toBeVisible()
          await page.goto('/invite/done')
          await expect(
            page.getByText('Your friends see new saves and notes by default.'),
          ).toBeVisible()
          await expect(page.getByText(audience)).toHaveCount(0)
        }
        expect(pairCalls).toEqual([])
        if (group) expect(counters()).toEqual({ uses: 1, used_by: null })
        else {
          const outsider = await browser.newContext({ storageState: { cookies: [], origins: [] } })
          try {
            expect((await outsider.request.get(link.href)).status()).toBe(410)
          } finally {
            await outsider.close()
          }
        }
      } finally {
        await owner.close()
        db.transaction(() => {
          db.prepare('UPDATE users SET role=? WHERE id=?').run(role, E2E_CURATOR_ID)
          if (inviteId) {
            const claim = db
              .prepare(
                'SELECT used_by AS id FROM invites WHERE (id=? OR group_id=?) AND used_by IS NOT NULL',
              )
              .get(inviteId, inviteId) as { id: string } | undefined
            if (claim) {
              db.prepare('DELETE FROM user_identities WHERE user_id=?').run(claim.id)
              db.prepare('DELETE FROM users WHERE username=? AND id=?').run(username, claim.id)
            }
            db.prepare('DELETE FROM invites WHERE group_id=? OR id=?').run(inviteId, inviteId)
          }
        })()
        db.close()
      }
    },
  )
}
