'use client'

import { useAuthMe } from '@/components/auth'

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { ClipboardPaste } from 'lucide-react'
import { SavePrompt, queueBody, type Audience } from '../SaveAudience'
import { useWebReceipt } from '../useWebReceipt'
import { cn, nanoid } from '@/lib/utils'
import { detectPlatformPost } from '@/lib/platform/url'
import { navigateToAppPath } from '@/lib/theater/navigate-app-path'
import { PasteToast } from '../loader'
import { useBusyLogo } from '../logo-busy'

/**
 * Paste a post link anywhere (outside a text field) — or tap Paste — and it
 * queued with the chosen audience. Leave as soon as it’s accepted. A
 * bounded receipt check offers to play it if you’re still here.
 */

export interface PastedPost {
  key: string
  platform: string
  id: string
  author: string | null
  duplicate: boolean
}

type Toast =
  | { state: 'queued'; id: string; url: string; detail: string }
  | { state: 'saved'; post: PastedPost }
  | { state: 'failed'; message?: string; signIn?: boolean; watchPath?: string }

const URL_IN_TEXT = /https?:\/\/[^\s<>"']+/i
const FAILED_MS = 3_500
const SAVED_MS = 6_000

/** The first link in pasted text, if it looks like something we could save. */
export function linkFromText(text: string): string | null {
  const match = URL_IN_TEXT.exec(text.trim())
  if (!match) return null
  const url = match[0].replace(/[),.;!?]+$/, '')
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? url : null
  } catch {
    return null
  }
}

function isTyping(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    !!target.closest('input, textarea, select, [contenteditable="true"], [contenteditable=""]')
  )
}

