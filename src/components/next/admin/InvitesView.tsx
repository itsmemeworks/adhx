'use client'

import { WelcomePicker, picksPayload, type ClipPick } from '../settings/WelcomePicker'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { CHECK_INVITES_EVENT, INVITE_COUNTS_EVENT, type InviteCounts } from '../AccountMenu'
import type { InvitesBoard } from '@/lib/admin/boards/moderation'
import { inviteAudience } from '@/lib/auth/invite-audience'
import { SIGN_IN_LINKS_ID } from '@/lib/next-ui/routes'
import { cn } from '@/lib/utils'
import { copyText, useAdminAction } from './actions'
import {
  BTN,
  BTN_SM,
  Card,
  CardHead,
  Chip,
  Face,
  PRIMARY_BTN,
  PRIMARY_SM,
  PageTitle,
  TD,
  TH,
  TableBox,
  WaitingFace,
  agoShort,
  displayName,
  names,
} from './parts'

const MODES: { id: InvitesBoard['mode']; label: string; hint: (admins: string) => string }[] = [
  { id: 'admin', label: 'Only admins', hint: (admins) => admins || 'Admins only' },
  { id: 'approve', label: 'Anyone, I approve', hint: () => 'New faces wait for an admin' },
  { id: 'anyone', label: 'Anyone', hint: () => 'Straight in, no approval' },
]

function expiresIn(ms: number, now = Date.now()): string {
  const days = Math.round((ms - now) / (24 * 60 * 60_000))
  if (days >= 2) return `in ${days} days`
  const hours = Math.max(1, Math.round((ms - now) / 3_600_000))
  return hours >= 24 ? 'in a day' : hours === 1 ? 'in an hour' : `in ${hours} hours`
}

/** A group link's state chip: "Group · 3 of 25 joined · 2 waiting". */
function groupState(
  group: NonNullable<InvitesBoard['links'][number]['group']>,
  state: InvitesBoard['links'][number]['state'],
): string {
  const parts = [`Group · ${group.joined} of ${group.maxUses} joined`]
  if (group.joinedWaiting) parts.push(`${group.joinedWaiting} waiting`)
  else if (state === 'expired') parts.push('expired')
  else if (state === 'cancelled') parts.push('cancelled')
  return parts.join(' · ')
}

function lastsFor(ms: number, now = Date.now()): string {
  const mins = Math.max(1, Math.round((ms - now) / 60_000))
  return `lasts ${mins} more min`
}

interface ReadyInvite {
  id: string
  url: string
  group: boolean
  expiresAt: number
}

function inviteMessage(invite: ReadyInvite) {
  const { summary, choice } = inviteAudience(invite.group)
  return [
    invite.group
      ? 'Join our ADHX. Open this in Safari or Chrome, pick a name and tap Join. Message me your name here so I know who to let in.'
      : 'Join me on ADHX. Open this in Safari or Chrome, pick a name and tap Join. This link lets one person straight in. Please keep it to yourself.',
    invite.url,
    `Keep using the same browser. ${summary} ${choice}`,
  ].join('\n\n')
}

