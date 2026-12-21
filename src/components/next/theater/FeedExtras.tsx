'use client'

import { useEffect, useState, useRef } from 'react'
import { createPortal } from 'react-dom'
import { Check, Inbox, Lock, Search, X } from 'lucide-react'
import { NxImage } from '../primitives'
import { postCoverSrc } from '../post'
import { resultKey, type SearchResultItem } from '../search/model'
import { Sheet } from './TheaterSheets'

export function InboxSearch({
  query,
  onChange,
  open,
  setOpen,
}: {
  query: string
  onChange: (q: string) => void
  open: boolean
  setOpen: (open: boolean) => void
}) {
  const [draft, setDraft] = useState(query)
  return (
    <>
      <div className="pointer-events-auto flex min-h-11 min-w-0 max-w-full items-center rounded-full bg-nx-sheet text-nx-ink">
        <button
          type="button"
          onClick={() => {
            setDraft(query)
            setOpen(true)
          }}
          className="flex min-h-11 min-w-0 flex-1 items-center gap-2 px-3 text-sm font-bold"
        >
          <Search aria-hidden className="h-4 w-4 shrink-0" />
          <span className="truncate">{query || 'Search Sent to me'}</span>
        </button>
        {query && (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => onChange('')}
            className="grid h-11 w-11 shrink-0 place-items-center"
          >
            <X aria-hidden className="h-4 w-4" />
          </button>
        )}
      </div>
      {open &&
        createPortal(
          <Sheet label="Search Sent to me" onClose={() => setOpen(false)}>
            <form
              className="pointer-events-auto flex flex-col gap-3"
              onSubmit={(e) => {
                e.preventDefault()
                setOpen(false)
                onChange(draft.trim())
              }}
            >
              <label htmlFor="sent-search" className="font-nx-serif text-[30px]">
                Search Sent to me
              </label>
              <input
                id="sent-search"
                autoFocus
                autoComplete="off"
                maxLength={120}
                value={draft}
                type="search"
                enterKeyHint="search"
                placeholder="A friend, message or post"
                onChange={(e) => setDraft(e.target.value)}
                className="h-12 w-full rounded-[14px] bg-nx-raised px-3 text-base outline-none focus:ring-2 focus:ring-nx-accent"
              />
              <button
                className="min-h-12 rounded-full bg-nx-accent text-base font-extrabold text-black"
                type="submit"
              >
                {draft.trim() ? 'Find posts' : 'Show everything'}
              </button>
            </form>
          </Sheet>,
          document.body,
        )}
    </>
  )
}

/** The invitation opens directly in the normal player. Keep all three
 * choices available without creating another player or delaying playback. */
export function WelcomeStrip({
  items,
  index,
  onPlay,
  onKeep,
  saved,
  busy,
}: {
  items: SearchResultItem[]
  index: number
  onPlay: (index: number) => void
  onKeep: () => void
  saved: boolean
  busy: boolean
}) {
  const current = items[index]
  const reason = current?.post.whyReasons?.[0]
  if (!reason?.welcome) return null
  const clips = items.slice(0, 3).filter((i) => i.post.whyReasons?.[0]?.welcome)
  const name = reason.text.replace(/ picked this for you$/, '')
  const Icon = saved ? Check : Lock
  return (
    <section
      aria-label="Your welcome"
      className="pointer-events-auto flex w-fit max-w-full flex-col gap-2 rounded-[20px] border border-white/10 bg-black/75 p-3 text-nx-cream backdrop-blur-md"
    >
      <h2 className="m-0 max-w-full truncate font-nx-serif text-[23px] font-normal leading-tight">
        {name + (clips.length === 1 ? ' picked this for you' : ' picked these for you')}
      </h2>
      <div className="flex min-w-0 items-center gap-1.5">
        {clips.map((clip, n) => (
          <button
            type="button"
            key={resultKey(clip)}
            onClick={() => onPlay(n)}
            aria-label={'Play pick ' + (n + 1) + ' of ' + clips.length}
            aria-pressed={n === index}
            className="relative h-11 min-w-0 flex-1 touch-manipulation overflow-hidden rounded-[8px] bg-nx-plate opacity-75 aria-pressed:opacity-100 aria-pressed:ring-2 aria-pressed:ring-nx-accent"
          >
            <NxImage
              src={postCoverSrc(clip.post)}
              sizes="76px"
              alt=""
              className="h-full w-full object-cover"
            />
            <span className="absolute bottom-0 left-0 rounded-tr-[8px] bg-black/80 px-1.5 text-xs font-bold">
              {n + 1}
            </span>
          </button>
        ))}
        <button
          type="button"
          disabled={saved || busy}
          onClick={onKeep}
          className="ml-1 flex min-h-11 max-w-[42%] touch-manipulation items-center gap-1 rounded-[10px] bg-nx-accent px-2 text-[13px] font-extrabold leading-tight text-black disabled:bg-white/10 disabled:text-nx-ink"
        >
          <Icon aria-hidden className="h-3.5 w-3.5 shrink-0" />
          <span>{saved ? 'Saved' : busy ? 'Saving…' : 'Save just for me'}</span>
        </button>
      </div>
    </section>
  )
}

