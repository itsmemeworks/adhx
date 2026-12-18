'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Check, Smartphone, Trash2 } from 'lucide-react'
import { IN_CARD, SECONDARY, SettingsCard, timeSince } from './parts'
import {
  APP_DOWNLOADS,
  LocalOnlyWarning,
  PairCodeBox,
  Step,
  useLocalOnly,
  usePairCode,
} from './PairCode'

interface Phone {
  id: string
  name: string
  createdAt: string
  lastUsedAt: string | null
}

/**
 * Settings → Phone app: install ADHX Share, scan a one-time code to connect
 * it, and see or remove the phones that can save here.
 */
export function PhoneAppCard({
  gateway = false,
  children,
}: { gateway?: boolean; children?: React.ReactNode } = {}) {
  const [phones, setPhones] = useState<Phone[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [connected, setConnected] = useState<string | null>(null)
  const localOnly = useLocalOnly()
  const pair = usePairCode()
  const { pairing, expired, clear } = pair
  const [preparing, setPreparing] = useState(false)
  const generation = useRef(0)
  const knownIds = useRef<Set<string> | null>(null)

  const load = useCallback(async (signal?: AbortSignal): Promise<Phone[] | null> => {
    const id = ++generation.current
    try {
      const res = await fetch('/api/app/phones', {
        cache: 'no-store',
        signal: signal
          ? AbortSignal.any([signal, AbortSignal.timeout(10000)])
          : AbortSignal.timeout(10000),
      })
      if (!res.ok) throw new Error()
      const data = await res.json()
      if (signal?.aborted || generation.current !== id) return null
      if (!Array.isArray(data.phones)) throw new Error()
      const list: Phone[] = data.phones
      setPhones(list)
      return list
    } catch {
      if (signal?.aborted || generation.current !== id) return null
      setPhones((p) => p ?? [])
      setError('Couldn’t load your phones. Refresh to try again.')
      return null
    }
  }, [])

  useEffect(() => {
    if (!gateway) return
    const refresh = () => {
      if (!document.hidden) void load(AbortSignal.timeout(10000))
    }
    document.addEventListener('visibilitychange', refresh)
    return () => document.removeEventListener('visibilitychange', refresh)
  }, [gateway, load])

  useEffect(() => {
    const controller = new AbortController()
    void load(controller.signal)
    return () => controller.abort()
  }, [load])

  // While a code is up, watch for the phone arriving.
  useEffect(() => {
    if (!pairing || expired) return
    let timer: number | undefined
    let inFlight: AbortController | null = null
    let stopped = false
    const schedule = () => {
      if (!stopped && !document.hidden) timer = window.setTimeout(() => void poll(), 3000)
    }
    const poll = async () => {
      if (stopped || document.hidden || inFlight) return
      const request = new AbortController()
      inFlight = request
      const timeout = window.setTimeout(() => request.abort(), 10_000)
      const list = await load(request.signal)
      window.clearTimeout(timeout)
      inFlight = null
      if (stopped) return
      const known = knownIds.current
      const fresh = list?.find((p) => known && !known.has(p.id))
      if (fresh) {
        setConnected(fresh.name)
        clear()
      } else schedule()
    }
    const visible = () => {
      window.clearTimeout(timer)
      if (document.hidden) inFlight?.abort()
      else void poll()
    }
    document.addEventListener('visibilitychange', visible)
    schedule()
    return () => {
      stopped = true
      inFlight?.abort()
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', visible)
    }
  }, [pairing, expired, load, clear])

  async function showCode() {
    if (preparing || pair.busy) return
    setPreparing(true)
    setError(null)
    setConnected(null)
    try {
      // The settings page can have been open for hours. A phone added in
      // another tab since then must not count as accepting this new code.
      const list = await load()
      if (!list) return
      knownIds.current = new Set(list.map((p) => p.id))
      await pair.show()
    } finally {
      setPreparing(false)
    }
  }

  async function remove(phone: Phone) {
    if (!window.confirm(`Remove “${phone.name}”? It won’t be able to save here any more.`)) return
    setError(null)
    try {
      const res = await fetch(`/api/app/phones/${encodeURIComponent(phone.id)}`, {
        method: 'DELETE',
        signal: AbortSignal.timeout(10000),
      })
      if (!res.ok) throw new Error()
    } catch {
      setError('Couldn’t remove that phone. Try again.')
    }
    await load()
  }

  return (
    <SettingsCard
      id="phone-app"
      title="Phone app"
      sub="Save a post from X, TikTok or YouTube with Share → ADHX."
    >
      {children}
      {!gateway && (
        <div className="flex flex-col gap-5 sm:flex-row sm:items-start">
          <ol className="m-0 flex min-w-0 flex-1 list-none flex-col gap-4 p-0">
            <li className="flex items-start gap-3">
              <Step n={1} />
              <div className="flex flex-col gap-2">
                <span className="text-[15px] font-bold">Install the app</span>
                <div className="flex flex-wrap gap-2">
                  <a
                    href={APP_DOWNLOADS.ios.url}
                    target="_blank"
                    rel="noreferrer"
                    className={SECONDARY}
                  >
                    {APP_DOWNLOADS.ios.label}
                  </a>
                  <a
                    href={APP_DOWNLOADS.android.url}
                    target="_blank"
                    rel="noreferrer"
                    className={SECONDARY}
                  >
                    {APP_DOWNLOADS.android.label}
                  </a>
                </div>
              </div>
            </li>
            <li className="flex items-start gap-3">
              <Step n={2} />
              <div className="flex flex-col gap-1">
                <span className="text-[15px] font-bold">
                  <span className="md:hidden">
                    Open it here with Connect this phone, or scan the code
                  </span>
                  <span className="hidden md:inline">Open it and scan this code</span>
                </span>
                <span className="text-[13px] leading-relaxed text-nx-ink/65">
                  The code connects the app to this ADHX. It works once, for 10 minutes.
                </span>
                {localOnly && <LocalOnlyWarning />}
              </div>
            </li>
          </ol>

          <PairCodeBox
            state={{ ...pair, busy: pair.busy || preparing }}
            onShow={() => void showCode()}
          />
        </div>
      )}

      {connected && (
        <div
          role="status"
          className={`flex items-center gap-3 bg-nx-good/12 px-4 py-3 text-[15px] font-semibold text-nx-good ${IN_CARD}`}
        >
          <Check aria-hidden className="h-5 w-5 shrink-0" strokeWidth={3} />
          <span>{`${connected} is connected. Share a post to try it.`}</span>
        </div>
      )}

      <div className="flex flex-col gap-2">
        <span className="text-xs font-bold uppercase tracking-[0.08em] text-nx-ink/55">
          Connected phones
        </span>
        {phones === null ? (
          <span aria-hidden className={`nx-shimmer animate-nx-shimmer block h-14 ${IN_CARD}`} />
        ) : phones.length === 0 ? (
          <span className="text-[13px] text-nx-ink/55">None yet.</span>
        ) : (
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {phones.map((phone) => (
              <li
                key={phone.id}
                className={`flex items-center gap-3 bg-black/40 px-4 py-3 text-sm ${IN_CARD}`}
              >
                <Smartphone aria-hidden className="h-4 w-4 shrink-0 text-nx-ink/55" />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate font-bold">{phone.name}</span>
                  <span className="text-xs text-nx-ink/55">
                    {`Connected ${timeSince(phone.createdAt)} · ${phone.lastUsedAt ? `last used ${timeSince(phone.lastUsedAt)}` : 'not used yet'}`}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => void remove(phone)}
                  className={SECONDARY}
                  aria-label={`Remove ${phone.name}`}
                >
                  <Trash2 aria-hidden className="h-4 w-4" />
                  <span>Remove</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {(error ?? pair.error) && (
        <p role="alert" className="m-0 text-[13px] text-nx-danger">
          {error ?? pair.error}
        </p>
      )}
    </SettingsCard>
  )
}
