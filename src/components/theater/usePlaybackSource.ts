'use client'

/**
 * Per-platform playback resolution for a theater item (spec §6). Twitter +
 * tiktok MP4 via `reelVideoSrc` (the video-src SSOT — never inline a
 * per-platform URL here, that's the regression that made Instagram fall
 * through to the Twitter proxy repeatedly); instagram resolves to `poster`
 * here — its real playback is a Range-probe-gated `<video>` that only
 * `StageInstagram` renders (never attach `<video src>` on the mirror before
 * the probe confirms 200/206, spec §6/§11).
 *
 * The resolution itself is exported as a pure function (`resolvePlaybackSource`)
 * so it's unit-testable without React; the hook is a thin `useMemo` wrapper.
 */

import { allowsMediaWarm } from './connection'
import { useEffect, useMemo } from 'react'
import { reelVideoSrc } from '@/components/feed/video-src'
import { instagramVideoSrc } from '@/lib/media/instagram-playback'
import { fetchWithTimeout } from '@/lib/utils/fetch-timeout'
import type { TheaterItem } from './types'

export interface PlaybackSource {
  /** 'video' = attach `src` to a <video>; 'poster' = image only; 'none' = no media. */
  kind: 'video' | 'poster' | 'none'
  src: string | null
  poster: string | null
}

/** Resolve a theater item's playback source. Pure — no fetch, no DOM. */
export function resolvePlaybackSource(item: TheaterItem | null): PlaybackSource {
  if (!item) return { kind: 'none', src: null, poster: null }

  const poster = item.thumbnailUrl ?? null
  // Instagram plays through StageInstagram's probe (see above).
  if (item.platform === 'instagram') {
    return { kind: 'poster', src: null, poster }
  }
  const isVideoLike = item.contentType === 'video' || item.platform === 'tiktok'
  if (isVideoLike && item.bookmarkId) {
    return { kind: 'video', src: reelVideoSrc(item), poster }
  }
  return { kind: 'none', src: null, poster }
}

export function usePlaybackSource(item: TheaterItem | null): PlaybackSource {
  return useMemo(() => resolvePlaybackSource(item), [item])
}

/**
 * The Instagram mirror URL to warm for this item, or null when the item
 * isn't an Instagram post (or has no source id yet). Pure — exported
 * separately from `prefetchPlayback` so the warm-target resolution is
 * testable without a `fetch`/`window`.
 */
export function instagramWarmSrc(item: TheaterItem | null): string | null {
  if (!item || item.platform !== 'instagram' || item.contentType !== 'video' || !item.bookmarkId) {
    return null
  }
  return instagramVideoSrc(item.bookmarkId)
}

/**
 * Fire-and-forget warm of a source (Range 0-1). For twitter/tiktok this is
 * the MP4 proxy; for instagram it's the vxinstagram mirror — its cold cache
 * can take 10–20s (see `instagram-playback.ts`), so warming early is what
 * makes the probe in `StageInstagram` usually resolve fast instead of
 * showing the "starting…" state. At most 1 item ahead (bandwidth restraint).
 */
export function prefetchPlayback(item: TheaterItem | null, signal?: AbortSignal): void {
  if (
    typeof window === 'undefined' ||
    !item ||
    !allowsMediaWarm() ||
    document.hidden ||
    signal?.aborted
  )
    return

  const warmSrc = instagramWarmSrc(item)
  const source = warmSrc ? null : resolvePlaybackSource(item)
  const src = warmSrc ?? (source?.kind === 'video' ? source.src : null)
  if (!src?.startsWith('/api/files/')) return

  fetchWithTimeout(src, 10_000, {
    headers: { Range: 'bytes=0-1' },
    signal,
    priority: 'low',
    mode: 'same-origin',
  })
    .then((response) => response.body?.cancel())
    .catch(() => {
      // Best-effort warm — a failed prefetch just means the real request (on
      // play, or the probe) pays the cold-start cost instead.
    })
}

/** Warm one next video after the first has started. Never set a second
 * player src or retain a blob. A real play still rechecks access at origin. */
export function useWarmNextVideo(next: TheaterItem | null) {
  useEffect(() => {
    if (!next || !allowsMediaWarm()) return
    let pending: AbortController | undefined
    let timer: number | undefined
    const refresh = () => {
      window.clearTimeout(timer)
      pending?.abort()
      if (document.hidden) return
      timer = window.setTimeout(() => {
        pending = new AbortController()
        prefetchPlayback(next, pending.signal)
      }, 180)
    }
    refresh()
    document.addEventListener('visibilitychange', refresh)
    return () => {
      document.removeEventListener('visibilitychange', refresh)
      window.clearTimeout(timer)
      pending?.abort()
    }
  }, [next])
}
