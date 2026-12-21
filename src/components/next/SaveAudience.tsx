'use client'

import { createPortal } from 'react-dom'
import { useEffect, useState, useRef } from 'react'
import { Check, Lock, Send, Users, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { NOTE_MAX } from '@/lib/people/note-text'
import { NxAvatar } from './primitives'

type Person = { username: string; name: string | null; avatarUrl: string | null }
export type Audience =
  { kind: 'private' | 'friends' } | { kind: 'direct'; person?: Person; message: string }
export const audienceLabel = (choice: Audience) => {
  if (choice.kind === 'direct')
    return choice.person ? 'Save and send to @' + choice.person.username : 'Choose a friend'
  return choice.kind === 'private' ? 'Save just for me' : 'Share with everyone'
}

export function SaveAudience({
  choice,
  change,
  disabled = false,
}: {
  choice: Audience
  change: (choice: Audience) => void
  disabled?: boolean
}) {
  const [people, setPeople] = useState<Person[]>()
  const [failed, setFailed] = useState(false)
  const [retry, setRetry] = useState(0)
  const direct = choice.kind === 'direct'
  useEffect(() => {
    if (!direct || people) return
    setFailed(false)
    const controller = new AbortController()
    void fetch('/api/posts/send?recipients=1', {
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
      cache: 'no-store',
    })
      .then(async (response) => {
        if (!response.ok) throw Error()
        const json = await response.json()
        if (json.direct !== true || !Array.isArray(json.people)) throw Error()
        if (!controller.signal.aborted) setPeople(json.people)
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true)
      })
    return () => controller.abort()
  }, [direct, people, retry])
  return (
    <fieldset className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0" disabled={disabled}>
      <legend className="mb-3 text-[15px] font-bold">Who can see your save?</legend>
      {(['private', 'direct', 'friends'] as const).map((kind) => {
        const Icon = kind === 'direct' ? Send : kind === 'private' ? Lock : Users
        const selected = choice.kind === kind
        const label =
          kind === 'direct' ? 'One friend' : kind === 'private' ? 'Just for me' : 'Everyone here'
        return (
          <label
            key={kind}
            className={cn(
              'flex min-h-14 cursor-pointer items-center gap-3 rounded-[18px] border px-4 py-2 text-base font-bold focus-within:ring-2 focus-within:ring-nx-accent',
              selected ? 'border-nx-accent bg-nx-accent/10' : 'border-transparent bg-nx-surface',
            )}
          >
            <input
              type="radio"
              name="audience"
              aria-label={label}
              checked={selected}
              className="sr-only"
              onChange={() => change(kind === 'direct' ? { kind, message: '' } : { kind })}
            />
            <Icon aria-hidden className="h-5 w-5 shrink-0" />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate">
                {kind === 'direct' && choice.kind === 'direct' && choice.person
                  ? 'Just @' + choice.person.username + ' and me'
                  : label}
              </span>
              <span className="text-[13px] font-normal text-nx-ink-soft">
                {kind === 'direct'
                  ? 'Send privately, outside the group feed.'
                  : kind === 'private'
                    ? 'Keep it in my saves.'
                    : 'Current and future members can see your save.'}
              </span>
            </span>
            {selected && <Check aria-hidden className="h-5 w-5 shrink-0 text-nx-accent" />}
          </label>
        )
      })}
      {choice.kind === 'direct' && (
        <>
          {failed ? (
            <button
              type="button"
              className="min-h-11 text-sm text-nx-accent"
              onClick={() => setRetry((n) => n + 1)}
            >
              Couldn’t load friends. Try again
            </button>
          ) : !people?.length ? (
            <span className="text-sm text-nx-ink-soft" role="status">
              {people ? 'There’s nobody else here yet.' : 'Finding friends…'}
            </span>
          ) : (
            <div
              className="flex min-w-0 gap-2 overflow-x-auto overscroll-x-contain py-1"
              role="group"
              aria-label="Choose one friend"
            >
              {people.map((person) => (
                <button
                  type="button"
                  key={person.username}
                  aria-pressed={person.username === choice.person?.username}
                  onClick={() => {
                    if (choice.person?.username !== person.username)
                      change({ kind: 'direct', person, message: '' })
                  }}
                  className="flex w-20 shrink-0 flex-col items-center gap-1 rounded-[14px] border border-transparent px-1 py-2 text-xs aria-pressed:border-nx-accent aria-pressed:bg-nx-accent/10"
                >
                  <NxAvatar
                    size={38}
                    author={{
                      handle: person.username,
                      avatarUrl: person.avatarUrl,
                      name: person.name ?? person.username,
                    }}
                  />
                  <span className="max-w-full truncate">{'@' + person.username}</span>
                </button>
              ))}
            </div>
          )}
          {choice.person && (
            <input
              className="h-12 w-full min-w-0 scroll-mb-24 rounded-[14px] bg-nx-raised px-3 text-base outline-none focus:ring-2 focus:ring-nx-accent"
              aria-label="Private message"
              placeholder="Private message (optional)"
              maxLength={NOTE_MAX}
              value={choice.message}
              onChange={(e) => change({ ...choice, message: e.target.value })}
            />
          )}
        </>
      )}
      <span className="mt-1 text-sm leading-snug text-nx-ink-soft">
        {direct
          ? 'Your saved note and tags stay private. Other people’s copies are unchanged.'
          : 'If you’ve saved this before, this updates who can see your save.'}
      </span>
    </fieldset>
  )
}

