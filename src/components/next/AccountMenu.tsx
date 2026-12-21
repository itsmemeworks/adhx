'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { CalendarDays, Inbox, KeyRound, LogOut, RefreshCw, Settings, UserPlus } from 'lucide-react'
import { SIGN_IN_LINKS_HREF } from '@/lib/next-ui/routes'
import { useAuthMe, type AuthMe } from '@/components/auth/useAuthMe'
import { cn } from '@/lib/utils'
import { NxAvatar } from './primitives'

export const INVITE_COUNTS_EVENT = 'adhx:invite-counts'
export const CHECK_INVITES_EVENT = 'adhx:check-invites'
export type InviteCounts = { joins: number; signIns: number; changed?: boolean }

function counts(data: AuthMe): InviteCounts {
  return { joins: data.waitingJoins ?? 0, signIns: data.waitingSignIns ?? 0 }
}

function joinLabel(n: number) {
  return n === 1 ? '1 friend waiting' : `${n} friends waiting`
}

/** Where an admin passes sign-in links on. */
export { SIGN_IN_LINKS_HREF }

/** Recovery for buffered streams, other web processes and expiring links. */
const WAITING_POLL_MS = 30_000

function waitingLabel(n: number): string {
  return n === 1 ? '1 sign-in link waiting' : `${n} sign-in links waiting`
}

/** Where "Sync" goes: Settings' X card, which connects X if needed, then syncs. */
export const SYNC_HREF = '/settings?sync=1'

/**
 * Your avatar in the header, opening Sync X bookmarks, Settings and Sign out.
 * For an admin with friends waiting for a sign-in link, a count on the avatar
 * and a way to the links. Signed out, a Sign in button instead.
 */
