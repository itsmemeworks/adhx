'use client'

import Link from 'next/link'
import { useState, useEffect } from 'react'
import { Download, Share, Smartphone, X } from 'lucide-react'
import { useAndroidInstallPrompt, isStandaloneDisplay } from '@/components/AndroidInstall'
import { getPlatformType, type PlatformType } from '@/lib/platform'
import { phoneInstall, type PhoneInstall } from '@/lib/app/phone-install'
import { PRIMARY, SECONDARY } from './settings/parts'

interface Props {
  config?: PhoneInstall
  account: string
  compact?: boolean
  inline?: boolean
}

/** The feed never blocks on an install, and never advertises an unconfigured store. */
export function PhoneOffer({ config, account, compact = false, inline = false }: Props) {
  const [platform, setPlatform] = useState<PlatformType>()
  const [closed, setClosed] = useState(true)
  const [hint, setHint] = useState('')
  const [origin, setOrigin] = useState('')
  const [inApp, setInApp] = useState(false)
  const { deferred, install } = useAndroidInstallPrompt()
  const dismissed = 'adhx:phone-offer:v1:' + account
  useEffect(() => {
    setPlatform(getPlatformType())
    setOrigin(window.location.origin)
    setInApp(/FBAN|FBAV|Instagram|WhatsApp|; wv\)/i.test(navigator.userAgent))
    try {
      setClosed(isStandaloneDisplay() || localStorage.getItem(dismissed) === '1')
    } catch {
      setClosed(true)
    }
  }, [dismissed])
  const links = phoneInstall(config)
  if (!platform || platform === 'desktop') return null
  const connect = links.connect && origin.startsWith('https://')
  const store = connect && links[platform]
  const canInstall = platform === 'android' && deferred && !isStandaloneDisplay()
  const shortcut = platform === 'ios' && links.shortcut
  const action = store || shortcut || canInstall
  const dismiss = () => {
    setClosed(true)
    try {
      localStorage.setItem(dismissed, '1')
    } catch {
      /* still dismiss for this page */
    }
  }
  if (compact) {
    if (closed || !action || inApp) return null
    return (
      <aside
        aria-label="Phone setup"
        className={
          // Keep the offer above the full feed (z-40) and clear of the player controls.
          (inline
            ? 'mt-3 shrink-0'
            : 'fixed inset-x-0 top-[max(68px,calc(env(safe-area-inset-top)+56px))] z-[41] max-[380px]:right-[64px] md:top-20') +
          ' mx-auto flex w-fit max-w-[calc(100%-24px)] items-center rounded-full border border-white/15 bg-nx-sheet/95 p-1 shadow-nx-toast'
        }
      >
        <Link
          className="flex min-h-11 items-center gap-2 rounded-full bg-nx-accent px-4 text-[15px] font-extrabold text-black"
          onClick={dismiss}
          href="/settings#phone-app"
        >
          <Share aria-hidden className="h-4 w-4 max-[360px]:hidden" />
          <span>Add ADHX to Share</span>
        </Link>
        <button
          aria-label="Dismiss phone setup"
          type="button"
          className="flex h-11 w-11 items-center justify-center rounded-full text-nx-ink"
          onClick={dismiss}
        >
          <X aria-hidden className="h-5 w-5" />
        </button>
      </aside>
    )
  }
  if (!connect && !action && !hint) return null
  if (inApp)
    return (
      <p className="m-0 text-[15px] text-nx-ink-soft">
        Choose Open in browser from the menu. Use the browser where you joined ADHX.
      </p>
    )
  const storeName =
    platform === 'android'
      ? 'Get it on Google Play'
      : links.ios?.startsWith('https://testflight.')
        ? 'Get it on TestFlight'
        : 'Get it on the App Store'
  return (
    <div className="flex flex-col gap-3">
      {store && (
        <a href={store} className={PRIMARY} rel="noreferrer">
          <Download aria-hidden className="h-5 w-5" />
          <span>{storeName}</span>
        </a>
      )}
      {connect && (
        <a
          className={SECONDARY + ' !whitespace-normal text-center'}
          href={'com.adhx.share://connect?server=' + encodeURIComponent(origin)}
          rel="noreferrer"
        >
          <Smartphone aria-hidden className="h-5 w-5" />
          <span>Connect this phone</span>
        </a>
      )}
      {store && (
        <p className="m-0 text-[15px] leading-snug text-nx-ink-soft">
          {platform === 'ios' && links.ios?.startsWith('https://testflight.')
            ? 'If asked, install TestFlight first. Return to the link to accept the beta and install ADHX. '
            : ''}
          {
            'Once installed, tap Connect this phone and confirm your name in the browser where you joined.'
          }
        </p>
      )}
      {canInstall && (
        <button
          type="button"
          className={store ? SECONDARY : PRIMARY}
          onClick={async () =>
            setHint(
              (await install())
                ? 'Open a post and try Share → ADHX.'
                : 'You can keep using ADHX here.',
            )
          }
        >
          <Download aria-hidden className="h-5 w-5" />
          <span>Install from Chrome</span>
        </button>
      )}
      {shortcut && (
        <>
          <a className={store ? SECONDARY : PRIMARY} href={shortcut} rel="noreferrer">
            <Share aria-hidden className="h-5 w-5" />
            <span>Add the iPhone shortcut</span>
          </a>
          <p className="m-0 text-[15px] leading-snug text-nx-ink-soft">
            Tap Add Shortcut. From a post, tap Share, then Save to ADHX. Use the browser where you
            joined.
          </p>
        </>
      )}
      {!action && connect && !hint && (
        <p className="m-0 text-[15px] text-nx-ink-soft">
          {platform === 'android'
            ? 'In Chrome, try Install app in the menu. If ADHX doesn’t appear under Share, paste the post link in your feed.'
            : 'Already installed? Confirm your name in the browser where you joined. You can also paste a link in your feed.'}
        </p>
      )}
      {hint && (
        <span role="status" className="text-[15px] text-nx-ink-soft">
          {hint}
        </span>
      )}
    </div>
  )
}
