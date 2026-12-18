'use client'

import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { ArrowRight, Check, CircleAlert, LoaderCircle, Lock, Users, X } from 'lucide-react'
import { cn, nanoid } from '@/lib/utils'
import { sharedPost } from '@/lib/utils/incoming-share'
import { isSafeInternalPath } from '@/lib/utils/parse-share-url'
import { NxLogo } from './PrimaryNav'
import { useAuthMe } from '@/components/auth/useAuthMe'
import { AdhxLoader } from './loader'

type Post = NonNullable<ReturnType<typeof sharedPost>>
type State =
  | { kind: 'new' | 'saving' | 'retry' | 'failed'; message?: string }
  | { kind: 'queued'; id: string }
  | { kind: 'saved'; path: string; private: boolean }

const button =
  'flex min-h-12 w-full items-center justify-center gap-2 rounded-full bg-nx-accent px-4 py-3 text-base font-extrabold text-black disabled:opacity-60'
const secondary =
  'flex min-h-11 items-center justify-center gap-2 rounded-full px-4 py-2 text-[15px] font-bold text-nx-ink-soft hover:bg-white/10'

/** Consume a new incoming link once, even in a reused browser tab. */
export function ReceiveShare() {
  const { me, loading } = useAuthMe()
  const [draft, setDraft] = useState<{ post: Post | null; id: number }>()
  useEffect(() => {
    const receive = () => {
      const { search, hash, pathname } = window.location
      if (!search && !hash) {
        setDraft((current) => current ?? { post: null, id: 0 })
        return
      }
      const post = sharedPost(search, hash)
      window.history.replaceState(window.history.state, '', pathname)
      setDraft((current) => ({ post, id: (current?.id ?? 0) + 1 }))
    }
    receive()
    window.addEventListener('hashchange', receive)
    return () => window.removeEventListener('hashchange', receive)
  }, [])
  const post = draft?.post
  const member = me?.authenticated && me.user
  return (
    <div className="flex min-h-dvh flex-col bg-nx-bg font-nx-sans text-nx-ink">
      <header className="flex items-center justify-between px-4 pt-[max(14px,env(safe-area-inset-top))] md:px-8">
        <NxLogo />
        <Link
          href="/"
          replace
          aria-label="Close"
          className="flex h-11 w-11 items-center justify-center rounded-full bg-nx-plate"
        >
          <X aria-hidden className="h-5 w-5" />
        </Link>
      </header>
      <main className="mx-auto flex w-full max-w-[464px] flex-1 flex-col justify-center px-5 py-9 pb-[max(48px,env(safe-area-inset-bottom))]">
        {post === undefined || loading ? (
          <AdhxLoader label="Opening your share…" />
        ) : !member || !post ? (
          <div className="flex flex-col gap-5">
            <h1 className="m-0 font-nx-serif text-[42px] leading-none">
              {!member ? 'Open your invite first' : 'Not a supported link'}
            </h1>
            <p className="m-0 text-[17px] leading-snug text-nx-ink-soft">
              {!member
                ? 'Use the browser where you joined ADHX, then share the post again. Nothing has been saved.'
                : 'Open a single post in X, TikTok or another supported app, then try Share again.'}
            </p>
            <Link className={button} href="/" replace>
              Go to ADHX
            </Link>
          </div>
        ) : (
          <Confirm
            key={member.id + ':' + draft?.id}
            account={member.id}
            username={member.username}
            initial={member.privateDefault === true}
            post={post}
          />
        )}
      </main>
    </div>
  )
}

