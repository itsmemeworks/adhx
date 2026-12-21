'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Check, Copy, Link2, MoreHorizontal, Share, X } from 'lucide-react'
import { Gob } from '../Gob'
import { cn } from '@/lib/utils'
import { usableAvatarUrl } from '@/lib/avatar/generated-avatar'
import { FaceInitial } from '../FaceInitial'
import { GobShape } from '../GobShape'
import { useInvites, type PendingInvite } from './InviteCard'
import { WelcomePicker, picksPayload, type ClipPick } from './WelcomePicker'
import { IN_CARD, SECONDARY, SettingsCard } from './parts'
import { agoLabel, expiresLabel } from './when'

/**
 * Settings → Your people: who's waiting to be let in (admins), the members,
 * invite links still waiting to be used, and who can invite (admins).
 */

export type InviteMode = 'admin' | 'approve' | 'anyone'

export interface PersonRow {
  username: string
  name: string | null
  avatarUrl: string | null
  saves: number
  lastSavedAt: string | null
  role: 'owner' | 'admin' | 'member'
  banned: boolean
  isYou: boolean
}

export interface JoinRequestRow {
  id: string
  username: string
  name: string | null
  askedAt: string
  invitedBy: { username: string; name: string | null } | null
  viaGroupLink?: boolean
}

export interface PeopleData {
  members: PersonRow[]
  isAdmin: boolean
  canInvite: boolean
  inviteMode: InviteMode
  requests?: JoinRequestRow[]
}

const MODES: { id: InviteMode; label: string; hint: string }[] = [
  { id: 'admin', label: 'Only me', hint: 'Only you make invite links.' },
  { id: 'approve', label: 'Anyone, I approve', hint: 'You say yes before anyone gets in.' },
  { id: 'anyone', label: 'Anyone', hint: 'Anyone here can bring people in.' },
]

const ROLE_LABEL: Record<PersonRow['role'], string> = {
  owner: 'Owner',
  admin: 'Admin',
  member: 'Member',
}

/** `/api/people`, refreshed on demand. */
export function usePeople() {
  const [data, setData] = useState<PeopleData | null>(null)
  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/people', { cache: 'no-store' })
      if (!res.ok) return
      const next = (await res.json()) as Partial<PeopleData>
      if (Array.isArray(next.members)) setData(next as PeopleData)
    } catch {
      // Keep what's shown.
    }
  }, [])
  useEffect(() => {
    void load()
  }, [load])
  return { data, reload: load }
}

function Face({
  username,
  name = null,
  url,
  size = 34,
  className,
}: {
  username: string
  /** For the initial when there's no photo. */
  name?: string | null
  url: string | null
  size?: number
  /** Rings go on the Gob-shaped frame. */
  className?: string
}) {
  const [broken, setBroken] = useState(false)
  const src = !broken ? usableAvatarUrl(url) : null
  return (
    <GobShape size={size} className={className}>
      {src ? (
        <img
          src={src}
          alt=""
          referrerPolicy="no-referrer"
          onError={() => setBroken(true)}
          className="block h-full w-full object-cover"
        />
      ) : (
        <FaceInitial username={username} name={name} size={size} />
      )}
    </GobShape>
  )
}

const shownName = (p: { name: string | null; username: string }) => p.name?.trim() || p.username

function savesLine(p: PersonRow): string {
  const saves = `${p.saves} ${p.saves === 1 ? 'save' : 'saves'}`
  return p.lastSavedAt ? `${saves} · last saved ${agoLabel(p.lastSavedAt)}` : saves
}

