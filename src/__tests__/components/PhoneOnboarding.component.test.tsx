/** @vitest-environment jsdom
 * @vitest-environment-options {"url":"https://friends.example/share/receive"}
 */
import { StrictMode } from 'react'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PhoneOffer } from '@/components/next/PhoneOffer'
import { ReceiveShare } from '@/components/next/ReceiveShare'
import { phoneInstall, phoneOptionsFor } from '@/lib/app/phone-install'

const identity = vi.hoisted(() => ({ id: 'a', member: true, platform: 'ios' }))
vi.mock('@/components/auth/useAuthMe', () => ({
  useAuthMe: () => ({
    loading: false,
    me: {
      authenticated: identity.member,
      user: { id: identity.id, username: 'river', privateDefault: true },
    },
  }),
}))
vi.mock('@/lib/platform', () => ({ getPlatformType: () => identity.platform }))
vi.mock('@/components/next/PrimaryNav', () => ({ NxLogo: () => null }))
vi.mock('@/components/next/loader', () => ({ AdhxLoader: () => null }))

const config = {
  ios: 'https://testflight.apple.com/join/1234abcd',
  android: 'https://play.google.com/apps/internaltest/1234567',
  shortcut: 'https://www.icloud.com/shortcuts/' + 'a'.repeat(32),
  connect: true,
}
const app = 'https://x.com/jade/status/445'
function incoming(link = app) {
  history.replaceState(null, '', '/share/receive#url=' + encodeURIComponent(link))
  window.dispatchEvent(new Event('hashchange'))
}
beforeEach(() => {
  identity.id = 'a'
  identity.member = true
  identity.platform = 'ios'
  localStorage.clear()
  delete window.adhxInstall
  history.replaceState(null, '', '/share/receive')
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('phone setup', () => {
  it('keeps the guest entrance opt-in during a rolling upgrade', () => {
    expect(phoneOptionsFor({ friendGateway: true, phoneInstall: config })).toBeUndefined()
    expect(
      phoneOptionsFor({ friendGateway: true, phoneInstall: { ...config, entrance: 'approved' } }),
    ).toMatchObject(config)
    expect(phoneOptionsFor({ phoneInstall: config })).toEqual(config)
    expect(
      phoneInstall({
        ios: config.ios + '?code=private',
        android: config.android + '.bad',
        shortcut: 'https://evil.example/shortcuts/1',
      }),
    ).toEqual({ connect: false })
  })
  it('shows only the right store and passes just the origin to the app', async () => {
    history.replaceState(null, '', '/settings?code=private#phone-app')
    render(<PhoneOffer account="a" config={config} />)
    expect(await screen.findByRole('link', { name: /TestFlight/ })).toHaveAttribute(
      'href',
      config.ios,
    )
    expect(screen.queryByText(/Google Play/)).toBeNull()
    expect(screen.getByText(/install TestFlight first/)).toBeVisible()
    expect(screen.getByText(/In ADHX, tap Connect this phone/)).toBeVisible()
    expect(screen.getByRole('link', { name: 'Open the ADHX app' })).toHaveAttribute(
      'href',
      'com.adhx.share://connect?server=https%3A%2F%2Ffriends.example',
    )
    expect(screen.getByRole('link', { name: /iPhone shortcut/ })).toHaveAttribute(
      'href',
      config.shortcut,
    )
  })
  it.each(['ios', 'android'])(
    'distinguishes opening the installed %s app from connecting it without a store link',
    async (platform) => {
      identity.platform = platform
      render(<PhoneOffer account="a" config={{ connect: true }} />)
      expect(await screen.findByRole('link', { name: 'Open the ADHX app' })).toHaveAttribute(
        'href',
        'com.adhx.share://connect?server=https%3A%2F%2Ffriends.example',
      )
      expect(screen.getByText(/Already installed\? In ADHX, tap Connect this phone/)).toBeVisible()
      expect(screen.getByText(/Confirm your name in the browser where you joined/)).toBeVisible()
      expect(screen.queryByRole('link', { name: 'Connect this phone' })).toBeNull()
      expect(screen.queryByRole('link', { name: /Get it on/ })).toBeNull()
    },
  )
  it('keeps the feed clear unless an install is possible, and dismissal belongs to one account', async () => {
    const ui = (id: string, ready: boolean) => (
      <PhoneOffer key={id} account={id} compact config={ready ? config : undefined} />
    )
    const { rerender } = render(ui('a', false))
    expect(screen.queryByRole('link')).toBeNull()
    rerender(ui('a', true))
    expect(await screen.findByRole('link', { name: 'Add ADHX to Share' })).toHaveAttribute(
      'href',
      '/settings#phone-app',
    )
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss phone setup' }))
    expect(screen.queryByRole('link')).toBeNull()
    rerender(ui('b', true))
    expect(await screen.findByRole('link')).toBeVisible()
    rerender(ui('a', true))
    expect(screen.queryByRole('link')).toBeNull()
  })
  it('can install in Chrome without a Play listing and consumes the prompt once', async () => {
    identity.platform = 'android'
    const prompt = vi.fn(async () => {})
    const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
      prompt,
      userChoice: Promise.resolve({ outcome: 'accepted' }),
    })
    render(<PhoneOffer account="a" />)
    act(() => {
      window.dispatchEvent(event)
    })
    fireEvent.click(await screen.findByRole('button', { name: 'Install from Chrome' }))
    expect(await screen.findByRole('status')).toHaveTextContent('Share → ADHX')
    expect(prompt).toHaveBeenCalledOnce()
    expect(screen.queryByRole('link')).toBeNull()
    expect(window.adhxInstall).toBeUndefined()
  })
})

