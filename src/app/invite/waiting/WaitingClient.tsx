'use client'

import { useEffect, useState } from 'react'
import { NxLogo } from '@/components/next/PrimaryNav'
import { Gob } from '@/components/next/Gob'
import { NxAvatar } from '@/components/next/primitives'

type Approval = 'pending' | 'declined'

const POLL_MS = 5_000

/**
 * "Waiting for Ana to let you in." Asks `/api/auth/approval` every few
 * seconds while the page is showing, and moves on to /invite/done (open the
 * feed) the moment an admin says yes.
 */
export function WaitingClient({
  username,
  admin,
  inviter,
  initial,
}: {
  username: string
  admin: string | null
  inviter: string | null
  initial: Approval
}) {
  const [approval, setApproval] = useState<Approval | 'expired'>(initial)

  useEffect(() => {
    if (approval !== 'pending') return
    let timer: number | undefined
    let stopped = false
    let active: AbortController | null = null
    const schedule = () => {
      if (!document.hidden && !stopped) timer = window.setTimeout(check, POLL_MS)
    }
    const check = async () => {
      if (stopped || active || document.hidden) return
      const request = new AbortController()
      active = request
      const timeout = window.setTimeout(() => request.abort(), 10_000)
      try {
        const res = await fetch('/api/auth/approval', { cache: 'no-store', signal: request.signal })
        const data = (await res.json().catch(() => ({}))) as { approval?: string | null }
        if (stopped || request.signal.aborted) return
        if (res.status === 401) {
          setApproval('expired')
          return
        }
        if (res.ok && data.approval === 'approved') {
          window.location.replace('/invite/done')
          return
        }
        if (res.ok && data.approval === 'declined') {
          setApproval('declined')
          return
        }
      } catch {
        // Temporary failures can recover without re-submitting the form.
      } finally {
        active = null
        window.clearTimeout(timeout)
      }
      schedule()
    }
    const onVisible = () => {
      window.clearTimeout(timer)
      if (document.hidden) active?.abort()
      else void check()
    }
    schedule()
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      stopped = true
      active?.abort()
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [approval])

  const who = admin ?? 'whoever runs this ADHX'

  return (
    <div className="min-h-dvh bg-nx-bg font-nx-sans text-nx-cream">
      <header className="flex h-16 items-center justify-between gap-3 border-b border-white/[0.08] px-4 md:h-[72px] md:px-8">
        <NxLogo />
        {username && (
          <span className="flex h-10 items-center gap-2 whitespace-nowrap rounded-full border border-white/[0.08] bg-nx-surface pl-1 pr-3.5 text-sm font-semibold">
            <NxAvatar author={{ avatarUrl: null, handle: username, name: username }} size={30} />
            <span>{username}</span>
          </span>
        )}
      </header>
      <main className="mx-auto flex w-full max-w-[560px] flex-col gap-6 px-6 py-10 md:py-16">
        {approval === 'expired' ? (
          <>
            <h1 className="m-0 font-nx-serif text-5xl">This browser lost your sign-in.</h1>
            <p className="m-0 text-nx-ink-soft">
              Return to the browser you joined from. If this is that browser, tell the person who
              invited you the name you chose. No need to join twice.
            </p>
          </>
        ) : approval === 'pending' ? (
          <>
            <div className="flex items-start gap-4">
              <h1 className="m-0 min-w-0 flex-1 font-nx-serif text-[48px] font-normal leading-[0.98] tracking-[-0.01em] md:text-[64px]">
                {`Waiting for ${who} to let you in.`}
              </h1>
              <Gob size={72} mood="busy" className="mt-1 shrink-0" />
            </div>
            <p className="m-0 text-[17px] leading-[1.45] text-nx-ink-soft">
              {`${inviter ? `${inviter} invited you. ` : ''}Send your name to ${who} so they know it’s you. This page opens the moment you’re approved.`}
            </p>
            <div
              role="status"
              className="flex items-center gap-3.5 rounded-[22px] border border-white/[0.08] bg-nx-surface px-[18px] py-4 text-[15px]"
            >
              <span
                aria-hidden
                className="relative flex h-[22px] w-[22px] flex-none items-center justify-center"
              >
                <span className="absolute -inset-2 rounded-full bg-nx-accent/10" />
                <span className="absolute -inset-0.5 rounded-full bg-nx-accent/[0.22]" />
                <span className="relative h-3 w-3 rounded-full bg-nx-accent" />
              </span>
              <span className="font-semibold">
                {username ? `You’re @${username}. Come back in this same browser.` : 'Hang tight.'}
              </span>
            </div>
          </>
        ) : (
          <div className="flex flex-col gap-4">
            <div className="flex items-start gap-4">
              <h1 className="m-0 min-w-0 flex-1 font-nx-serif text-[48px] font-normal leading-[0.98] md:text-[64px]">
                Not this time.
              </h1>
              <Gob size={72} mood="shut" className="mt-1 shrink-0" />
            </div>
            <p className="m-0 text-[17px] leading-[1.45] text-nx-ink-soft">
              {inviter
                ? `${who} didn’t let this account in. Ask ${inviter} if that’s a mistake.`
                : `${who} didn’t let this account in.`}
            </p>
          </div>
        )}
      </main>
    </div>
  )
}
