'use client'

import { useEffect, useRef } from 'react'
import { isSafeInternalPath } from '@/lib/utils/parse-share-url'
type Receipt =
  | { kind: 'failed'; message: string }
  | {
      kind: 'saved'
      path: string
      private: boolean
      platform: string
      postId: string
      alreadySaved: boolean
      author: string | null
    }
export function useWebReceipt(queued: string | null, onChange: (result: Receipt) => void) {
  const latest = useRef(onChange)
  latest.current = onChange
  useEffect(() => {
    if (!queued) return
    // A receipt is enough to leave. Check only while this screen is visible,
    // with a fixed upper bound even if the server is down.
    let at = 0,
      stopped = false
    let timer: number | undefined
    const abort = new AbortController()
    const check = async () => {
      if (stopped || document.hidden || at >= 8) return
      at++
      try {
        const res = await fetch('/api/share/queue?id=' + encodeURIComponent(queued), {
          cache: 'no-store',
          signal: AbortSignal.any([abort.signal, AbortSignal.timeout(7000)]),
        })
        if (stopped) return
        if ([401, 403, 404].includes(res.status)) {
          latest.current({
            kind: 'failed',
            message: 'We couldn’t check this share. Open My saves to check it.',
          })
          return
        }
        if (res.ok) {
          const data = await res.json()
          if (stopped) return
          if (
            data.state === 'saved' &&
            typeof data.path === 'string' &&
            isSafeInternalPath(data.path)
          ) {
            latest.current({ kind: 'saved', ...data, private: data.private === true })
            return
          }
          if (data.state === 'failed') {
            latest.current({
              kind: 'failed',
              message: data.error || 'Open the original post and share it again.',
            })
            return
          }
        }
      } catch {
        /* The receipt still stands. */
      }
      if (!stopped) timer = window.setTimeout(resume, Math.min(10000, 1200 * 2 ** at))
    }
    let busy = false
    const resume = () => {
      if (!document.hidden && !busy) {
        window.clearTimeout(timer)
        busy = true
        void check().finally(() => {
          busy = false
        })
      }
    }
    timer = window.setTimeout(resume, 1100)
    document.addEventListener('visibilitychange', resume)
    return () => {
      stopped = true
      abort.abort()
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', resume)
    }
  }, [queued])
}
