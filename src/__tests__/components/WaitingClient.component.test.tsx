/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, fireEvent, screen, act, cleanup } from '@testing-library/react'
import { WaitingClient } from '@/app/invite/waiting/WaitingClient'

const tick = async (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
const wait = () =>
  render(<WaitingClient initial="pending" username="alex" admin="Ana" inviter="Ben" />)
const reply = (status: number, approval: string | null) => ({
  ok: status === 200,
  status,
  json: async () => ({ approval }),
})

describe('waiting for an invitation', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })
  it('pauses in the background and stops after a lost session', async () => {
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
    const fetch = vi.fn().mockResolvedValue(reply(401, null))
    vi.stubGlobal('fetch', fetch)
    wait()
    await tick(25_000)
    expect(fetch).not.toHaveBeenCalled()
    hidden.mockReturnValue(false)
    fireEvent(document, new Event('visibilitychange'))
    await tick(0)
    expect(screen.getByRole('heading')).toHaveTextContent('This browser lost your sign-in.')
    await tick(25_000)
    expect(fetch).toHaveBeenCalledTimes(1)
  })
  it('bounds slow checks, recovers from an outage and stops when declined', async () => {
    const fetch = vi
      .fn()
      .mockImplementationOnce(
        (_url, options) =>
          new Promise((_, reject) => {
            options.signal.addEventListener('abort', () =>
              reject(new DOMException('aborted', 'AbortError')),
            )
          }),
      )
      .mockResolvedValueOnce(reply(503, null))
      .mockResolvedValueOnce(reply(200, 'declined'))
    vi.stubGlobal('fetch', fetch)
    wait()
    await tick(14_000)
    expect(fetch).toHaveBeenCalledTimes(1)
    await tick(6_000)
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(screen.getByRole('heading')).toHaveTextContent('Waiting for Ana')
    await tick(25_000)
    expect(fetch).toHaveBeenCalledTimes(3)
    expect(screen.getByRole('heading')).toHaveTextContent('Not this time.')
  })
})