function Confirm({
  account,
  username,
  initial,
  post,
}: {
  account: string
  username: string
  initial: boolean
  post: Post
}) {
  const [onlyMe, setPrivate] = useState(initial)
  const [state, setState] = useState<State>({ kind: 'new' })
  const [requestId] = useState(() => nanoid())
  const sending = useRef(false)
  const queued = state.kind === 'queued' ? state.id : null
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
        if ([401, 403, 404].includes(res.status)) return
        if (res.ok) {
          const data = await res.json()
          if (stopped) return
          if (
            data.state === 'saved' &&
            typeof data.path === 'string' &&
            isSafeInternalPath(data.path)
          ) {
            setState({ kind: 'saved', path: data.path, private: data.private === true })
            return
          }
          if (data.state === 'failed') {
            setState({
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

  async function save() {
    if (sending.current) return
    sending.current = true
    setState({ kind: 'saving' })
    try {
      const response = await fetch('/api/share/queue', {
        method: 'POST',
        body: new URLSearchParams({
          url: post.url,
          audience: onlyMe ? 'private' : 'friends',
          account,
          requestId,
        }),
        signal: AbortSignal.timeout(12000),
      })
      const receipt = await response.json()
      if (response.status === 202 && typeof receipt.id === 'string' && receipt.id) {
        setState({ kind: 'queued', id: receipt.id })
      } else if ([401, 403, 409, 422].includes(response.status)) {
        setState({
          kind: 'failed',
          message: receipt.error || 'Return to the browser where you joined and share again.',
        })
      } else throw new Error()
    } catch {
      setState({ kind: 'retry', message: 'We couldn’t confirm this save. It’s safe to try again.' })
    } finally {
      sending.current = false
    }
  }

  const done = state.kind === 'saved' || state.kind === 'queued'
  const failed = state.kind === 'failed'
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3" aria-live="polite">
        <div className="flex items-center gap-2 text-[15px] font-bold text-nx-accent">
          {done ? (
            <Check aria-hidden className="h-5 w-5" />
          ) : failed ? (
            <CircleAlert aria-hidden className="h-5 w-5" />
          ) : null}
          <span>{post.network}</span>
          <span aria-hidden>·</span>
          <span>@{username}</span>
        </div>
        <h1 className="m-0 font-nx-serif text-[clamp(42px,10vw,58px)] font-normal leading-none">
          {state.kind === 'queued'
            ? 'Queued'
            : state.kind === 'saved'
              ? 'Saved'
              : failed
                ? 'Couldn’t save this post'
                : 'Save to ADHX?'}
        </h1>
        {done ? (
          <p className="m-0 text-[17px] leading-snug text-nx-ink-soft">
            {state.kind === 'saved'
              ? state.private
                ? 'Just for you.'
                : 'Shared with your friends.'
              : 'You can go back to ' + post.network + '. We’ll finish saving in the background.'}
          </p>
        ) : (
          <p dir="ltr" className="m-0 truncate text-base leading-snug text-nx-ink-soft">
            {post.url.replace(/^https:\/\/(www\.)?/, '')}
          </p>
        )}
      </div>
      {!done && !failed && (
        <fieldset
          className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0"
          disabled={state.kind !== 'new'}
        >
          <legend className="mb-3 text-[15px] font-bold">Who can see your save?</legend>
          {[true, false].map((value) => {
            const Icon = value ? Lock : Users
            const selected = onlyMe === value
            return (
              <label
                key={String(value)}
                className={cn(
                  'flex min-h-14 cursor-pointer items-center gap-3 rounded-[18px] border px-4 py-3 text-base font-bold focus-within:ring-2 focus-within:ring-nx-accent',
                  selected
                    ? 'border-nx-accent bg-nx-accent/10'
                    : 'border-transparent bg-nx-surface',
                )}
              >
                <input
                  className="sr-only"
                  type="radio"
                  name="audience"
                  checked={selected}
                  onChange={() => setPrivate(value)}
                />
                <Icon className="h-5 w-5" aria-hidden />
                <span className="flex-1">{value ? 'Just for me' : 'Your friends'}</span>
                {selected && <Check aria-hidden className="h-5 w-5 text-nx-accent" />}
              </label>
            )
          })}
          <span className="mt-1 text-sm leading-snug text-nx-ink-soft">
            If you’ve saved this before, this updates who can see your save.
          </span>
        </fieldset>
      )}
      {!done && state.message && (
        <span role="alert" className="text-base text-nx-ink">
          {state.message}
        </span>
      )}
      <div className="flex flex-col gap-2">
        {done || failed ? (
          <>
            <Link
              className={button}
              href={state.kind === 'saved' ? state.path : '/doing'}
              replace
              prefetch={false}
            >
              <span>{state.kind === 'saved' ? 'Open post' : 'Check progress'}</span>
              <ArrowRight className="h-5 w-5" aria-hidden />
            </Link>
            <Link className={secondary} href="/" replace>
              Back to feed
            </Link>
          </>
        ) : (
          <>
            <button
              className={button}
              type="button"
              onClick={() => void save()}
              disabled={state.kind === 'saving'}
            >
              {state.kind === 'saving' && (
                <LoaderCircle aria-hidden className="h-5 w-5 animate-spin" />
              )}
              <span>
                {state.kind === 'saving'
                  ? 'Saving…'
                  : state.kind === 'retry'
                    ? 'Try again'
                    : onlyMe
                      ? 'Save just for me'
                      : 'Save for friends'}
              </span>
            </button>
            <Link className={secondary} href="/" replace>
              {state.kind === 'new' ? 'Cancel' : 'Back to feed'}
            </Link>
          </>
        )}
      </div>
    </div>
  )
}