export function AccountMenu({
  className,
  avatarOnPhones = true,
}: {
  className?: string
  /** False where phones have no room for the avatar (the theater); Sign in still shows. */
  avatarOnPhones?: boolean
}) {
  const { me, loading, refresh } = useAuthMe()
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const [updated, setUpdated] = useState<{ account: AuthMe; counts: InviteCounts } | null>(null)

  // Share initial discovery with AppShell. Only an active admin needs
  // invalidations. The stream never contains invitations or credentials.
  useEffect(() => {
    if (!me?.authenticated || !me.isAdmin) return
    let controller: AbortController | null = null
    let timer: number | undefined
    let disposed = false
    let changed = false
    let again = false
    async function check() {
      if (document.hidden || disposed) return
      if (controller) {
        again = true
        return
      }
      window.clearTimeout(timer)
      const request = new AbortController()
      controller = request
      const timeout = window.setTimeout(() => request.abort(), 10_000)
      try {
        const res = await fetch('/api/auth/me', { signal: request.signal, cache: 'no-store' })
        if (!res.ok) return
        const data: AuthMe = await res.json()
        if (disposed || request.signal.aborted || !me) return
        if (!data.authenticated || !data.isAdmin || data.user?.id !== me.user?.id) {
          void refresh()
          return
        }
        const detail = { ...counts(data), changed }
        changed = false
        setUpdated({ account: me, counts: detail })
        window.dispatchEvent(new CustomEvent(INVITE_COUNTS_EVENT, { detail }))
      } catch {
        // A later check or returning to the tab will try again.
      } finally {
        window.clearTimeout(timeout)
        controller = null
        if (!disposed && !document.hidden) {
          timer = window.setTimeout(check, again ? 0 : WAITING_POLL_MS)
        }
        again = false
      }
    }
    const onVisibility = () => {
      window.clearTimeout(timer)
      if (document.hidden) controller?.abort()
      else void check()
    }
    const onCheck = (event: Event) => {
      // An approval and a new join can leave the count unchanged.
      changed ||= (event as CustomEvent<boolean>).detail === true
      void check()
    }
    if (!document.hidden) timer = window.setTimeout(check, WAITING_POLL_MS)
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener(CHECK_INVITES_EVENT, onCheck)
    return () => {
      disposed = true
      controller?.abort()
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener(CHECK_INVITES_EVENT, onCheck)
    }
  }, [me, refresh])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    const onDown = (e: PointerEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('pointerdown', onDown)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('pointerdown', onDown)
    }
  }, [open])

  if (!me?.authenticated) {
    if (loading || !me) return null
    // Signed out: a way in that brings you back to where you are.
    return (
      <a
        href={`/start?${new URLSearchParams({ returnTo: `${window.location.pathname}${window.location.search}` })}`}
        className={cn(
          'flex h-10 shrink-0 items-center whitespace-nowrap rounded-full bg-nx-cream px-3 text-sm font-extrabold text-black md:h-11 md:px-4',
          className,
        )}
      >
        Sign in
      </a>
    )
  }
  const handle = me.user?.username ?? 'you'
  const { joins, signIns } = updated?.account === me ? updated.counts : counts(me)
  const total = me.isAdmin ? joins + signIns : 0
  const alert = [joins && joinLabel(joins), signIns && waitingLabel(signIns)]
    .filter(Boolean)
    .join(', ')

  return (
    <div
      ref={root}
      className={cn('relative shrink-0', !avatarOnPhones && 'hidden md:block', className)}
    >
      <button
        type="button"
        aria-label={total > 0 ? `Your account, ${alert}` : 'Your account'}
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => setOpen((v) => !v)}
        className="group relative flex h-11 w-11 items-center justify-center rounded-[38%]"
      >
        <NxAvatar
          author={{
            avatarUrl: me.user?.avatarUrl ?? null,
            handle,
            name: me.user?.displayName ?? handle,
          }}
          size={44}
          className="group-hover:ring-2 group-hover:ring-white/40"
        />
        {total > 0 && (
          <span
            aria-hidden
            className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-nx-accent px-1 text-[11px] font-extrabold leading-none text-black ring-2 ring-black"
          >
            {total > 9 ? '9+' : String(total)}
          </span>
        )}
      </button>
      {open && (
        <div
          role="menu"
          aria-label="Your account"
          className="absolute right-0 top-12 z-50 flex w-[240px] flex-col gap-0.5 rounded-2xl bg-nx-sheet p-1.5 font-nx-sans text-sm text-nx-ink shadow-nx-toast"
        >
          <span className="truncate px-3 pb-1.5 pt-2 text-xs text-nx-ink/55">{`@${handle}`}</span>
          {me.isAdmin && (
            <Link
              role="menuitem"
              href={joins ? '/admin/invites#waiting' : '/admin/invites'}
              prefetch={false}
              className={cn(ROW, joins > 0 && 'font-bold text-nx-accent')}
              onClick={() => setOpen(false)}
            >
              <UserPlus aria-hidden className="h-4 w-4" />
              <span>{joins ? joinLabel(joins) : 'Invite friends'}</span>
            </Link>
          )}
          {me.isAdmin && signIns > 0 && (
            <Link
              role="menuitem"
              href={SIGN_IN_LINKS_HREF}
              className={cn(ROW, 'font-bold text-nx-accent')}
              onClick={() => setOpen(false)}
            >
              <KeyRound aria-hidden className="h-4 w-4" />
              <span>{waitingLabel(signIns)}</span>
            </Link>
          )}
          {(me.xConnected || me.xAvailable !== false) && (
            <Link role="menuitem" href={SYNC_HREF} className={ROW} onClick={() => setOpen(false)}>
              <RefreshCw aria-hidden className="h-4 w-4" />
              <span>{me.xConnected ? 'Sync X bookmarks' : 'Connect X'}</span>
            </Link>
          )}
          <Link
            role="menuitem"
            href="/play?feed=sent"
            prefetch={false}
            className={ROW}
            onClick={() => setOpen(false)}
          >
            <Inbox aria-hidden className="h-4 w-4" />
            <span>Sent to me</span>
          </Link>
          <Link
            role="menuitem"
            href="/play?feed=weekly"
            prefetch={false}
            className={ROW}
            onClick={() => setOpen(false)}
          >
            <CalendarDays aria-hidden className="h-4 w-4" />
            <span>Weekly highlights</span>
          </Link>
          <Link role="menuitem" href="/settings" className={ROW} onClick={() => setOpen(false)}>
            <Settings aria-hidden className="h-4 w-4" />
            <span>Settings</span>
          </Link>
          <button
            type="button"
            role="menuitem"
            className={ROW}
            onClick={() => {
              void fetch('/api/auth/logout', { method: 'POST' }).finally(() =>
                window.location.assign('/'),
              )
            }}
          >
            <LogOut aria-hidden className="h-4 w-4" />
            <span>Sign out</span>
          </button>
        </div>
      )}
    </div>
  )
}

/** A menu row: the menu's 16 px corners less its 6 px padding. */
const ROW =
  'flex h-10 w-full items-center gap-2.5 rounded-[10px] px-3 text-left hover:bg-white/10 focus-visible:bg-white/10'