export function usePasteToSave({
  onSaved,
  savedAction,
}: {
  /** Called once a post is saved (or was already saved). */
  onSaved?: (post: PastedPost) => void
  /** The button on the "saved" toast. */
  savedAction?: (post: PastedPost) => { label: string; onClick: () => void }
}): { toast: ReactNode; pasteFromClipboard: () => void; save: (url: string) => void } {
  const [toast, setToast] = useState<Toast | null>(null)
  const [sending, setSending] = useState(false)
  useBusyLogo('paste', sending)
  const [prompt, setPrompt] = useState(false)
  const hideTimer = useRef<number | null>(null)
  const busy = useRef(false)
  const onSavedRef = useRef(onSaved)
  onSavedRef.current = onSaved

  const show = useCallback((next: Toast | null, hideAfter?: number) => {
    if (hideTimer.current) window.clearTimeout(hideTimer.current)
    setToast(next)
    if (hideAfter) hideTimer.current = window.setTimeout(() => setToast(null), hideAfter)
  }, [])

  const [draft, setDraft] = useState<{ url: string; requestId: string }>()
  const save = useCallback(
    (url: string) => {
      if (busy.current) return
      setPrompt(false)
      show(null)
      setDraft({ url, requestId: nanoid() })
    },
    [show],
  )
  useWebReceipt(toast?.state === 'queued' ? toast.id : null, (receipt) => {
    if (toast?.state !== 'queued') return
    if (receipt.kind === 'failed') {
      show(
        {
          state: 'failed',
          message: receipt.message,
          watchPath: detectPlatformPost(toast.url)?.previewPath,
        },
        FAILED_MS * 2,
      )
      return
    }
    const post: PastedPost = {
      platform: receipt.platform,
      id: receipt.postId,
      key: receipt.platform + ':' + receipt.postId,
      author: receipt.author,
      duplicate: receipt.alreadySaved,
    }
    show({ state: 'saved', post }, SAVED_MS)
    onSavedRef.current?.(post)
  })
  const cancel = () => setDraft(undefined)
  async function confirm(choice: Audience, account: string) {
    if (!draft || busy.current) return
    busy.current = true
    setSending(true)
    const { url, requestId } = draft
    try {
      const response = await fetch('/api/share/queue', {
        method: 'POST',
        body: queueBody(choice, account, requestId, url),
        signal: AbortSignal.timeout(10000),
      })
      const data = await response.json().catch(() => null)
      if (response.status === 202 && data?.id) {
        show(
          {
            state: 'queued',
            id: data.id,
            url,
            detail:
              choice.kind === 'direct'
                ? 'Sending privately to @' + choice.person?.username
                : choice.kind === 'private'
                  ? 'Saving just for you'
                  : 'Sharing with everyone here',
          },
          SAVED_MS * 2,
        )
      } else if (response.status === 401 || response.status === 403) {
        show({ state: 'failed', message: 'Sign in to save posts', signIn: true }, FAILED_MS * 2)
      } else {
        show(
          {
            state: 'failed',
            message: data?.error,
            watchPath: detectPlatformPost(url)?.previewPath,
          },
          FAILED_MS * 2,
        )
      }
      cancel()
    } catch {
      throw Error('We couldn’t confirm this save. Try again.')
    } finally {
      busy.current = false
      setSending(false)
    }
  }

  // Paste anywhere that isn't a text field.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (isTyping(e.target) || document.querySelector('dialog[open]')) return
      const url = linkFromText(e.clipboardData?.getData('text') ?? '')
      if (!url) return
      e.preventDefault()
      void save(url)
    }
    document.addEventListener('paste', onPaste)
    return () => document.removeEventListener('paste', onPaste)
  }, [save])

  const pasteFromClipboard = useCallback(() => {
    if (!navigator.clipboard?.readText) {
      setPrompt(true)
      return
    }
    navigator.clipboard
      .readText()
      .then((text) => {
        const url = linkFromText(text)
        if (url) void save(url)
        else show({ state: 'failed', message: 'Copy a post link first, then tap Paste' }, FAILED_MS)
      })
      // Clipboard access refused: let them paste into a box instead.
      .catch(() => setPrompt(true))
  }, [save, show])

  const node = (
    <div className="pointer-events-none fixed inset-x-0 top-[max(64px,calc(env(safe-area-inset-top)+56px))] z-[60] flex justify-center px-4">
      {draft && (
        <PasteAudience key={draft.requestId} url={draft.url} onSave={confirm} onCancel={cancel} />
      )}
      {prompt && !toast && (
        <form
          className="pointer-events-auto flex w-full max-w-[380px] items-center gap-2 rounded-2xl bg-nx-surface/[.97] p-2 font-nx-sans shadow-nx-toast"
          onSubmit={(e) => {
            e.preventDefault()
            const value = new FormData(e.currentTarget).get('link')
            const url = linkFromText(typeof value === 'string' ? value : '')
            if (url) void save(url)
          }}
        >
          <label htmlFor="nx-paste-link" className="sr-only">
            Paste a post link
          </label>
          <input
            id="nx-paste-link"
            name="link"
            autoFocus
            placeholder="Paste a post link"
            // 16 px corners, 8 px padding: 8 px.
            className="h-10 min-w-0 flex-1 rounded-[8px] bg-black px-3 text-base text-nx-ink outline-none"
          />
          <button
            type="submit"
            className="h-10 rounded-[8px] bg-nx-accent px-4 text-sm font-extrabold text-black"
          >
            Save
          </button>
        </form>
      )}
      {toast && (
        <div className="pointer-events-auto w-full max-w-[380px]">
          {toast.state === 'queued' && (
            <div
              role="status"
              className="flex items-center gap-2 rounded-2xl bg-nx-surface p-3 text-sm font-bold text-nx-ink shadow-nx-toast"
            >
              <span className="flex-1">{'Queued · ' + toast.detail}</span>
              <button className="min-h-11 px-2 text-nx-accent" onClick={() => show(null)}>
                Done
              </button>
            </div>
          )}
          {toast.state === 'saved' && (
            <PasteToast
              state="saved"
              savedDetail={
                toast.post.duplicate
                  ? `${toast.post.author ? `@${toast.post.author} · ` : ''}already in your saves`
                  : toast.post.author
                    ? `@${toast.post.author}`
                    : undefined
              }
              action={savedAction?.(toast.post)}
            />
          )}
          {toast.state === 'failed' &&
            (toast.signIn ? (
              <div
                role="status"
                className="flex items-center gap-3 rounded-2xl bg-nx-surface/[.97] py-2.5 pl-4 pr-2.5 font-nx-sans text-nx-ink shadow-nx-toast"
              >
                <span className="flex-1 text-[15px] font-bold">{toast.message}</span>
                <a
                  href="/start"
                  // 16 − 10 leaves the 8 px floor.
                  className="h-9 rounded-[8px] bg-nx-accent px-3.5 text-[13px] font-extrabold leading-9 text-black"
                >
                  Sign in
                </a>
              </div>
            ) : toast.watchPath ? (
              <div
                role="status"
                className="flex items-center gap-3 rounded-2xl bg-nx-surface/[.97] py-2.5 pl-4 pr-2.5 font-nx-sans text-nx-ink shadow-nx-toast"
              >
                <span className="flex-1 text-[15px] font-bold">
                  {toast.message ? `Couldn’t save it: ${toast.message}` : 'Couldn’t save it'}
                </span>
                <button
                  type="button"
                  onClick={() => toast.watchPath && navigateToAppPath(toast.watchPath)}
                  className="h-9 shrink-0 rounded-[8px] bg-nx-accent px-3.5 text-[13px] font-extrabold text-black"
                >
                  Watch it anyway
                </button>
              </div>
            ) : (
              <PasteToast state="failed" />
            ))}
        </div>
      )}
    </div>
  )

  return { toast: node, pasteFromClipboard, save: (url: string) => void save(url) }
}