describe('receiving a post', () => {
  it('selects exactly one friend, clears a previous draft and keeps the message separate', async () => {
    const fetcher = vi.fn(async (url: string, init?: RequestInit) =>
      url === '/api/posts/send?recipients=1'
        ? Response.json({ direct: true, people: [{ username: 'jo' }, { username: 'ana' }] })
        : Response.json({ id: 'receipt' }, { status: init?.method === 'POST' ? 202 : 200 }),
    )
    vi.stubGlobal('fetch', fetcher)
    incoming()
    render(<ReceiveShare />)
    fireEvent.click(await screen.findByRole('radio', { name: 'One friend' }))
    expect(screen.getByRole('button', { name: 'Choose a friend' })).toBeDisabled()
    fireEvent.click(await screen.findByText('@ana'))
    fireEvent.change(screen.getByLabelText('Private message'), { target: { value: 'for Ana' } })
    fireEvent.click(screen.getByText('@jo'))
    expect(screen.getByLabelText('Private message')).toHaveValue('')
    fireEvent.change(screen.getByLabelText('Private message'), { target: { value: 'for Jo' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save and send to @jo' }))
    expect(await screen.findByText('Queued')).toBeVisible()
    expect(Object.fromEntries(fetcher.mock.calls[1][1]?.body as URLSearchParams)).toEqual({
      account: 'a',
      requestId: expect.any(String),
      url: app,
      audience: 'direct:jo',
      message: 'for Jo',
    })
  })
  it('never saves on navigation, removes tracking and resets a reused tab for the next post', async () => {
    const fetcher = vi.fn()
    vi.stubGlobal('fetch', fetcher)
    incoming(app + '?s=20')
    render(
      <StrictMode>
        <ReceiveShare />
      </StrictMode>,
    )
    expect(await screen.findByText('x.com/jade/status/445')).toBeVisible()
    expect(location.hash).toBe('')
    fireEvent.click(screen.getByRole('radio', { name: 'Everyone here' }))
    expect(screen.getByRole('button', { name: 'Share with everyone' })).toBeVisible()
    act(() => incoming('https://x.com/jade/status/446'))
    expect(await screen.findByText('x.com/jade/status/446')).toBeVisible()
    expect(screen.getByRole('radio', { name: 'Just for me' })).toBeChecked()
    expect(fetcher).not.toHaveBeenCalled()
  })
  it('uses one request id across a lost response and a retry, without changing the audience', async () => {
    const fetcher = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('offline'))
      .mockResolvedValueOnce(Response.json({ id: 'receipt' }, { status: 202 }))
    vi.stubGlobal('fetch', fetcher)
    incoming(app + '?s=20')
    render(<ReceiveShare />)
    fireEvent.click(await screen.findByRole('button', { name: 'Save just for me' }))
    const retry = await screen.findByRole('button', { name: 'Try again' })
    expect(screen.getByRole('radio', { name: 'Everyone here' })).toBeDisabled()
    fireEvent.click(retry)
    expect(await screen.findByText('Queued')).toBeVisible()
    expect(fetcher).toHaveBeenCalledTimes(2)
    const submitted = fetcher.mock.calls.map(([url, init]) => {
      expect(url).toBe('/api/share/queue')
      return Object.fromEntries(init.body)
    })
    expect(submitted[0]).toEqual({
      account: 'a',
      audience: 'private',
      url: app,
      requestId: expect.stringMatching(/^[A-Za-z0-9_-]{21}$/),
    })
    expect(submitted[1]).toEqual(submitted[0])
  })
  it('never presents an automatic save or a stale confirmation to a signed-out visitor', async () => {
    identity.member = false
    incoming()
    render(<ReceiveShare />)
    await waitFor(() => expect(screen.getByText('Open your invite first')).toBeVisible())
    expect(screen.queryByRole('radio')).toBeNull()
    expect(location.hash).toBe('')
  })
})