/** Changes carry no message, member or post. Reconcile on initial connect,
 * resume and reconnect too, without interrupting the post being watched. */
export function InboxArrival({
  account,
  baseline,
  version,
  withdrawn,
  watch,
  top,
}: {
  account: string
  baseline: string[]
  version?: number
  withdrawn: () => void
  watch: () => void
  top?: number
}) {
  const [arrived, setArrived] = useState(false)
  const dismiss = useRef<() => void>(() => {})
  useEffect(() => {
    if (typeof EventSource === 'undefined') return
    const known = new Set(baseline)
    let latest: string[] = []
    let source: EventSource | undefined
    let pending: AbortController | undefined
    setArrived(false)
    const check = async () => {
      pending?.abort()
      const controller = new AbortController()
      pending = controller
      try {
        const response = await fetch('/api/feed/blend?inbox=1', {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
          cache: 'no-store',
        })
        if (!response.ok) return
        const data = await response.json()
        if (!controller.signal.aborted && Array.isArray(data.inbox)) {
          if (
            typeof version === 'number' &&
            typeof data.inboxVersion === 'number' &&
            data.inboxVersion !== version
          ) {
            withdrawn()
            return
          }
          latest = data.inbox
          setArrived(latest.some((key: string) => !known.has(key)))
        }
      } catch {
        /* Reconnect and visibility changes reconcile the inbox. */
      }
    }
    const connect = () => {
      source?.close()
      pending?.abort()
      if (document.hidden) return
      source = new EventSource('/api/moments/stream?scope=inbox')
      source.addEventListener('refresh', check)
      source.onopen = check
    }
    dismiss.current = () => {
      for (const key of latest) known.add(key)
      setArrived(false)
    }
    connect()
    document.addEventListener('visibilitychange', connect)
    return () => {
      document.removeEventListener('visibilitychange', connect)
      source?.close()
      pending?.abort()
    }
  }, [account, baseline, version, withdrawn])
  if (!arrived) return null
  return (
    <div
      role="status"
      style={top ? { top: top + 8 } : undefined}
      className="pointer-events-none fixed inset-x-0 top-[max(68px,calc(env(safe-area-inset-top)+60px))] z-[42] flex justify-center md:top-[84px]"
    >
      <div className="pointer-events-auto flex items-center rounded-full bg-nx-accent text-black shadow-nx-toast">
        <button
          type="button"
          className="flex min-h-11 items-center gap-2 pl-4 text-sm font-bold"
          onClick={watch}
        >
          <Inbox aria-hidden className="h-4 w-4" />
          <span>New in Sent to me</span>
        </button>
        <button
          type="button"
          aria-label="Dismiss new send"
          onClick={() => dismiss.current()}
          className="grid h-11 w-11 place-items-center"
        >
          <X aria-hidden className="h-4 w-4" />
        </button>
      </div>
    </div>
  )
}