/** "Waiting for you": people a member invited, until an admin says yes. */
export function JoinQueue({
  requests,
  onDecided,
}: {
  requests: JoinRequestRow[]
  onDecided: () => void
}) {
  const [approvals, setApprovals] = useState<Record<string, ClipPick[]>>({})
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function decide(r: JoinRequestRow, decision: 'approve' | 'not_now' | 'decline') {
    if (decision === 'decline' && !window.confirm(`Keep ${shownName(r)} out? They won’t get in.`))
      return
    setBusy(r.id)
    setError(null)
    try {
      const res = await fetch(`/api/people/requests/${encodeURIComponent(r.id)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          decision,
          picks: decision === 'approve' ? picksPayload(approvals[r.id]) : undefined,
        }),
      })
      if (!res.ok && res.status !== 404) throw new Error()
    } catch {
      setError('That didn’t go through. Try again.')
    } finally {
      setBusy(null)
      onDecided()
    }
  }

  if (requests.length === 0) return null
  return (
    <section aria-labelledby="waiting-title" className="flex flex-col gap-2.5">
      <h3
        id="waiting-title"
        className="m-0 flex flex-wrap items-center gap-2 text-[15px] font-extrabold"
      >
        <span>Waiting for you</span>
        <span className="inline-flex h-[22px] min-w-[22px] items-center justify-center rounded-full bg-nx-accent px-[7px] text-xs font-extrabold text-black">
          {requests.length}
        </span>
        <span className="ml-auto text-[13px] font-normal text-nx-ink/55">
          Nobody gets in until you say yes.
        </span>
      </h3>
      <ul className="m-0 grid list-none gap-3 p-0 sm:grid-cols-2">
        {requests.map((r) => (
          <li
            key={r.id}
            className={cn(
              'flex min-w-0 flex-col gap-3 border border-nx-accent/30 bg-nx-accent/[0.06] p-3.5',
              IN_CARD,
            )}
          >
            <div className="flex min-w-0 items-center gap-3">
              <span className="relative shrink-0">
                <Face username={r.username} name={r.name} url={null} size={40} />
                {r.invitedBy && (
                  <span className="absolute -bottom-1 -right-1.5 block">
                    <Face
                      username={r.invitedBy.username}
                      name={r.invitedBy.name}
                      url={null}
                      size={18}
                      className="shadow-[0_0_0_2px_#1f1c16]"
                    />
                  </span>
                )}
              </span>
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="truncate text-[15px] font-extrabold">{shownName(r)}</span>
                <span className="truncate text-[13px] text-nx-ink-soft">
                  {`${r.invitedBy ? `${r.viaGroupLink ? 'joined with the group link from' : 'invited by'} ${shownName(r.invitedBy)} · ` : ''}${agoLabel(r.askedAt)}`}
                </span>
              </span>
            </div>
            <WelcomePicker
              person={r.username}
              value={approvals[r.id]}
              onChange={(picks) => setApprovals((all) => ({ ...all, [r.id]: picks }))}
              disabled={!!busy}
            />
            <div className="flex flex-nowrap items-center gap-2">
              <button
                type="button"
                disabled={busy === r.id}
                onClick={() => void decide(r, 'approve')}
                aria-label={`Let ${shownName(r)} in`}
                className="inline-flex h-11 items-center gap-1.5 rounded-[var(--nx-nest)] bg-nx-accent px-[18px] text-sm font-extrabold text-black disabled:opacity-50"
              >
                <Check aria-hidden className="h-4 w-4" strokeWidth={3} />
                <span>Approve</span>
              </button>
              <button
                type="button"
                disabled={busy === r.id}
                onClick={() => void decide(r, 'not_now')}
                className={SECONDARY}
              >
                Not now
              </button>
              <button
                type="button"
                disabled={busy === r.id}
                onClick={() => void decide(r, 'decline')}
                aria-label={`Decline ${shownName(r)}`}
                title="Decline"
                className="ml-auto flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-nx-ink-faint hover:bg-white/10 hover:text-nx-cream disabled:opacity-50"
              >
                <X aria-hidden className="h-4 w-4" />
              </button>
            </div>
          </li>
        ))}
      </ul>
      {error && (
        <p role="alert" className="m-0 text-[13px] text-nx-danger">
          {error}
        </p>
      )}
    </section>
  )
}

function MemberMenu({ person, onChanged }: { person: PersonRow; onChanged: () => void }) {
  const [open, setOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    window.addEventListener('pointerdown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointerdown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  async function setBanned(banned: boolean) {
    const who = shownName(person)
    if (
      banned &&
      !window.confirm(
        `Ban ${who}? They’re signed out and their saves leave the feed. You can unban.`,
      )
    )
      return
    setOpen(false)
    setError(null)
    const res = await fetch('/api/admin/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: person.username, banned }),
    }).catch(() => null)
    if (!res?.ok) {
      const data = (await res?.json().catch(() => ({}))) as { error?: string } | undefined
      setError(data?.error || 'That didn’t work. Try again.')
    }
    onChanged()
  }

  return (
    <div ref={root} className="relative shrink-0">
      <button
        type="button"
        aria-label={`More for ${shownName(person)}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex h-11 w-11 items-center justify-center rounded-full text-nx-ink-soft hover:bg-white/10"
      >
        <MoreHorizontal aria-hidden className="h-5 w-5" />
      </button>
      {open && (
        <div
          role="menu"
          // Its rows curve at 16 − 6 = 10 px.
          className="absolute right-0 top-12 z-30 flex min-w-[180px] flex-col rounded-2xl bg-nx-plate p-1.5 shadow-xl"
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => void setBanned(!person.banned)}
            className={cn(
              'flex min-h-[44px] items-center rounded-[10px] px-3 text-left text-sm font-bold hover:bg-white/10',
              !person.banned && 'text-nx-danger',
            )}
          >
            {person.banned ? `Unban ${shownName(person)}` : `Ban ${shownName(person)}`}
          </button>
        </div>
      )}
      {error && (
        <p
          role="alert"
          className="absolute right-0 top-12 m-0 w-56 text-right text-xs text-nx-danger"
        >
          {error}
        </p>
      )}
    </div>
  )
}

function InviteRow({
  invite,
  onCopy,
  onRevoke,
}: {
  invite: PendingInvite
  onCopy: (invite: PendingInvite) => Promise<'copied' | 'renewed' | 'cancelled' | 'failed'>
  onRevoke: (invite: PendingInvite) => void
}) {
  const [copied, setCopied] = useState<null | 'copied' | 'renewed'>(null)
  const code = invite.code ?? invite.id.replace(/^inv_/, '').slice(0, 4).toUpperCase()
  const maker = invite.mine ? 'you' : invite.createdByName?.trim() || `@${invite.createdBy}`
  return (
    <li className="flex min-h-[64px] flex-wrap items-center gap-x-3.5 gap-y-2 border-t border-white/[0.08] py-2.5">
      <span
        aria-hidden
        className={cn(
          'flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full',
          invite.mine ? 'bg-nx-accent/15 text-nx-accent' : 'bg-nx-plate text-nx-ink-soft',
        )}
      >
        <Link2 className="h-4 w-4" />
      </span>
      <span className="flex min-w-0 flex-1 basis-[calc(100%-50px)] flex-col gap-1 sm:basis-0">
        <span className="font-mono text-base font-extrabold tracking-[0.08em]">
          <span>{code}</span>
          {invite.nameHint && (
            <span className="ml-2 font-nx-sans text-[13px] font-semibold tracking-normal text-nx-ink/60">
              {`for ${invite.nameHint}`}
            </span>
          )}
        </span>
        <span className="text-[13px] text-nx-ink-faint">
          {copied === 'renewed'
            ? 'New link copied. The old one stops working.'
            : `Made by ${maker} ${agoLabel(invite.createdAt)} · ${expiresLabel(invite.expiresAt)}`}
        </span>
      </span>
      <span className="flex gap-2 pl-12 sm:pl-0">
        <button
          type="button"
          aria-label={`Copy link for invite ${code}`}
          onClick={async () => {
            const result = await onCopy(invite)
            if (result === 'copied' || result === 'renewed') {
              setCopied(result)
              window.setTimeout(() => setCopied(null), 4000)
            }
          }}
          className={SECONDARY}
        >
          {copied ? (
            <Check aria-hidden className="h-4 w-4" />
          ) : (
            <Copy aria-hidden className="h-4 w-4" />
          )}
          <span>{copied ? 'Copied' : 'Copy link'}</span>
        </button>
        <button
          type="button"
          aria-label={`Revoke invite ${code}`}
          onClick={() => onRevoke(invite)}
          className={SECONDARY}
        >
          Revoke
        </button>
      </span>
    </li>
  )
}

export type Invites = ReturnType<typeof useInvites>

export function PeopleCard({
  data,
  reload,
  invites,
}: {
  data: PeopleData | null
  reload: () => void
  /** Shared with the page, which shows a link the moment it's made (`NewInviteCard`). */
  invites?: Invites
}) {
  const own = useInvites(!invites)
  const inv = invites ?? own
  const [modeBusy, setModeBusy] = useState(false)
  const [modeError, setModeError] = useState<string | null>(null)

  if (!data) {
    return <span aria-hidden className="nx-shimmer animate-nx-shimmer block h-72 rounded-[22px]" />
  }

  const members = data.members
  const count = members.filter((m) => !m.banned).length

  async function setMode(mode: InviteMode) {
    if (!data || mode === data.inviteMode) return
    setModeBusy(true)
    setModeError(null)
    try {
      const res = await fetch('/api/people', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ inviteMode: mode }),
      })
      if (!res.ok) throw new Error()
      reload()
    } catch {
      setModeError('Couldn’t change that. Try again.')
    } finally {
      setModeBusy(false)
    }
  }

  const modeHint = MODES.find((m) => m.id === data.inviteMode)?.hint ?? ''
  const showInvites = inv.canInvite || inv.invites.length > 0

  return (
    <SettingsCard id="people" title="Your people" note={`${count} on this server`}>
      {data.isAdmin && (
        <a
          href="/admin/invites"
          className="flex min-h-11 items-center gap-1 rounded-2xl bg-nx-plate px-4 py-3 text-sm font-bold text-nx-accent"
        >
          Invite a group and approve each friend
        </a>
      )}
      {data.isAdmin && data.requests && (
        <JoinQueue
          requests={data.requests}
          onDecided={() => {
            reload()
          }}
        />
      )}

      <section aria-labelledby="members-title" className="flex flex-col">
        <h3 id="members-title" className="m-0 mb-1 text-[15px] font-extrabold">
          Members
        </h3>
        <ul className="m-0 list-none p-0">
          {members.map((p) => (
            <li
              key={p.username}
              className={cn(
                'flex min-h-12 items-center gap-3 border-t border-white/[0.08] py-1',
                p.banned && 'opacity-60',
              )}
            >
              <Face username={p.username} name={p.name} url={p.avatarUrl} />
              <span className="flex min-w-0 flex-1 flex-col gap-px">
                <span className="truncate text-[15px] font-extrabold">
                  <span>{shownName(p)}</span>
                  {p.isYou && <span className="font-normal text-nx-ink/55"> (you)</span>}
                </span>
                <span className="truncate text-[13px] text-nx-ink/55">{savesLine(p)}</span>
              </span>
              <span
                className={cn(
                  'inline-flex h-[26px] shrink-0 items-center rounded-full px-2.5 text-xs font-extrabold',
                  p.banned
                    ? 'bg-nx-danger/15 text-nx-danger'
                    : p.role === 'member'
                      ? 'bg-nx-plate text-nx-ink-soft'
                      : 'bg-nx-accent/15 text-nx-accent',
                )}
              >
                {p.banned ? 'Banned' : ROLE_LABEL[p.role]}
              </span>
              {data.isAdmin && !p.isYou && p.role === 'member' ? (
                <MemberMenu person={p} onChanged={reload} />
              ) : (
                data.isAdmin && <span aria-hidden className="w-11 shrink-0" />
              )}
            </li>
          ))}
        </ul>
      </section>

      {showInvites && (
        <section aria-labelledby="invites-title" className="flex flex-col">
          <h3
            id="invites-title"
            className="m-0 mb-1 flex items-center gap-2 text-[15px] font-extrabold"
          >
            <span>Pending invites</span>
            <span className="inline-flex h-[22px] min-w-[22px] items-center justify-center rounded-full bg-nx-plate px-[7px] text-xs text-nx-ink-soft">
              {inv.invites.length}
            </span>
            {inv.canInvite && (
              <button
                type="button"
                disabled={inv.busy}
                onClick={() => void inv.create('')}
                className="ml-auto min-h-[44px] text-[13px] font-semibold text-nx-accent hover:text-nx-ink"
              >
                {inv.busy ? 'Making…' : 'Make a link'}
              </button>
            )}
          </h3>
          {inv.canInvite && (
            <WelcomePicker value={inv.clips} onChange={inv.setClips} disabled={inv.busy} />
          )}
          {inv.made && !invites && <NewInviteCard inv={inv} />}
          {inv.invites.length === 0 ? (
            <p className="m-0 border-t border-white/[0.08] py-3 text-[13px] text-nx-ink/55">
              No links waiting. Make one and send it to a friend.
            </p>
          ) : (
            <ul className="m-0 list-none p-0">
              {inv.invites.map((invite) => (
                <InviteRow
                  key={invite.id}
                  invite={invite}
                  onCopy={inv.copyLink}
                  onRevoke={(i) => void inv.revoke(i)}
                />
              ))}
            </ul>
          )}
          {inv.error && (
            <p role="alert" className="m-0 text-[13px] text-nx-danger">
              {inv.error}
            </p>
          )}
        </section>
      )}

      {data.isAdmin && (
        <div
          role="group"
          aria-labelledby="who-title"
          className="flex flex-col gap-3 border-t border-white/[0.08] pt-3 lg:flex-row lg:items-center"
        >
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span id="who-title" className="text-[15px] font-extrabold">
              Who can invite
            </span>
            <span className="text-[13px] text-nx-ink/55">{modeHint}</span>
          </span>
          <div className="flex gap-0.5 self-start rounded-full border border-white/[0.08] bg-nx-bg p-1">
            {MODES.map((m) => (
              <button
                key={m.id}
                type="button"
                aria-pressed={data.inviteMode === m.id}
                disabled={modeBusy}
                onClick={() => void setMode(m.id)}
                className={cn(
                  'h-11 whitespace-nowrap rounded-full px-3 text-[13px] sm:px-4 sm:text-sm',
                  data.inviteMode === m.id
                    ? 'bg-nx-accent font-extrabold text-black'
                    : 'font-semibold text-nx-ink-soft hover:text-nx-ink',
                )}
              >
                {m.label}
              </button>
            ))}
          </div>
          {modeError && (
            <p role="alert" className="m-0 text-[13px] text-nx-danger">
              {modeError}
            </p>
          )}
        </div>
      )}
    </SettingsCard>
  )
}

