'use client'

import Link from 'next/link'
import { lazy, Suspense, useState } from 'react'
import { ArrowRight, ChevronDown, Smartphone } from 'lucide-react'
import { inviteAudience } from '@/lib/auth/invite-audience'
import { FEED_KINDS } from '@/lib/feed/blend'
import { feedPlayHref } from '@/components/next/theater/queue'
import { NxLogo } from '@/components/next/PrimaryNav'
import { Gob } from '@/components/next/Gob'
import { NxAvatar } from '@/components/next/primitives'
import { PRIMARY } from '@/components/next/settings/parts'

// Opening a link shouldn't mint a phone credential or fetch the QR library.
const PhoneAppCard = lazy(async () => ({
  default: (await import('@/components/next/settings/PhoneAppCard')).PhoneAppCard,
}))

interface Person {
  username: string
  name: string | null
  avatarUrl: string | null
}

export function InviteDoneClient({
  username,
  displayName,
  avatarUrl,
  inviter,
  hasEmail,
  privateDefault,
}: {
  username: string
  displayName?: string | null
  avatarUrl?: string | null
  inviter?: Person | null
  hasEmail: boolean
  privateDefault: boolean
}) {
  const { summary, choice } = inviteAudience(privateDefault)
  const [showPhone, setShowPhone] = useState(false)
  const name = (displayName?.trim() || username).split(/\s+/)[0] || username
  const first = name.charAt(0).toUpperCase() + name.slice(1)
  const host = inviter?.name?.trim() || inviter?.username
  return (
    <div className="min-h-dvh bg-nx-bg font-nx-sans text-nx-cream">
      <header className="flex h-16 items-center justify-between gap-3 border-b border-white/[0.08] px-4 md:h-[72px] md:px-8">
        <NxLogo />
        <span className="flex h-10 min-w-0 items-center gap-2 rounded-full border border-white/[0.08] bg-nx-surface pl-1 pr-3.5 text-sm font-semibold">
          <NxAvatar
            author={{
              avatarUrl: avatarUrl ?? null,
              handle: username,
              name: displayName || username,
            }}
            size={30}
          />
          <span className="truncate">{'@' + username}</span>
        </span>
      </header>
      <main className="mx-auto flex w-full max-w-[640px] flex-col gap-6 px-5 pb-12 pt-9 md:pt-16">
        <div className="flex flex-col items-start gap-4">
          <Gob size={72} mood="idle" className="-ml-2" />
          <h1 className="m-0 max-w-full break-words font-nx-serif text-[clamp(44px,10vw,72px)] font-normal leading-none tracking-[-0.02em]">
            {'You’re in, ' + first + '.'}
          </h1>
          <p className="m-0 text-[18px] leading-snug text-nx-ink-soft">
            {host
              ? 'See what ' + host + ' and friends have been saving.'
              : 'See what your friends have been saving.'}
          </p>
          {/* Include articles and text on the first visit, even in a quiet group.
              An explicit link does not overwrite the account's feed preferences. */}
          <Link
            prefetch
            href={feedPlayHref('new', FEED_KINDS)}
            className={PRIMARY + ' mt-2 w-full sm:w-auto'}
          >
            <span>Open the feed</span>
            <ArrowRight aria-hidden className="h-5 w-5" />
          </Link>
        </div>
        <div className="flex flex-col gap-3 rounded-[22px] border border-white/[0.08] bg-nx-surface p-5 text-[15px] text-nx-ink-soft">
          <p className="m-0">
            <strong className="text-nx-cream">{summary}</strong> <span>{choice}</span>
          </p>
          <p className="m-0">
            <span>Bookmark the feed in this browser.</span>
            {!hasEmail && (
              <>
                {' '}
                <a
                  className="font-semibold text-nx-accent underline underline-offset-4"
                  href="/settings#you"
                >
                  Add an email
                </a>{' '}
                <span>to get back in on another device.</span>
              </>
            )}
          </p>
        </div>
        <button
          className="flex min-h-12 items-center gap-3 text-left text-[15px] font-semibold"
          type="button"
          aria-expanded={showPhone}
          aria-controls="optional-phone"
          onClick={() => setShowPhone((v) => !v)}
        >
          <Smartphone aria-hidden className="h-5 w-5 shrink-0" />
          <span className="flex-1">Connect the phone app</span>
          <span className="text-sm font-normal text-nx-ink-faint">Optional</span>
          <ChevronDown aria-hidden className={showPhone ? 'h-5 w-5 rotate-180' : 'h-5 w-5'} />
        </button>
        <div hidden={!showPhone} id="optional-phone">
          {showPhone && (
            <Suspense fallback={<span role="status">Loading phone settings…</span>}>
              <PhoneAppCard />
            </Suspense>
          )}
        </div>
      </main>
    </div>
  )
}