export function queueBody(choice: Audience, account: string, requestId: string, url: string) {
  if (choice.kind === 'direct' && !choice.person) throw Error('Choose a friend')
  return new URLSearchParams({
    account,
    requestId,
    url,
    audience: choice.kind === 'direct' ? 'direct:' + choice.person?.username : choice.kind,
    ...(choice.kind === 'direct' && choice.message.trim()
      ? { message: choice.message.trim() }
      : {}),
  })
}

/** Keep the choice local until the explicit action. Using a native modal
 * traps focus and keeps the player inert while a phone keyboard is open. */
export function SavePrompt({
  initial,
  details,
  onCancel,
  onSave,
}: {
  initial: boolean
  details?: string
  onCancel: () => void
  onSave: (choice: Audience) => Promise<void>
}) {
  const [choice, change] = useState<Audience>({ kind: initial ? 'private' : 'friends' })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const node = dialog.current
    if (!node) return
    if (node.showModal) node.showModal()
    else node.setAttribute('open', '')
    return () => node.close?.()
  }, [])
  return createPortal(
    <dialog
      ref={dialog}
      aria-label="Save to ADHX"
      onCancel={(event) => {
        event.preventDefault()
        if (!saving) onCancel()
      }}
      onKeyDown={(event) => event.stopPropagation()}
      className="fixed inset-x-0 bottom-0 top-auto m-0 mx-auto max-h-[92dvh] w-full max-w-[450px] overflow-y-auto overscroll-contain rounded-t-[28px] border-0 bg-nx-sheet p-5 pb-[max(20px,env(safe-area-inset-bottom))] font-nx-sans text-nx-ink shadow-nx-toast backdrop:bg-black/65 sm:inset-0 sm:my-auto sm:rounded-[28px]"
    >
      <form
        className="flex min-w-0 flex-col gap-4"
        onSubmit={async (e) => {
          e.preventDefault()
          if (saving || (choice.kind === 'direct' && !choice.person)) return
          setSaving(true)
          setError('')
          try {
            await onSave(choice)
          } catch (cause) {
            setError(cause instanceof Error ? cause.message : 'Try again in a moment.')
            setSaving(false)
          }
        }}
      >
        <div className="flex items-center justify-between gap-4">
          <h2 className="m-0 min-w-0 truncate font-nx-serif text-[32px] font-normal leading-tight">
            Save to ADHX
          </h2>
          <button
            type="button"
            aria-label="Cancel"
            onClick={onCancel}
            disabled={saving}
            className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-nx-plate"
          >
            <X aria-hidden className="h-5 w-5" />
          </button>
        </div>
        {details && (
          <p className="m-0 line-clamp-2 text-sm text-nx-ink-soft [overflow-wrap:anywhere]">
            {details}
          </p>
        )}
        <SaveAudience choice={choice} change={change} disabled={saving || !!error} />
        {error && (
          <span role="alert" className="text-sm text-nx-cream">
            {error}
          </span>
        )}
        <button
          type="submit"
          disabled={saving || (choice.kind === 'direct' && !choice.person)}
          className="min-h-12 break-words rounded-full bg-nx-accent px-3 py-2 text-base font-extrabold text-black disabled:opacity-60"
        >
          {saving ? 'Saving…' : error ? 'Try again' : audienceLabel(choice)}
        </button>
      </form>
    </dialog>,
    document.body,
  )
}