/**
 * From this width up the boards paste with ⌘V and show no pill, so it stays
 * out of sight until it has keyboard focus (like a skip link): still there to
 * Tab to, and still read out by screen readers.
 */
const KEYBOARD_ONLY = {
  md: 'md:sr-only md:focus-within:not-sr-only',
  lg: 'lg:sr-only lg:focus-within:not-sr-only',
} as const

/** The yellow Paste pill. */
export function PasteButton({
  onClick,
  className,
  keyboardOnlyFrom,
}: {
  onClick: () => void
  className?: string
  /** From this width up, show the pill only while it has keyboard focus. */
  keyboardOnlyFrom?: keyof typeof KEYBOARD_ONLY
}) {
  // Saving needs an account; signed out, the header offers Sign in instead.
  const { me, loading } = useAuthMe()
  if (!loading && !me?.authenticated) return null
  const pill = (
    <button
      type="button"
      onClick={onClick}
      aria-keyshortcuts={keyboardOnlyFrom ? 'Meta+V Control+V' : undefined}
      className={cn(
        'flex h-[38px] shrink-0 items-center gap-1.5 rounded-full bg-nx-accent px-3 text-sm font-extrabold text-black',
        !keyboardOnlyFrom && className,
      )}
    >
      <ClipboardPaste aria-hidden className="h-4 w-4" strokeWidth={2.2} />
      {/* Under 380px the header can't fit the word beside the on-their-way pill. */}
      <span className="max-[379px]:sr-only">Paste</span>
    </button>
  )
  if (!keyboardOnlyFrom) return pill
  // The wrapper does the hiding: sr-only on the pill would undo its padding.
  return (
    <span className={cn('flex shrink-0', KEYBOARD_ONLY[keyboardOnlyFrom], className)}>{pill}</span>
  )
}

function PasteAudience({
  url,
  onSave,
  onCancel,
}: {
  url: string
  onSave: (choice: Audience, id: string) => Promise<void>
  onCancel: () => void
}) {
  const { me, loading } = useAuthMe()
  if (loading)
    return (
      <div role="status" className="rounded-2xl bg-nx-sheet p-4 text-nx-ink">
        Checking your account…
      </div>
    )
  const user = me?.authenticated && me.user
  if (!user)
    return (
      <div
        role="status"
        className="pointer-events-auto flex items-center gap-4 rounded-2xl bg-nx-sheet p-4 text-nx-ink"
      >
        <span>Sign in to save posts</span>
        <a className="text-nx-accent" href="/start">
          Sign in
        </a>
        <button type="button" onClick={onCancel}>
          Close
        </button>
      </div>
    )
  return (
    <SavePrompt
      key={user.id}
      initial={!!user.privateDefault}
      details={url}
      onCancel={onCancel}
      onSave={(choice) => onSave(choice, user.id)}
    />
  )
}
