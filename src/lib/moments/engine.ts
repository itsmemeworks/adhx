import { EventEmitter } from 'events'
import { randomBytes } from 'crypto'
import { sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { postKeyBatches, postKeyWhere } from '@/lib/db/post-keys'
import type { FeedItemResponse as FeedItem } from '@/lib/feed/build-item'
import { captureException } from '@/lib/sentry'
import { keysToHits } from '@/lib/channels/channels'
import { loadSearchItems } from '@/lib/semantic/items'
import { publishable } from '@/lib/semantic/search'
import { visibleSave } from '@/lib/people/savers'
import type { Saver } from '@/lib/people/types'
import type { ReactionEmoji } from './reactions'
import { INDEX_DIMS, nearestPosts, postVector, refreshIndex } from '@/lib/semantic/vector-index'
import { seedFrom } from '@/lib/channels/cluster'
import {
  ENOUGH_MOMENTS,
  FORMING_TTL_MS,
  IDLE_MS,
  MAX_FORMING,
  MAX_MOMENTS,
  MAX_MOMENT_DETAIL,
  MAX_POSTS,
  PENDING_MS,
  RECOMPUTE_MS,
  STREAM_LENGTH,
  TICK_MS,
  WINDOWS,
  minSavers,
} from './config'
import {
  addToForming,
  bestMoment,
  centreOf,
  findGroups,
  formingProgress,
  isRising,
  joinMoment,
  matchPrevious,
  minuteBars,
  normalize,
  peopleIn,
  pickHue,
  rank,
  reconcileForming,
  slugFor,
  type Forming,
  type Moment,
  type RecentPost,
} from './group'
import { nameMoment } from './naming'
import { carryFormingSubscriptions, dropFormingSubscriptions, fireFormingAlerts } from './alerts'
import { namedWatchAdjustment } from './presence'
import { logMomentFormed } from '@/lib/admin/counts'

/**
 * "Right now": what people are saving, grouped by meaning, live.
 *
 * Runs in the web process next to the in-memory vector index, only while
 * someone is listening. Every few minutes it regroups recent saves from
 * scratch (`findGroups`); every few seconds it picks up new saves, sorts each
 * into a moment or a forming group, and tells listeners (`subscribe`).
 *
 * Anonymous by construction: savers are only counted (their ids never leave
 * this module), posts are anonymised copies, and only posts allowed in
 * Everyone search (no banned savers, not moderated, not deleted) appear.
 * Names are added per request, for signed-in members only, by `people.ts`
 * (from the post keys, `momentPostKeys`) — never here, so nothing the engine
 * shares (snapshots, events) can name anyone.
 */

// ——— Views sent to browsers ———

export interface MomentView {
  slug: string
  title: string
  hue: string
  people: number
  posts: number
  lastAt: string
  rising: boolean
  watching: number
  /** Newest few posts (up to 8), for the card mosaic. */
  covers: FeedItem[]
  /**
   * Members only (`people.ts`, never the engine): up to 5 people saving these,
   * newest first; `people` is the full count.
   */
  savers?: Saver[]
  /** Members only: members tuned in now, without the viewer. */
  watchers?: Saver[]
  /**
   * Members only (`people.ts`): visible saves into it in the last
   * `windowMinutes` ("LIVE · 3 saves in 10 min").
   */
  recentSaves?: number
  /** Members only: 5, 10, 15, 30 or 60, the span `recentSaves` covers. */
  windowMinutes?: number
}

export interface FormingView {
  id: string
  title: string
  hue: string
  have: number
  need: number
  unit: 'people' | 'saves'
  covers: FeedItem[]
  /**
   * Members only (`people.ts`, never the engine): up to 4 people saving these,
   * newest first, from visible saves only.
   */
  people?: { username: string; name: string | null; avatarUrl: string | null }[]
  /** Members only: whether the viewer asked to be told when it goes live. */
  alert?: boolean
}

export interface StreamItem {
  id: string
  key: string
  at: string
  post: FeedItem
  to:
    | { kind: 'moment'; slug: string; title: string; hue: string }
    | { kind: 'forming'; id: string; title: string; hue: string }
    | null
}

export interface MomentsSnapshot {
  label: string
  hours: number
  moments: MomentView[]
  forming: FormingView[]
  stream: StreamItem[]
  stats: { today: number; lastHour: number }
}

export interface MomentDetail {
  moment: MomentView
  /** `savers`: members only (`people.ts`), newest first. */
  items: { post: FeedItem; savedAt: string; people: number; savers?: Saver[] }[]
  bars: number[]
  /** Members only: members tuned in now, without the viewer. */
  watchers?: Saver[]
}

/**
 * Who reacted, how, and to which post: exactly one of `emoji` (from
 * `REACTION_EMOJI`) or `text` (cleaned, ≤40 characters; show it as text,
 * never HTML). Members only, never stored.
 */
export interface ReactionEvent {
  type: 'reaction'
  slug: string
  id: string
  at: string
  saver: Saver
  emoji?: ReactionEmoji
  text?: string
  post: { platform: string; id: string }
}

export type MomentEvent =
  | { type: 'snapshot'; snapshot: MomentsSnapshot }
  | {
      type: 'save'
      item: StreamItem
      moment?: MomentView
      forming?: FormingView
      /** Members only: who just saved it. */
      saver?: Saver
    }
  | { type: 'formed'; moment: MomentView; formingId: string }
  | { type: 'stats'; stats: { today: number; lastHour: number } }
  | {
      type: 'watching'
      slug: string
      watching: number
      /** Members only: members tuned in now, without the receiver. */
      watchers?: Saver[]
    }
  | ReactionEvent

// ——— State ———

type Pending = { key: string; saver: string; at: number; seen: number }

type State = {
  moments: Moment[]
  forming: Forming[]
  stream: Omit<StreamItem, 'post'>[]
  label: string
  hours: number
  mean: Float32Array | null
  lastRecompute: number
  recomputing: Promise<void> | null
  watermark: string
  seenAtWatermark: Set<string>
  pending: Map<string, Pending>
  watching: Map<string, number>
  listeners: number
  lastListenerAt: number
  timer: ReturnType<typeof setInterval> | null
  /** Which copy of this module started `timer` (dev reloads load a new copy). */
  timerOwner: symbol | null
  ticking: boolean
  posts: Map<string, { post: FeedItem; version: string | undefined }>
  changedMedia: Set<string>
  stats: { today: number; lastHour: number }
  bus: EventEmitter
  nextId: number
  /**
   * Part of every forming id, new each time the process starts, so a bell
   * stored for an old group never lands on a new group that reused its number.
   */
  boot: string
}

const g = globalThis as unknown as { __adhxMoments?: State }

function fresh(): State {
  const bus = new EventEmitter()
  bus.setMaxListeners(0)
  return {
    moments: [],
    forming: [],
    stream: [],
    label: WINDOWS[0].label,
    hours: WINDOWS[0].hours,
    mean: null,
    lastRecompute: 0,
    recomputing: null,
    watermark: '',
    seenAtWatermark: new Set(),
    pending: new Map(),
    watching: new Map(),
    listeners: 0,
    lastListenerAt: 0,
    timer: null,
    timerOwner: null,
    ticking: false,
    posts: new Map(),
    changedMedia: new Set(),
    stats: { today: 0, lastHour: 0 },
    bus,
    nextId: 1,
    boot: randomBytes(3).toString('hex'),
  }
}

function state(): State {
  g.__adhxMoments ??= fresh()
  return g.__adhxMoments
}

/** Test-only. */
export function __resetMoments(): void {
  const s = g.__adhxMoments
  if (s?.timer) clearInterval(s.timer)
  g.__adhxMoments = undefined
}

// ——— Reading saves ———

// Only visible saves count (`visibleSave`): not private, not banned, and not a
// quoted post — that's stored as its own row (`source = 'quoted'`) when the
// post quoting it is saved; nobody chose to save it.
type SaveRow = { user_id: string; platform: string; id: string; processed_at: string }

function recentSaves(sinceIso: string, limit: number): SaveRow[] {
  return db.all<SaveRow>(sql`
    SELECT b.user_id, b.platform, b.id, b.processed_at
    FROM bookmarks b
    WHERE ${visibleSave('b')} AND b.processed_at >= ${sinceIso}
    ORDER BY b.processed_at DESC, b.rowid DESC
    LIMIT ${limit}
  `)
}

function newSaves(afterIso: string): SaveRow[] {
  return db.all<SaveRow>(sql`
    SELECT b.user_id, b.platform, b.id, b.processed_at
    FROM bookmarks b
    WHERE ${visibleSave('b')} AND b.processed_at >= ${afterIso}
    ORDER BY b.processed_at ASC, b.rowid ASC
    LIMIT 400
  `)
}

function readStats(now: number): { today: number; lastHour: number } {
  const day = new Date(now)
  day.setUTCHours(0, 0, 0, 0)
  const hour = new Date(now - 3_600_000).toISOString()
  const dayIso = day.toISOString()
  const since = dayIso < hour ? dayIso : hour
  const [row] = db.all<{ today: number | null; hour: number | null }>(sql`
    SELECT
      SUM(CASE WHEN processed_at >= ${dayIso} THEN 1 ELSE 0 END) AS today,
      SUM(CASE WHEN processed_at >= ${hour} THEN 1 ELSE 0 END) AS hour
    FROM bookmarks b WHERE b.processed_at >= ${since} AND ${visibleSave('b')}
  `)
  return { today: row?.today ?? 0, lastHour: row?.hour ?? 0 }
}

function postTexts(keys: string[]): string[] {
  const refs = postKeyBatches(keys.slice(0, 12))[0]
  if (!refs) return []
  const rows = db.all<{ text: string }>(sql`
    SELECT b.text FROM bookmarks b WHERE ${visibleSave('b')}
      AND ${postKeyWhere(sql`b.platform`, sql`b.id`, refs)} GROUP BY b.platform, b.id
  `)
  return rows.map((r) => r.text ?? '')
}

/**
 * A download or conversion can finish in another process without changing the
 * save time or post key. Compare only the requested slots, in indexed batches.
 * A text card has no rows until its first file lands.
 */
function mediaVersions(keys: string[]): Map<string, string> {
  const versions = new Map<string, string>()
  for (const part of postKeyBatches(keys)) {
    const rows = db.all<{ platform: string; post_id: string; version: string }>(sql`
      SELECT platform, post_id,
        json_group_array(json_array(slot, width, height, duration_ms, created_at) ORDER BY slot) AS version
      FROM kept_files
      WHERE ${postKeyWhere(sql`platform`, sql`post_id`, part)} AND slot != 'poster'
      GROUP BY platform, post_id
    `)
    for (const row of rows) versions.set(`${row.platform}:${row.post_id}`, row.version)
  }
  return versions
}

/** Invalidate on read too. A reader can beat the next engine tick, so keep
 * its notification pending until the other viewers have been told. */
function checkMedia(keys: string[]): Map<string, string> {
  const s = state()
  const versions = mediaVersions(keys)
  for (const key of keys) {
    const cached = s.posts.get(key)
    if (cached && cached.version !== versions.get(key)) {
      s.posts.delete(key)
      if (s.listeners) s.changedMedia.add(key)
    }
  }
  return versions
}

/** One check for all connected viewers, on the existing engine clock. The
 * events carry no keys and never masquerade as saves, reactions or arrivals. */
function notifyMediaChanges(s: State): void {
  if (!s.listeners) {
    s.changedMedia.clear()
    return
  }
  const overview = overviewKeys(s.stream, s.moments, visibleForming(s))
  const rooms = s.moments.filter((m) => s.watching.has(m.slug))
  const keys = [...overview, ...rooms.flatMap((m) => newestKeys(m.members, MAX_MOMENT_DETAIL))]
  checkMedia(keys.filter((key) => s.posts.has(key)))
  if (!s.changedMedia.size) return
  const changed = stillVisible([...s.changedMedia])
  s.changedMedia.clear()
  if (overview.some((key) => changed.has(key))) s.bus.emit('refresh')
  for (const m of rooms) {
    if ([...changed].some((key) => m.members.has(key))) s.bus.emit(`refresh:${m.slug}`)
  }
}

/** Anonymised copies of these posts (cached), gone ones left out. */
async function loadPosts(keys: string[]): Promise<Map<string, FeedItem>> {
  const s = state()
  const versions = checkMedia(keys)
  const missing = [...new Set(keys)].filter((k) => !s.posts.has(k))
  if (missing.length) {
    const items = await loadSearchItems(keysToHits(missing), '')
    for (const { post } of items) {
      const key = `${post.platform ?? 'twitter'}:${post.id}`
      s.posts.set(key, { post, version: versions.get(key) })
    }
    if (s.posts.size > 4000) {
      const drop = [...s.posts.keys()].slice(0, s.posts.size - 3000)
      for (const k of drop) s.posts.delete(k)
    }
  }
  const out = new Map<string, FeedItem>()
  for (const k of keys) {
    const p = s.posts.get(k)?.post
    if (p) out.set(k, p)
  }
  return out
}

// ——— Vectors ———

function centred(raw: Float32Array, mean: Float32Array | null): Float32Array {
  const v = new Float32Array(INDEX_DIMS)
  for (let i = 0; i < INDEX_DIMS; i++) v[i] = raw[i] - (mean?.[i] ?? 0)
  return normalize(v)
}

// ——— Views ———

/**
 * Which of these posts still have a visible save. Between regroups a save can
 * go "Just for me" or its saver be banned; what's shown is checked again on
 * every read, so such a post drops out at once (counts catch up at the next
 * regroup).
 */
function stillVisible(keys: string[]): Set<string> {
  const out = new Set<string>()
  for (const part of postKeyBatches(keys)) {
    const rows = db.all<{ platform: string; id: string }>(sql`
      SELECT DISTINCT b.platform, b.id FROM bookmarks b
      WHERE ${visibleSave('b')} AND ${postKeyWhere(sql`b.platform`, sql`b.id`, part)}
    `)
    for (const r of rows) out.add(`${r.platform}:${r.id}`)
  }
  return out
}

function visibleOnly(keys: string[]): string[] {
  const shown = stillVisible(keys)
  return keys.filter((k) => shown.has(k))
}

function newestKeys(members: Map<string, { lastAt: number }>, n: number): string[] {
  return [...members.entries()]
    .sort((a, b) => b[1].lastAt - a[1].lastAt)
    .slice(0, n)
    .map(([k]) => k)
}

/** Reuse the response's one batch of visible posts, in each card's own order. */
async function coversFor(keys: string[], posts?: Map<string, FeedItem>): Promise<FeedItem[]> {
  const visible = posts ?? (await loadPosts(visibleOnly(keys)))
  return keys.flatMap((key) => visible.get(key) ?? [])
}

async function momentView(
  m: Moment,
  now = Date.now(),
  posts?: Map<string, FeedItem>,
): Promise<MomentView> {
  const covers = await coversFor(newestKeys(m.members, 8), posts)
  let last = 0
  for (const member of m.members.values()) last = Math.max(last, member.lastAt)
  return {
    slug: m.slug,
    title: m.title,
    hue: m.hue,
    people: peopleIn(m.members),
    posts: m.members.size,
    lastAt: new Date(last || now).toISOString(),
    rising: isRising(m.recent, now),
    watching: watchingCount(m.slug),
    covers,
  }
}

async function formingView(f: Forming, posts?: Map<string, FeedItem>): Promise<FormingView> {
  const progress = formingProgress(f, minSavers())
  const covers = await coversFor(newestKeys(f.members, 6), posts)
  return {
    id: f.id,
    title: f.title ?? 'Something new',
    hue: f.hue,
    have: progress.have,
    need: progress.need,
    unit: progress.unit,
    covers: covers.slice(0, 3),
  }
}

function visibleForming(s: State): Forming[] {
  return [...s.forming]
    .filter((f) => f.members.size >= 2)
    .sort((a, b) => peopleIn(b.members) - peopleIn(a.members) || b.lastAt - a.lastAt)
    .slice(0, MAX_FORMING)
}

function overviewKeys(strip: State['stream'], moments: Moment[], forming: Forming[]): string[] {
  return [
    ...strip.map((item) => item.key),
    ...moments.flatMap((m) => newestKeys(m.members, 8)),
    ...forming.flatMap((f) => newestKeys(f.members, 6)),
  ]
}

async function snapshot(): Promise<MomentsSnapshot> {
  const s = state()
  const now = Date.now()
  const strip = s.stream
  const forming = visibleForming(s)
  const moments = s.moments
  const shown = await loadPosts(visibleOnly(overviewKeys(strip, moments, forming)))
  return {
    label: s.label,
    hours: s.hours,
    moments: await Promise.all(moments.map((m) => momentView(m, now, shown))),
    forming: await Promise.all(forming.map((f) => formingView(f, shown))),
    stream: strip.flatMap((item) => {
      const post = shown.get(item.key)
      return post ? [{ ...item, post }] : []
    }),
    stats: s.stats,
  }
}

// ——— "Tell me when it's live" ———

function formingKeys(list: Forming[]): { id: string; keys: string[] }[] {
  return list.map((f) => ({ id: f.id, keys: [...f.members.keys()] }))
}

/**
 * After forming groups changed (merged, regrouped, promoted, expired): move
 * bells on a vanished group to the group that holds most of its posts, alert
 * its subscribers when it went live, and drop the rest silently.
 */
function settleSubscriptions(before: { id: string; keys: string[] }[]): void {
  const s = state()
  const { carry, formed, dropped } = reconcileForming(
    before,
    formingKeys(s.forming),
    s.moments.map((m) => ({ slug: m.slug, title: m.title, keys: [...m.members.keys()] })),
  )
  carryFormingSubscriptions(carry)
  for (const f of formed) fireFormingAlerts(f.from, { slug: f.slug, title: f.title })
  dropFormingSubscriptions(dropped)
}

function emit(event: MomentEvent): void {
  state().bus.emit('event', event)
}

function hueInUse(s: State): Set<string> {
  return new Set([...s.moments.map((m) => m.hue), ...s.forming.map((f) => f.hue)])
}

// ——— Regrouping ———

async function recompute(): Promise<void> {
  const s = state()
  const now = Date.now()
  await refreshIndex(true)
  const min = minSavers()

  type Candidate = {
    posts: RecentPost[]
    raws: Map<string, Float32Array>
    hours: number
    label: string
    mean: Float32Array
    drafts: ReturnType<typeof findGroups>
    newest: { key: string; at: number }[]
  }
  let chosen: Candidate | null = null
  for (const w of WINDOWS) {
    const rows = recentSaves(new Date(now - w.hours * 3_600_000).toISOString(), MAX_POSTS * 3)
    const byKey = new Map<string, { savers: Set<string>; lastAt: number }>()
    for (const r of rows) {
      const key = `${r.platform}:${r.id}`
      const at = Date.parse(r.processed_at) || now
      const e = byKey.get(key) ?? { savers: new Set<string>(), lastAt: 0 }
      e.savers.add(r.user_id)
      e.lastAt = Math.max(e.lastAt, at)
      byKey.set(key, e)
      if (byKey.size >= MAX_POSTS) break
    }
    const allowed = byKey.size ? await publishable([...byKey.keys()]) : new Set<string>()
    const raws = new Map<string, Float32Array>()
    for (const key of byKey.keys()) {
      if (!allowed.has(key)) continue
      const v = postVector(key)
      if (v) raws.set(key, v)
    }
    if (raws.size === 0) continue
    // The mean of unit vectors, not re-normalised, is what's subtracted.
    const meanRaw = new Float32Array(INDEX_DIMS)
    for (const v of raws.values())
      for (let i = 0; i < INDEX_DIMS; i++) meanRaw[i] += v[i] / raws.size
    const posts: RecentPost[] = [...raws.entries()].map(([key, raw]) => ({
      key,
      vector: centred(raw, meanRaw),
      savers: byKey.get(key)!.savers,
      lastAt: byKey.get(key)!.lastAt,
    }))
    const found = findGroups(posts, { minSavers: min, seed: seedFrom(`moments:${w.hours}`), now })
    // Widen only when a wider window actually finds more (and say which window it is).
    if (!chosen || found.length > chosen.drafts.length) {
      chosen = {
        posts,
        raws,
        hours: w.hours,
        label: w.label,
        mean: meanRaw,
        drafts: found,
        newest: [...raws.keys()]
          .map((key) => ({ key, at: byKey.get(key)!.lastAt }))
          .sort((a, b) => b.at - a.at)
          .slice(0, STREAM_LENGTH),
      }
    }
    if (chosen.drafts.length >= ENOUGH_MOMENTS) break
  }
  const drafts = chosen?.drafts ?? []
  if (chosen) s.mean = chosen.mean

  const previous = s.moments
  const matches = matchPrevious(drafts, previous)
  const raws = drafts.map((d) =>
    centreOf([...d.members.keys()].map((k) => chosen!.raws.get(k)!).filter(Boolean)),
  )
  // New groups are named at the same time (one Jev round trip, not one each),
  // each avoiding the names kept from before; clashes between them are
  // settled in order below without asking Jev again.
  const kept = new Set(matches.flatMap((m) => (m?.title ? [m.title] : [])))
  const proposed = await Promise.all(
    drafts.map((d, i) =>
      matches[i]?.title ? null : nameMoment(raws[i], postTexts(newestKeys(d.members, 12)), kept),
    ),
  )
  const taken = new Set<string>()
  const moments: Moment[] = []
  for (let i = 0; i < drafts.length; i++) {
    const d = drafts[i]
    const prev = matches[i]
    const raw = raws[i]
    let title = prev?.title ?? proposed[i] ?? undefined
    if (!title || taken.has(title)) {
      title = await nameMoment(
        raw,
        postTexts(newestKeys(d.members, 12)),
        taken,
        {},
        {
          useJev: false,
        },
      )
    }
    taken.add(title)
    const hue = prev?.hue ?? pickHue(seedFrom(title), new Set(moments.map((m) => m.hue)))
    const recent: number[] = prev?.recent.slice() ?? []
    if (!prev) {
      for (const m of d.members.values()) if (now - m.lastAt < 2 * 3_600_000) recent.push(m.lastAt)
      recent.sort((a, b) => a - b)
    }
    const slug = prev?.slug ?? slugFor(title, d.centroid)
    if (!prev) logMomentFormed(slug, title, now)
    moments.push({
      slug,
      title,
      hue,
      centroid: d.centroid,
      raw,
      members: d.members,
      recent,
      createdAt: prev?.createdAt ?? now,
    })
  }
  s.moments = moments
  s.hours = chosen?.hours ?? WINDOWS[0].hours
  s.label = chosen?.label ?? WINDOWS[0].label
  // Forming groups whose posts are now in a moment are done; stale ones expire.
  const inMoments = new Set(moments.flatMap((m) => [...m.members.keys()]))
  const formingBefore = formingKeys(s.forming)
  s.forming = s.forming.filter(
    (f) => now - f.lastAt < FORMING_TTL_MS && ![...f.members.keys()].some((k) => inMoments.has(k)),
  )
  // Groups a regroup made into moments go live; expired ones dissolve.
  settleSubscriptions(formingBefore)
  s.lastRecompute = now
  s.stats = readStats(now)
  if (!s.watermark) {
    // First look: only saves from now on are "new". The strip starts with the
    // latest saves (no events for them).
    const [latest] = db.all<{ at: string | null }>(sql`
      SELECT MAX(processed_at) AS at FROM bookmarks WHERE COALESCE(source, '') != 'quoted'
    `)
    s.watermark = latest?.at ?? new Date(now).toISOString()
    s.seenAtWatermark = new Set(
      newSaves(s.watermark).map((r) => `${r.user_id}|${r.platform}:${r.id}|${r.processed_at}`),
    )
    if (chosen && s.stream.length === 0) {
      // One card per post: several people saving it is still one post.
      const seen = new Set<string>()
      s.stream = chosen.newest
        .filter((n) => !seen.has(n.key) && !!seen.add(n.key))
        .map((n) => {
          const m = moments.find((x) => x.members.has(n.key))
          return {
            id: `${n.key}@${n.at}`,
            key: n.key,
            at: new Date(n.at).toISOString(),
            to: m ? { kind: 'moment' as const, slug: m.slug, title: m.title, hue: m.hue } : null,
          }
        })
    }
  }
  emit({ type: 'snapshot', snapshot: await snapshot() })
}

function ensureRecomputed(force = false): Promise<void> {
  const s = state()
  if (s.recomputing) return s.recomputing
  if (!force && s.lastRecompute && Date.now() - s.lastRecompute < RECOMPUTE_MS)
    return Promise.resolve()
  s.recomputing = recompute()
    .catch((error) => captureException(error, { endpoint: 'moments.recompute' }))
    .finally(() => {
      state().recomputing = null
    })
  return s.recomputing
}

// ——— New saves ———

async function promote(f: Forming): Promise<Moment> {
  const s = state()
  const keys = [...f.members.keys()]
  const taken = new Set(s.moments.map((m) => m.title))
  const title = await nameMoment(f.raw, postTexts(keys), taken)
  const now = Date.now()
  const moment: Moment = {
    slug: slugFor(title, f.centroid),
    title,
    hue: f.hue,
    centroid: f.centroid,
    raw: f.raw,
    members: f.members,
    recent: [...f.members.values()].map((m) => m.lastAt).sort((a, b) => a - b),
    createdAt: now,
  }
  s.moments.push(moment)
  logMomentFormed(moment.slug, moment.title, now)
  s.moments.sort((a, b) => rank(b.members, now) - rank(a.members, now))
  if (s.moments.length > MAX_MOMENTS + 3) s.moments.length = MAX_MOMENTS + 3
  s.forming = s.forming.filter((x) => x !== f)
  return moment
}

/** Pick up saves made since the last look and sort each into a moment. */
async function processNewSaves(): Promise<void> {
  const s = state()
  const now = Date.now()
  if (!s.watermark) await ensureRecomputed(true)
  const rows = newSaves(s.watermark)
  for (const r of rows) {
    const id = `${r.user_id}|${r.platform}:${r.id}|${r.processed_at}`
    if (r.processed_at === s.watermark && s.seenAtWatermark.has(id)) continue
    if (r.processed_at > s.watermark) {
      s.watermark = r.processed_at
      s.seenAtWatermark = new Set()
    }
    s.seenAtWatermark.add(id)
    const key = `${r.platform}:${r.id}`
    s.pending.set(`${r.user_id}|${key}`, {
      key,
      saver: r.user_id,
      at: Date.parse(r.processed_at) || now,
      seen: now,
    })
  }
  if (s.pending.size === 0) return

  // This runs every few seconds at most, so read new vectors every time.
  await refreshIndex(true)
  const ready: Pending[] = []
  for (const [id, p] of s.pending) {
    if (postVector(p.key)) {
      ready.push(p)
      s.pending.delete(id)
    } else if (now - p.seen > PENDING_MS) {
      s.pending.delete(id)
    }
  }
  if (ready.length === 0) return
  const allowed = await publishable([...new Set(ready.map((p) => p.key))])
  const shown = ready.filter((p) => allowed.has(p.key))
  const posts = await loadPosts(shown.map((p) => p.key))
  const min = minSavers()

  let streamed = 0
  const formingBefore = formingKeys(s.forming)
  for (const p of shown) {
    const post = posts.get(p.key)
    if (!post) continue
    const raw = postVector(p.key)!
    const v = centred(raw, s.mean)
    let to: StreamItem['to'] = null
    let momentChanged: Moment | null = null
    let formingChanged: Forming | null = null
    let formed: { moment: Moment; formingId: string } | null = null

    const best = bestMoment(v, s.moments)
    if (best) {
      joinMoment(best.moment, p.key, p.saver, p.at)
      momentChanged = best.moment
      to = {
        kind: 'moment',
        slug: best.moment.slug,
        title: best.moment.title,
        hue: best.moment.hue,
      }
    } else {
      const f = addToForming(
        s.forming,
        p.key,
        v,
        p.saver,
        p.at,
        () => `f${s.boot}-${s.nextId++}`,
        pickHue(s.nextId * 7, hueInUse(s)),
        raw,
      )
      if (!f.title || f.members.size % 2 === 0) {
        f.title = await nameMoment(
          f.raw,
          postTexts([...f.members.keys()]),
          new Set(),
          {},
          { useJev: false },
        )
      }
      if (formingProgress(f, min).ready) {
        const moment = await promote(f)
        formed = { moment, formingId: f.id }
        to = { kind: 'moment', slug: moment.slug, title: moment.title, hue: moment.hue }
      } else {
        formingChanged = f
        to = { kind: 'forming', id: f.id, title: f.title ?? 'Something new', hue: f.hue }
      }
      // Keep the forming list bounded: oldest, smallest go first.
      if (s.forming.length > 40) {
        s.forming.sort((a, b) => b.lastAt - a.lastAt)
        s.forming.length = 40
      }
    }

    const item: StreamItem = {
      id: `${p.key}@${p.at}`,
      key: p.key,
      at: new Date(p.at).toISOString(),
      post,
      to,
    }
    if (formed) {
      emit({ type: 'formed', moment: await momentView(formed.moment), formingId: formed.formingId })
    }
    // A big import shouldn't flood the strip: a few per look, the rest still count.
    if (streamed < 6) {
      streamed++
      // A post saved again moves to the front instead of showing twice.
      s.stream = [
        { id: item.id, key: item.key, at: item.at, to },
        ...s.stream.filter((x) => x.key !== item.key),
      ].slice(0, STREAM_LENGTH)
      emit({
        type: 'save',
        item,
        moment: momentChanged ? await momentView(momentChanged) : undefined,
        forming:
          formingChanged && formingChanged.members.size >= 2
            ? await formingView(formingChanged)
            : undefined,
      })
    } else if (momentChanged) {
      emit({ type: 'snapshot', snapshot: await snapshot() })
    }
  }
  settleSubscriptions(formingBefore)
  const stats = readStats(now)
  if (stats.today !== s.stats.today || stats.lastHour !== s.stats.lastHour) {
    s.stats = stats
    emit({ type: 'stats', stats })
  }
}

async function tick(): Promise<void> {
  const s = state()
  if (s.ticking) return
  s.ticking = true
  try {
    if (s.listeners === 0 && Date.now() - s.lastListenerAt > IDLE_MS) {
      if (s.timer) clearInterval(s.timer)
      s.timer = null
      return
    }
    await ensureRecomputed()
    await processNewSaves()
    notifyMediaChanges(s)
  } catch (error) {
    captureException(error, { endpoint: 'moments.tick' })
  } finally {
    s.ticking = false
  }
}

const MODULE = Symbol('moments-engine')

function ensureRunning(): void {
  const s = state()
  s.lastListenerAt = Date.now()
  if (process.env['NODE_ENV'] === 'test') return
  // State lives on globalThis, so after a dev reload the old timer would keep
  // running the old code; replace it with this copy's.
  if (s.timer && s.timerOwner !== MODULE) {
    clearInterval(s.timer)
    s.timer = null
  }
  if (!s.timer) {
    s.timer = setInterval(() => void tick(), TICK_MS)
    s.timer.unref?.()
    s.timerOwner = MODULE
  }
}

/**
 * Wait for moments only when there are none yet. Once a regroup has run, a
 * due one happens behind the answer (its result reaches open pages as a
 * `snapshot` event), so nobody waits for naming or for the model.
 */
function computed(): Promise<void> {
  const s = state()
  if (!s.lastRecompute) return ensureRecomputed()
  void ensureRecomputed()
  return Promise.resolve()
}

/** A moment by slug, waiting for a due regroup only when it isn't there yet. */
async function findMoment(slug: string): Promise<Moment | undefined> {
  await computed()
  const found = state().moments.find((x) => x.slug === slug)
  if (found) return found
  const s = state()
  if (!s.recomputing && Date.now() - s.lastRecompute < RECOMPUTE_MS) return undefined
  await ensureRecomputed()
  return state().moments.find((x) => x.slug === slug)
}

/**
 * Compute moments once at server start (no timer, nobody counted as
 * listening), so the first visit doesn't wait for the topic names to be
 * understood and the first regroup. Never throws.
 */
export function warmMoments(): void {
  if (process.env['NODE_ENV'] === 'test') return
  void ensureRecomputed()
}

// ——— Public API ———

/** Everything "Right now" shows, computing it first if needed. */
export async function getMomentsSnapshot(): Promise<MomentsSnapshot> {
  ensureRunning()
  await computed()
  return snapshot()
}

/** One moment's posts, newest first, with per-minute save counts. */
export async function getMomentDetail(slug: string, limit = 60): Promise<MomentDetail | null> {
  ensureRunning()
  const m = await findMoment(slug)
  if (!m) return null
  const keys = newestKeys(m.members, Math.max(8, limit))
  const posts = await loadPosts(visibleOnly(keys))
  return {
    moment: await momentView(m, Date.now(), posts),
    items: keys
      .slice(0, limit)
      .filter((k) => posts.has(k))
      .map((k) => ({
        post: posts.get(k)!,
        savedAt: new Date(m.members.get(k)!.lastAt).toISOString(),
        people: m.members.get(k)!.savers.size,
      })),
    bars: minuteBars(m.recent, Date.now()),
  }
}

/** Validate older cached references without hydrating their words or media. */
export function visibleMomentKeys(slug: string, knownKeys: string[]): string[] {
  const moment = state().moments.find((m) => m.slug === slug)
  return moment ? visibleOnly(knownKeys.filter((key) => moment.members.has(key))) : []
}

/**
 * A moment's post keys, newest first, and the start of its window (ISO), so
 * `people.ts` can name savers for members. Post keys only: saver ids never
 * leave the engine. Null when there is no such moment (nothing is computed).
 */
export function momentPostKeys(slug: string, limit = 60): { keys: string[]; since: string } | null {
  const s = state()
  const m = s.moments.find((x) => x.slug === slug)
  if (!m) return null
  return {
    keys: newestKeys(m.members, limit),
    since: new Date(Date.now() - s.hours * 3_600_000).toISOString(),
  }
}

/**
 * A forming group's post keys and when its first save landed (ISO), so
 * `people.ts` can show members who's saving them now (older saves of the
 * same posts aren't part of it). Post keys only; null when there's no such
 * group.
 */
export function formingPostKeys(id: string): { keys: string[]; since: string } | null {
  const f = state().forming.find((x) => x.id === id)
  if (!f) return null
  return {
    keys: newestKeys(f.members, 60),
    // A second's slack: save times are stored to the millisecond, parsed the same way.
    since: new Date(f.firstAt - 1_000).toISOString(),
  }
}

/** Whether a forming group still exists (computing first if needed). */
export async function hasForming(id: string): Promise<boolean> {
  ensureRunning()
  await computed()
  return state().forming.some((x) => x.id === id)
}

/** Whether a moment is live now (computing first if needed). */
export async function hasMoment(slug: string): Promise<boolean> {
  ensureRunning()
  return !!(await findMoment(slug))
}

/** Posts near a moment that aren't in it yet ("Wander"), best first. */
export async function getMomentNeighbours(slug: string, limit = 20): Promise<FeedItem[] | null> {
  const m = await findMoment(slug)
  if (!m) return null
  const hits = nearestPosts(m.raw, limit * 2, new Set(m.members.keys()))
  const allowed = await publishable(hits.map((h) => h.key))
  const keys = hits.map((h) => h.key).filter((k) => allowed.has(k))
  const posts = await loadPosts(keys)
  return keys
    .map((k) => posts.get(k))
    .filter((p): p is FeedItem => !!p)
    .slice(0, limit)
}

/** Anonymous streams plus named accounts, counted once across their devices. */
export function watchingCount(slug: string): number {
  return Math.max(0, (state().watching.get(slug) ?? 0) + namedWatchAdjustment(slug))
}

/** Polling phones use the same anonymous event as open web streams. */
export function announceWatching(slug: string): void {
  emit({ type: 'watching', slug, watching: watchingCount(slug) })
}

/**
 * Listen for live events. `watch` counts this listener as watching that
 * moment (Tune in, a moment's page). Returns the unsubscribe function.
 */
export function subscribe(
  listener: (event: MomentEvent) => void,
  watch?: string,
  refresh?: () => void,
): () => void {
  const s = state()
  s.listeners++
  ensureRunning()
  void ensureRecomputed()
  s.bus.on('event', listener)
  const topic = watch ? `refresh:${watch}` : 'refresh'
  if (refresh) s.bus.on(topic, refresh)
  if (watch) {
    const n = (s.watching.get(watch) ?? 0) + 1
    s.watching.set(watch, n)
    announceWatching(watch)
  }
  let done = false
  return () => {
    if (done) return
    done = true
    s.listeners = Math.max(0, s.listeners - 1)
    s.lastListenerAt = Date.now()
    s.bus.off('event', listener)
    if (refresh) s.bus.off(topic, refresh)
    if (watch) {
      const n = Math.max(0, (s.watching.get(watch) ?? 1) - 1)
      if (n === 0) s.watching.delete(watch)
      else s.watching.set(watch, n)
      announceWatching(watch)
    }
  }
}

/** Test hooks: run one regroup / one look at new saves now. */
export const __moments = { recompute: () => ensureRecomputed(true), processNewSaves, tick }
