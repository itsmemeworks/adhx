'use client'

import { useEffect, useState } from 'react'
import { Check, ChevronDown, CirclePlay, Plus, Search, X } from 'lucide-react'
import type { WelcomeOption, WelcomePick } from '@/lib/sends/welcome'
import { NxImage } from '../primitives'
import { cn } from '@/lib/utils'

export type ClipPick = WelcomeOption & WelcomePick

export function picksPayload(clips?: ClipPick[]) {
  return clips?.map(({ platform, id, note }) => ({
    platform,
    id,
    ...(note?.trim() ? { note: note.trim() } : {}),
  }))
}

/** Loads only on request. The caller owns each invite's draft separately. */
export function WelcomePicker({
  value = [],
  onChange,
  person,
  disabled = false,
  single = false,
}: {
  value?: ClipPick[]
  onChange: (clips: ClipPick[]) => void
  person?: string
  disabled?: boolean
  single?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<WelcomeOption[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [retry, setRetry] = useState(0)
  const full = value.length === 3
  useEffect(() => {
    if (!open || full) return
    const controller = new AbortController()
    setFailed(false)
    setResults(null)
    const timer = window.setTimeout(
      async () => {
        try {
          const r = await fetch('/api/posts/send?picker=1&q=' + encodeURIComponent(query.trim()), {
            cache: 'no-store',
            signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
          })
          if (!r.ok) throw Error()
          const data = await r.json()
          if (!Array.isArray(data.picks)) throw Error()
          if (!controller.signal.aborted) setResults(data.picks)
        } catch {
          if (!controller.signal.aborted) setFailed(true)
        }
      },
      query.trim() ? 150 : 0,
    )
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [open, query, full, retry])

  const title = person ? 'Welcome @' + person : 'Pick a personal welcome'
  return (
    <div className="flex min-w-0 flex-col rounded-[18px] bg-white/[.045] text-nx-ink">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        disabled={disabled}
        className="flex min-h-11 w-full items-center gap-2 px-3 py-2 text-left text-sm font-bold"
      >
        <CirclePlay className="h-4 w-4 shrink-0 text-nx-accent" aria-hidden />
        <span className="min-w-0 flex-1 truncate">{title}</span>
        <span
          className={cn('shrink-0 text-xs', value.length ? 'text-nx-accent' : 'text-nx-ink/60')}
        >
          {value.length ? value.length + ' of 3' : 'Optional'}
        </span>
        <ChevronDown aria-hidden className={cn('h-4 w-4', open && 'rotate-180')} />
      </button>
      {open && (
        <fieldset
          disabled={disabled}
          className="m-0 flex min-w-0 flex-col gap-3 border-0 px-3 pb-3"
        >
          <p className="m-0 text-[13px] leading-snug text-nx-ink-soft">
            {single
              ? 'For your next single invite. For a group link, choose clips when you approve each person.'
              : 'Choose up to three of your shared videos. They’ll play first on Home, in this order. Only this friend gets your messages.'}
          </p>
          {value.map((clip, i) => (
            <div key={clip.platform + ':' + clip.id} className="flex min-w-0 flex-col gap-1.5">
              <div className="flex min-w-0 items-center gap-2">
                <span className="shrink-0 text-sm font-bold text-nx-accent">{i + 1}</span>
                <Poster clip={clip} />
                <span className="min-w-0 flex-1 truncate text-sm font-semibold">
                  {clip.text || '@' + clip.author}
                </span>
                <button
                  type="button"
                  aria-label={'Remove video ' + (i + 1)}
                  onClick={() => onChange(value.filter((_, n) => i !== n))}
                  className="grid h-11 w-11 shrink-0 place-items-center rounded-full hover:bg-white/10"
                >
                  <X aria-hidden className="h-4 w-4" />
                </button>
              </div>
              <input
                aria-label={'Personal message for video ' + (i + 1)}
                placeholder="Why this one? (optional)"
                maxLength={140}
                value={clip.note ?? ''}
                className="h-11 w-full min-w-0 rounded-[10px] bg-black/40 px-3 text-base outline-none focus:ring-2 focus:ring-nx-accent"
                onChange={(e) =>
                  onChange(value.map((v, n) => (n === i ? { ...v, note: e.target.value } : v)))
                }
              />
            </div>
          ))}
          {!full && (
            <>
              <label className="flex h-11 min-w-0 items-center gap-2 rounded-[10px] bg-black/40 px-3 focus-within:ring-2 focus-within:ring-nx-accent">
                <Search aria-hidden className="h-4 w-4 shrink-0 text-nx-ink/60" />
                <input
                  className="w-full min-w-0 bg-transparent text-base outline-none"
                  type="search"
                  placeholder="Search your shared videos"
                  aria-label="Search your shared videos"
                  autoComplete="off"
                  value={query}
                  maxLength={120}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </label>
              {failed ? (
                <button
                  type="button"
                  onClick={() => setRetry((n) => n + 1)}
                  className="min-h-11 text-sm text-nx-accent"
                >
                  Couldn’t load your clips. Try again
                </button>
              ) : !results?.length ? (
                <span role="status" className="text-sm text-nx-ink/60">
                  {results
                    ? query
                      ? 'No matching videos.'
                      : 'Share a video first to pick it here.'
                    : 'Finding videos…'}
                </span>
              ) : (
                <div className="grid max-h-52 min-w-0 grid-cols-1 gap-1 overflow-y-auto overscroll-contain">
                  {results.map((clip) => {
                    const selected = value.some(
                      (p) => p.platform === clip.platform && p.id === clip.id,
                    )
                    const Icon = selected ? Check : Plus
                    return (
                      <button
                        type="button"
                        key={clip.platform + ':' + clip.id}
                        disabled={selected}
                        onClick={() => {
                          onChange([...value, clip])
                          setQuery('')
                        }}
                        className="flex min-h-14 min-w-0 items-center gap-2 rounded-[10px] p-1.5 text-left hover:bg-white/10 disabled:opacity-50"
                      >
                        <Poster clip={clip} />
                        <span className="flex min-w-0 flex-1 flex-col">
                          <span className="truncate text-sm font-bold">
                            {clip.text || clip.platform}
                          </span>
                          <span className="truncate text-xs text-nx-ink-soft">
                            {'@' + clip.author + ' · ' + clip.platform}
                          </span>
                        </span>
                        <Icon aria-hidden className="mr-1 h-4 w-4 shrink-0 text-nx-accent" />
                      </button>
                    )
                  })}
                </div>
              )}
            </>
          )}
        </fieldset>
      )}
    </div>
  )
}

function Poster({ clip }: { clip: WelcomeOption }) {
  return (
    <span className="relative h-11 w-14 shrink-0 overflow-hidden rounded-[8px] bg-nx-raised">
      <NxImage sizes="56px" src={clip.poster} alt="" className="h-full w-full object-cover" />
    </span>
  )
}
