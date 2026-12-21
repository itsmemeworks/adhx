// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useWarmNextVideo } from '@/components/theater/usePlaybackSource'
import type { TheaterItem } from '@/components/theater/types'

const clip: TheaterItem = {
  platform: 'instagram',
  bookmarkId: 'clip',
  contentType: 'video',
} as TheaterItem
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  Reflect.deleteProperty(navigator, 'connection')
})

it('warms just one settled video, cancels an ignored range and aborts on leaving', async () => {
  vi.useFakeTimers()
  const cancel = vi.fn()
  const get = vi.fn(async (_url: string, _init: RequestInit) => ({ body: { cancel } }))
  vi.stubGlobal('fetch', get)
  const { rerender, unmount } = renderHook((item: TheaterItem) => useWarmNextVideo(item), {
    initialProps: clip,
  })
  act(() => vi.advanceTimersByTime(120))
  expect(get).not.toHaveBeenCalled()
  rerender({ ...clip, bookmarkId: 'next' })
  await act(() => vi.advanceTimersByTimeAsync(180))
  expect(get).toHaveBeenCalledOnce()
  expect(get).toHaveBeenCalledWith(
    expect.stringMatching(/^\/api\/files\/instagram\/next\/video-1/),
    expect.objectContaining({ headers: { Range: 'bytes=0-1' } }),
  )
  expect(cancel).toHaveBeenCalledOnce()
  unmount()
  expect(get.mock.calls[0][1].signal?.aborted).toBe(true)
})

it.each([{ saveData: true }, { effectiveType: '2g' }])(
  'respects constrained connections %o',
  (connection) => {
    vi.useFakeTimers()
    Object.defineProperty(navigator, 'connection', { value: connection, configurable: true })
    const get = vi.fn()
    vi.stubGlobal('fetch', get)
    renderHook(() => useWarmNextVideo(clip))
    act(() => vi.advanceTimersByTime(2000))
    expect(get).not.toHaveBeenCalled()
  },
)