export function InvitesView({ data }: { data: InvitesBoard }) {
  const { run, busy, error } = useAdminAction()
  const router = useRouter()
  // Only this visit can re-copy an original. The server keeps a hash.
  const [known, setKnown] = useState<Record<string, ReadyInvite>>({})
  const [active, setActive] = useState<string>()
  const [clips, setClips] = useState<ClipPick[]>([])
  const [approvals, setApprovals] = useState<Record<string, ClipPick[]>>({})
  const [copied, setCopied] = useState<string | null>(null)
  const [fallback, setFallback] = useState<string | null>(null)
  const [canShare, setCanShare] = useState(false)
  const admins = names(data.admins.map(displayName))
  const made = active ? known[active] : undefined
  const waiting = data.requests.length
  const held = data.signIn.links.length
  useEffect(() => {
    setCanShare(typeof navigator.share === 'function')
    const sync = (e: Event) => {
      const { joins, signIns, changed } = (e as CustomEvent<InviteCounts>).detail
      if (changed || joins !== waiting || signIns !== held) router.refresh()
    }
    window.addEventListener(INVITE_COUNTS_EVENT, sync)
    return () => window.removeEventListener(INVITE_COUNTS_EVENT, sync)
  }, [router, waiting, held])

  // Only a visible invitations page needs a live connection. An update
  // asks the account menu to recheck this administrator before refreshing.
  useEffect(() => {
    if (typeof EventSource === 'undefined') return
    let stream: EventSource | undefined
    function connect() {
      stream?.close()
      if (document.hidden) return
      stream = new EventSource('/api/admin/invites/stream')
      stream.onopen = () => window.dispatchEvent(new CustomEvent(CHECK_INVITES_EVENT))
      stream.addEventListener('refresh', () => {
        window.dispatchEvent(new CustomEvent(CHECK_INVITES_EVENT, { detail: true }))
      })
    }
    connect()
    document.addEventListener('visibilitychange', connect)
    return () => {
      stream?.close()
      document.removeEventListener('visibilitychange', connect)
    }
  }, [])

  useEffect(() => {
    setKnown((previous) => {
      const entries = Object.entries(previous)
      const keep = entries.filter(([id]) =>
        data.links.some((l) => l.id === id && l.state === 'waiting'),
      )
      return keep.length === entries.length ? previous : Object.fromEntries(keep)
    })
  }, [data.links])

  useEffect(() => {
    if (!made) return
    const timer = window.setTimeout(
      () => {
        setActive(undefined)
        router.refresh()
      },
      Math.max(made.expiresAt - Date.now(), 0),
    )
    return () => window.clearTimeout(timer)
  }, [made, router])

  async function copy(key: string, value: string) {
    setFallback(null)
    if (await copyText(value)) {
      setCopied(key)
      setTimeout(() => setCopied((c) => (c === key ? null : c)), 2000)
    } else {
      setCopied(null)
      setFallback(key)
    }
  }

  async function share(invite: ReadyInvite) {
    try {
      await navigator.share({ text: inviteMessage(invite) })
    } catch (e) {
      if ((e as Error)?.name !== 'AbortError') setFallback('message')
    }
  }

  function ready(res: Record<string, unknown> | null, group: boolean) {
    if (
      typeof res?.url !== 'string' ||
      typeof res.id !== 'string' ||
      typeof res.expiresAt !== 'string'
    )
      return
    const invite = { id: res.id, url: res.url, group, expiresAt: Date.parse(res.expiresAt) }
    if (!Number.isFinite(invite.expiresAt)) return
    setActive(invite.id)
    setCopied(null)
    setFallback(null)
    setKnown((k) => ({ ...k, [invite.id]: invite }))
  }

  async function makeLink(group: boolean) {
    const res = await run(group ? 'make-group' : 'make', '/api/invites', {
      body: group ? { group: true } : clips.length ? { picks: picksPayload(clips) } : {},
    })
    if (!group && res?.url) setClips([])
    ready(res, group)
  }

  async function copyInvite(id: string, group: boolean) {
    const existing = known[id]
    if (existing && existing.expiresAt > Date.now()) {
      setActive(id)
      await copy(id, existing.url)
      return
    }
    if (
      !window.confirm(
        'Replace this link? Everyone who still has the old link will need the new one. The expiry stays the same.',
      )
    )
      return
    const res = await run(`link:${id}`, `/api/invites/${encodeURIComponent(id)}/link`, { body: {} })
    ready(res, group)
  }

  async function cancel(id: string) {
    if (
      !window.confirm(
        'Cancel this link? Nobody else can use it. People who have already joined or asked to join keep their place.',
      )
    )
      return
    const res = await run(`cancel:${id}`, `/api/invites/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    })
    if (res) {
      if (id === active) setActive(undefined)
      setKnown((k) => {
        const next = { ...k }
        delete next[id]
        return next
      })
    }
  }

  return (
    <>
      <PageTitle
        title="Invites"
        sub={`Group links last 7 days. Up to ${data.groupMaxUses} people can ask to join. Check each name with your friend before you let them in. A single invite lets the first person straight in.`}
        right={
          <span className="flex flex-wrap gap-2">
            <button
              type="button"
              className={PRIMARY_BTN}
              disabled={!!busy}
              onClick={() => void makeLink(true)}
            >
              Make a group link
            </button>
            <button
              type="button"
              className={BTN}
              disabled={!!busy}
              onClick={() => void makeLink(false)}
            >
              Invite one person
            </button>
          </span>
        }
      />
      <WelcomePicker single value={clips} onChange={setClips} disabled={!!busy} />
      {error && (
        <p className="text-nx-danger" role="alert">
          {error}
        </p>
      )}
      <div role="status" className="empty:hidden xl:hidden">
        {waiting > 0 && (
          <a
            href="#waiting"
            className="flex min-h-11 items-center justify-between gap-2 rounded-2xl bg-nx-accent/10 px-4 py-2 text-sm font-bold text-nx-accent"
          >
            <span>{waiting === 1 ? '1 friend waiting' : `${waiting} friends waiting`}</span>
            <span>Review ↓</span>
          </a>
        )}
      </div>
      {made && (
        <Card accent className="flex min-w-0 flex-col gap-3 px-4 py-4 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <strong>{made.group ? 'Group link ready' : 'Single invite ready'}</strong>
            <Chip tone="accent">
              {made.group ? 'You approve each name' : 'One use · instant access'}
            </Chip>
            <span
              className="text-nx-ink-soft"
              suppressHydrationWarning
            >{`Expires ${expiresIn(made.expiresAt)}`}</span>
          </div>
          <input
            className="w-full min-w-0 rounded-xl bg-nx-plate p-3 font-mono text-[13px]"
            aria-label="New invitation"
            readOnly
            value={made.url}
            onFocus={(e) => e.target.select()}
          />
          <span className="text-nx-ink-soft">
            Save a copy before leaving this page. You can replace it later.
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className={PRIMARY_BTN}
              onClick={() => void copy('message', inviteMessage(made))}
            >
              {copied === 'message' ? 'Message copied' : 'Copy message'}
            </button>
            <button type="button" className={BTN} onClick={() => void copy(made.id, made.url)}>
              {copied === made.id ? 'Copied' : 'Copy link'}
            </button>
            {canShare && (
              <button type="button" className={BTN} onClick={() => void share(made)}>
                Share
              </button>
            )}
          </div>
          {fallback === 'message' && (
            <textarea
              aria-label="Invitation message"
              className="w-full rounded-xl bg-nx-plate p-3"
              rows={7}
              readOnly
              value={inviteMessage(made)}
              onFocus={(e) => e.target.select()}
            />
          )}
          {(fallback === made.id || fallback === 'message') && (
            <span role="status">Select and copy the text above.</span>
          )}
        </Card>
      )}

      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
        <Card className="flex flex-col gap-3 px-[18px] py-4">
          <CardHead title="Who can invite" />
          <div
            role="radiogroup"
            aria-label="Who can invite"
            className="grid grid-cols-[minmax(0,1fr)] gap-2.5 sm:grid-cols-3"
          >
            {MODES.map((m) => {
              const on = data.mode === m.id
              return (
                <label
                  key={m.id}
                  className={cn(
                    'flex cursor-pointer flex-col gap-1 rounded-2xl border-[1.5px] bg-nx-plate px-3.5 py-3',
                    on ? 'border-nx-accent' : 'border-transparent',
                  )}
                >
                  <span className="flex items-center gap-2">
                    <input
                      type="radio"
                      name="who-can-invite"
                      checked={on}
                      disabled={!!busy}
                      onChange={() =>
                        void run('mode', '/api/people', {
                          method: 'PATCH',
                          body: { inviteMode: m.id },
                        })
                      }
                      className="accent-nx-accent"
                    />
                    <span className="text-sm font-extrabold">{m.label}</span>
                  </span>
                  <span className="text-xs text-nx-ink-faint">{m.hint(admins)}</span>
                </label>
              )
            })}
          </div>
        </Card>
        <Card
          id="waiting"
          accent={data.requests.length > 0}
          className="flex scroll-mt-24 flex-col gap-2.5 px-[18px] py-4"
        >
          <CardHead title="Waiting for you" note={String(data.requests.length)} />
          {data.requests.length ? (
            data.requests.map((r) => (
              <div key={r.id} className="flex flex-col gap-2.5">
                <div className="flex items-center gap-2.5">
                  <WaitingFace />
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="break-all text-sm font-extrabold">{r.username}</span>
                    <span className="text-xs text-nx-ink-faint" suppressHydrationWarning>
                      {[
                        r.invitedBy
                          ? r.viaGroupLink
                            ? `Joined with ${r.invitedBy.name || r.invitedBy.username}’s group link`
                            : `Invited by ${r.invitedBy.name || r.invitedBy.username}`
                          : null,
                        agoShort(r.askedAt),
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </span>
                </div>
                <WelcomePicker
                  person={r.username}
                  value={approvals[r.id]}
                  onChange={(picks) => setApprovals((all) => ({ ...all, [r.id]: picks }))}
                  disabled={!!busy}
                />
                <span className="flex gap-2">
                  <button
                    type="button"
                    className={cn(BTN_SM, 'min-h-11')}
                    disabled={!!busy}
                    onClick={() =>
                      void run('decline', `/api/people/requests/${encodeURIComponent(r.id)}`, {
                        body: { decision: 'decline' },
                      })
                    }
                  >
                    Decline
                  </button>
                  <button
                    type="button"
                    className={cn(PRIMARY_SM, 'min-h-11')}
                    disabled={!!busy}
                    onClick={() =>
                      void run('approve', `/api/people/requests/${encodeURIComponent(r.id)}`, {
                        body: { decision: 'approve', picks: picksPayload(approvals[r.id]) },
                      })
                    }
                  >
                    Let them in
                  </button>
                </span>
              </div>
            ))
          ) : (
            <p className="m-0 text-sm text-nx-ink-faint">Nobody’s waiting.</p>
          )}
        </Card>
      </div>

      {/* Side by side only with room for the whole Links table beside the card. */}
      <div className="grid flex-1 grid-cols-[minmax(0,1fr)] gap-4 2xl:grid-cols-[minmax(0,1fr)_360px]">
        <Card className="min-w-0 overflow-hidden">
          <div className="px-4 pb-1.5 pt-3.5">
            <CardHead title="Links" note={`${data.waiting} open · ${data.used} used`} />
          </div>
          <TableBox>
            <table className="w-full min-w-[640px] border-collapse">
              <thead>
                <tr>
                  <th scope="col" className={cn(TH, 'pl-4')}>
                    Code
                  </th>
                  <th scope="col" className={TH}>
                    Made by
                  </th>
                  <th scope="col" className={TH}>
                    Made
                  </th>
                  <th scope="col" className={TH}>
                    Expires
                  </th>
                  <th scope="col" className={TH}>
                    State
                  </th>
                  <th scope="col" className={cn(TH, 'pr-4')}>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.links.map((l) => (
                  <tr key={l.id}>
                    <td className={cn(TD, 'pl-4')}>
                      <span
                        className={cn(
                          'font-mono text-base font-extrabold tracking-[0.08em]',
                          l.state !== 'waiting' && 'text-nx-ink-faint',
                        )}
                      >
                        {l.code}
                      </span>
                    </td>
                    <td className={TD}>
                      {l.by ? (
                        <span className="inline-flex items-center gap-2">
                          <Face who={l.by} size={24} />
                          <span>{displayName(l.by)}</span>
                        </span>
                      ) : (
                        <span className="text-nx-ink-faint">Someone who left</span>
                      )}
                    </td>
                    <td className={cn(TD, 'text-nx-ink-soft')} suppressHydrationWarning>
                      {agoShort(l.createdAt)}
                    </td>
                    <td className={cn(TD, 'text-nx-ink-soft')} suppressHydrationWarning>
                      {l.state === 'waiting'
                        ? expiresIn(l.expiresAt)
                        : l.state === 'used'
                          ? l.group
                            ? 'Full'
                            : 'Used'
                          : l.state === 'expired'
                            ? 'Expired'
                            : 'Cancelled'}
                    </td>
                    <td className={TD}>
                      {l.group ? (
                        <Chip tone={l.group.joinedWaiting ? 'accent' : undefined}>
                          {groupState(l.group, l.state)}
                        </Chip>
                      ) : l.state === 'waiting' ? (
                        <Chip>Open</Chip>
                      ) : l.usedBy && l.usedByWaiting ? (
                        <Chip tone="accent">{`${l.usedBy.username} is waiting`}</Chip>
                      ) : l.usedBy ? (
                        <Chip>{`${displayName(l.usedBy)} joined`}</Chip>
                      ) : (
                        <Chip>{l.state === 'expired' ? 'Expired' : 'Cancelled'}</Chip>
                      )}
                    </td>
                    <td className={cn(TD, 'pr-4 text-right')}>
                      {l.state === 'waiting' && (
                        <span className="inline-flex gap-2">
                          <button
                            type="button"
                            className={BTN_SM}
                            disabled={!!busy}
                            title={
                              known[l.id]
                                ? 'Copy the same invitation'
                                : 'Make a fresh link and stop the old one working'
                            }
                            onClick={() => void copyInvite(l.id, !!l.group)}
                          >
                            {known[l.id]
                              ? copied === l.id
                                ? 'Copied'
                                : 'Copy link'
                              : 'Replace link'}
                          </button>
                          <button
                            type="button"
                            className={BTN_SM}
                            disabled={!!busy}
                            onClick={() => void cancel(l.id)}
                          >
                            Cancel
                          </button>
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
                {!data.links.length && (
                  <tr>
                    <td colSpan={6} className={cn(TD, 'pl-4 text-nx-ink-faint')}>
                      No invite links yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </TableBox>
        </Card>
        <Card
          as="section"
          id={SIGN_IN_LINKS_ID}
          labelledBy={`${SIGN_IN_LINKS_ID}-title`}
          className="flex scroll-mt-28 flex-col gap-2.5 px-[18px] py-4"
        >
          <CardHead
            title="Sign-in links"
            note="held for an admin"
            id={`${SIGN_IN_LINKS_ID}-title`}
          />
          <span className="text-[13px] text-nx-ink-faint">
            {data.signIn.delivery === 'admin'
              ? 'This server has no email set up, so sign-in links wait here for you to pass on. Anyone holding one can sign in as that person.'
              : data.signIn.delivery === 'email'
                ? 'Sign-in links go out by email on this server, so none wait here.'
                : 'Sign-in links are printed in the server’s log on this server.'}
          </span>
          {data.signIn.links.map((s) => (
            <div
              key={s.tokenHash}
              className="flex flex-wrap items-center gap-2.5 rounded-[14px] bg-nx-plate p-2.5"
            >
              {s.face ? <Face who={s.face} size={32} /> : <WaitingFace size={32} />}
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="truncate text-sm font-extrabold">
                  {s.intent === 'change'
                    ? `Confirm email for ${s.email}`
                    : `${s.face ? displayName(s.face) : s.email} asked to sign in`}
                </span>
                <span className="text-xs text-nx-ink-faint" suppressHydrationWarning>
                  {`${agoShort(s.createdAt)} · ${lastsFor(s.expiresAt)}`}
                </span>
              </span>
              <button
                type="button"
                className={BTN_SM}
                onClick={() => void copy(s.tokenHash, s.url)}
              >
                {copied === s.tokenHash
                  ? 'Copied'
                  : s.intent === 'change'
                    ? 'Copy confirmation'
                    : 'Copy link'}
              </button>
              {fallback === s.tokenHash && (
                <label className="flex w-full flex-col gap-1 text-xs">
                  <span>Private link. Copy it only to the person above.</span>
                  <input
                    className="w-full rounded-lg bg-nx-bg p-2"
                    readOnly
                    value={s.url}
                    onFocus={(e) => e.target.select()}
                  />
                </label>
              )}
            </div>
          ))}
        </Card>
      </div>
    </>
  )
}