/**
 * A link that was just made: big, yellow-edged, with Copy and Share. It's
 * shown only now (the server keeps a hash), so it stays until Done.
 */
export function NewInviteCard({ inv, className }: { inv: Invites; className?: string }) {
  const made = inv.made
  const [toast, setToast] = useState<string | null>(null)
  const root = useRef<HTMLElement>(null)
  // Made from the people card further down: bring it into view.
  useEffect(() => {
    if (made?.id) root.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' })
  }, [made?.id])
  useEffect(() => {
    if (!toast) return
    const t = window.setTimeout(() => setToast(null), 3200)
    return () => window.clearTimeout(t)
  }, [toast])
  if (!made) return null
  return (
    <section
      ref={root}
      aria-labelledby="new-invite-title"
      className={cn(
        // 28 px corners, a 2 px border and 20 px padding (28 from md): its field and
        // buttons sit at the 8 px floor.
        'relative flex flex-col gap-4 rounded-[28px] border-2 border-nx-accent/70 bg-nx-surface p-5 shadow-[0_0_0_6px_rgba(255,210,63,0.08)] [--nx-nest:8px] md:px-7 md:py-6',
        className,
      )}
    >
      <div className="flex items-start gap-4">
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <h2
            id="new-invite-title"
            className="m-0 font-nx-serif text-[34px] font-normal leading-[0.95] md:text-[44px]"
          >
            {made.nameHint ? `Invite ${made.nameHint}` : 'Invite someone'}
          </h2>
          <p className="m-0 text-[15px] leading-snug text-nx-ink-soft md:text-base">
            One link signs them in and puts ADHX on their phone. Works once, for 7 days.
          </p>
        </div>
        <Gob size={64} className="-m-1 hidden shrink-0 sm:block" />
      </div>
      <div className="flex flex-col gap-2">
        <span className="text-[13px] font-semibold text-nx-ink-soft">New invite link</span>
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
          <span className="flex h-14 min-w-0 flex-1 items-center gap-2.5 rounded-[var(--nx-nest)] border-[1.5px] border-nx-line bg-nx-bg pl-4 pr-2">
            <Link2 aria-hidden className="h-4 w-4 shrink-0 text-nx-ink-faint" />
            <code className="min-w-0 flex-1 select-all truncate rounded-lg bg-nx-accent/10 px-1.5 py-1 font-nx-sans text-[15px] font-bold text-nx-cream">
              {made.url}
            </code>
          </span>
          <span className="flex gap-2">
            <button
              type="button"
              onClick={async () => {
                await inv.copy()
                setToast(
                  made.nameHint
                    ? `Link copied. Send it to ${made.nameHint} however you like.`
                    : 'Link copied. Send it however you like.',
                )
              }}
              className="flex h-14 items-center gap-2 whitespace-nowrap rounded-[var(--nx-nest)] bg-nx-accent px-6 text-base font-extrabold text-black"
            >
              {inv.copied ? (
                <Check aria-hidden className="h-[18px] w-[18px]" strokeWidth={3} />
              ) : (
                <Copy aria-hidden className="h-[18px] w-[18px]" />
              )}
              <span>{inv.copied ? 'Copied' : 'Copy'}</span>
            </button>
            {inv.canShare && (
              <button
                type="button"
                onClick={() => void inv.share()}
                className="flex h-14 items-center gap-2 whitespace-nowrap rounded-[var(--nx-nest)] border-[1.5px] border-nx-cream px-5 text-base font-extrabold text-nx-cream"
              >
                <Share aria-hidden className="h-[18px] w-[18px]" />
                <span>Share…</span>
              </button>
            )}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span className="flex-1 text-[13px] text-nx-ink-faint">
            Anyone with this link can join once. You can revoke it below.
          </span>
          <button
            type="button"
            disabled={inv.busy}
            onClick={() => void inv.create('')}
            className="min-h-11 whitespace-nowrap text-[13px] font-semibold text-nx-accent underline underline-offset-2 hover:text-nx-cream"
          >
            {inv.busy ? 'Making…' : 'Make another link'}
          </button>
          <button
            type="button"
            onClick={inv.dismiss}
            className="min-h-11 whitespace-nowrap text-[13px] font-semibold text-nx-ink-soft hover:text-nx-cream"
          >
            Done
          </button>
        </div>
      </div>
      {toast && (
        <div
          role="status"
          className="fixed bottom-[calc(88px+env(safe-area-inset-bottom))] left-1/2 z-40 flex -translate-x-1/2 items-center gap-3 whitespace-nowrap rounded-full bg-nx-plate py-2.5 pl-2.5 pr-5 text-[15px] font-semibold text-nx-cream shadow-nx-toast md:bottom-8"
        >
          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-nx-accent text-black">
            <Check aria-hidden className="h-4 w-4" strokeWidth={3} />
          </span>
          <span>{toast}</span>
        </div>
      )}
    </section>
  )
}
