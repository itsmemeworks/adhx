import { expect } from '@playwright/test'
import { authedTest, expectOriginalWords, expectPreviewReady } from './helpers'

const reelUrl = 'https://www.instagram.com/reel/Dc5ATuiiS0V/?igsi=dm9jdTR5cTN0dDg4'

for (const mobile of [false, true]) {
  authedTest(
    `${mobile ? 'mobile' : 'desktop'}: a failed save still lets you watch the pasted Reel`,
    async ({ page }) => {
      if (mobile) {
        await page.setViewportSize({ width: 390, height: 844 })
        await page.addInitScript(() => {
          Object.defineProperty(window, 'sessionStorage', {
            get() {
              throw new DOMException('Storage disabled', 'SecurityError')
            },
          })
        })
      }
      let uploads = 0
      const saves: URLSearchParams[] = []
      await page.route('**/api/bookmarks/add', (route) => {
        uploads++
        return route.fulfill({ status: 409, json: { error: 'Unexpected second save' } })
      })
      // No clipboard access: Paste opens a box to paste into.
      await page.addInitScript(() => {
        Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true })
      })
      await page.route('**/api/share/queue', (route) => {
        saves.push(new URLSearchParams(route.request().postData() ?? ''))
        return route.fulfill({
          status: 422,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'Instagram post not available' }),
        })
      })
      await page.goto('/now')
      const paste = page.getByRole('button', { name: 'Paste', exact: true })
      if (mobile) {
        await paste.click()
      } else {
        // Desktop pastes with ⌘V; the pill is there for keyboards, shown once focused.
        await paste.focus()
        expect((await paste.boundingBox())?.width ?? 0).toBeGreaterThan(20)
        await page.keyboard.press('Enter')
      }
      const input = page.getByPlaceholder(/Paste a (post )?link/)
      await input.fill(reelUrl)
      await input.press('Enter')
      const audience = page.getByRole('dialog', { name: 'Save to ADHX' })
      const label = mobile ? 'Just for me' : 'Everyone here'
      await audience.getByText(label, { exact: true }).click()
      await expect(audience.getByRole('radio', { name: label })).toBeChecked()
      await audience
        .getByRole('button', { name: mobile ? 'Save just for me' : 'Share with everyone' })
        .click()
      await expect(page.getByText('Couldn’t save it: Instagram post not available')).toBeVisible()
      await page.getByRole('button', { name: 'Watch it anyway' }).click()
      await expect(page).toHaveURL(/\/reels\/Dc5ATuiiS0V\?watch=1$/)
      await expectPreviewReady(page)
      await expectOriginalWords(page, 'E2E reel Dc5ATuiiS0V')
      await page.getByRole('button', { name: 'Save', exact: true }).click()
      await expect(page.getByRole('dialog', { name: 'Save to ADHX' })).toBeVisible()
      expect(uploads).toBe(0)
      expect(saves.map((p) => p.get('audience'))).toEqual([mobile ? 'private' : 'friends'])
      // The first choice must not be replayed behind the scenes. Explicitly
      // choosing a new audience queues a fresh request for the same Reel.
      await audience.getByText('Just for me', { exact: true }).click()
      await audience.getByRole('button', { name: 'Save just for me' }).click()
      await expect(page.getByText('Couldn’t save it: Instagram post not available')).toBeVisible()
      expect(saves).toHaveLength(2)
      expect(saves[1].get('audience')).toBe('private')
      expect(saves[1].get('url')).toContain('Dc5ATuiiS0V')
      expect(saves[1].get('requestId')).not.toEqual(saves[0].get('requestId'))
      expect(uploads).toBe(0)
    },
  )
}
