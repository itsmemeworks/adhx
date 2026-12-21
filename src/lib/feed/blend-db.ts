import { postKeyBatches, postKeyWhere } from '@/lib/db/post-keys'
import { randomBytes } from 'node:crypto'
import { and, desc, eq, sql, type SQL } from 'drizzle-orm'
import { db } from '@/lib/db'
import {
  autoChannels,
  bookmarkMedia,
  bookmarks,
  postEmbeddings,
  userPreferences,
  users,
} from '@/lib/db/schema'
import { readModeratedPostKeys } from '@/lib/admin/moderation'
import { keysToHits } from '@/lib/channels/channels'
import type { FeedItemResponse } from '@/lib/feed/build-item'
import { ownedSave, seenBy, visibleSave } from '@/lib/people/savers'
import { SEMANTIC_MODEL_VERSION } from '@/lib/semantic/config'
import { goneKeys } from '@/lib/semantic/gone'
import { loadSearchItems } from '@/lib/semantic/items'
import { fromBlob } from '@/lib/semantic/vectors'
import {
  FEED_KINDS,
  FEED_WEIGHTS_KEY,
  LIKE_SHOWN,
  likeScores,
  blend,
  waitingKinds,
  decodeCursor,
  encodeCursor,
  parseWeights,
  type BlendCandidate,
  type BlendContext,
  type BlendMode,
  type BlendPick,
  type BlendSave,
  type FeedKind,
  type FeedWeight,
  type LineupSection,
  type WhyReason,
} from './blend'
import { lastLookedAt, lastWatchedAt, seenKeys } from './views'
import { coverImage } from './cover'
import { unseenSendsTo, type IncomingSend } from '@/lib/sends/sends'
import { postKinds, readFeedTypes } from './kinds'
import { sentPage } from '@/lib/sends/history'
import { decodeSentCursor } from '@/lib/sends/cursor'

/**
 * "What's in your feed" filters by kind, except a post someone sent you: it
 * was picked for you, so it shows whatever the filter says (a text post sent
 * to someone who only watches videos still reaches them).
 */
function inFeed(types: readonly FeedKind[], c: { kind: FeedKind; sent?: unknown[] }): boolean {
  return types.includes(c.kind) || (c.sent?.length ?? 0) > 0
}

/**
 * The blended feed's database side (`GET /api/feed/blend`, `/api/app/feed`):
 * candidates from everyone's visible saves (`seenBy`: never someone else's
 * private, quoted or banned save), minus moderated and gone posts; the
 * viewer's seen list; how close they are to each friend; and their taste
 * vector. The pure `blend()` orders them.
 *
 * Pages come from a snapshot computed on the first page and kept per user
 * for a few minutes under a seed carried in the opaque cursor, so paging
 * never reshuffles. `userId`s stay on the server.
 */

/** Recent saves the feed looks at. */
export const WINDOW_DAYS = 14
/** Outside New, a quiet server reaches further back for at least this many posts. */
const MIN_POSTS = 60
const FALLBACK_POSTS = 300
const MAX_POSTS = 1500
const MAX_MINE = 500
/** The viewer's taste: the mean of their last saves' vectors. */
const TASTE_SAVES = 50
/** "Close to you" looks this far back. */
const CLOSE_DAYS = 180
/** Smoothing: one seen post out of one is not "most of her saves". */
const CLOSE_PRIOR = 4
const SNAPSHOT_MS = 5 * 60_000
const MAX_SNAPSHOTS = 500
const DAY = 86_400_000

export type BlendItem = FeedItemResponse & {
  why: string
  whyReasons: WhyReason[]
  /** Lineup only: which part of it the post is in. */
  section?: LineupSection
}

export interface BlendPage {
  items: BlendItem[]
  nextCursor: string | null
  /** New has nothing left you haven't seen. */
  caughtUp: boolean
  /** Nobody has saved anything new in New's window: say so instead of "caught up". */
  nothingYet: boolean
  /** Posts in this snapshot (New: how many you haven't seen). */
  total: number
  /** The kinds this page is filtered to ("What's in your feed"). */
  types: FeedKind[]
  /** New only: unseen posts the filter leaves out, by kind ("4 text posts waiting"). */
  waiting: Partial<Record<FeedKind, number>>
  /** Lineup only: how many posts each part holds in this snapshot. */
  sections?: Record<LineupSection, number>
}

type Candidate = BlendCandidate & { kind: FeedKind }
type Snapshot = {
  candidates: Omit<Candidate, 'saves' | 'sent'>[]
  context: BlendContext
  order: string[]
  at: number
}
const g = globalThis as unknown as { __adhxBlend?: Map<string, Snapshot> }
const snapshots: Map<string, Snapshot> = (g.__adhxBlend ??= new Map())

/** Tests: forget every snapshot. */
export function __resetBlendSnapshots(): void {
  snapshots.clear()
}

/** SQLite `YYYY-MM-DD HH:MM:SS` (UTC) or ISO → epoch ms. */
export function parseSavedAt(value: string | null | undefined): number {
  if (!value) return 0
  const iso = value.includes('T') ? value : `${value.replace(' ', 'T')}Z`
  const ms = Date.parse(iso)
  return Number.isFinite(ms) ? ms : 0
}

function split(key: string): { platform: string; id: string } {
  const at = key.indexOf(':')
  return { platform: key.slice(0, at), id: key.slice(at + 1) }
}

// ——— Candidates ———

type KeyRow = { platform: string; id: string }

/**
 * Read newest rows in index order until we have enough distinct posts. A
 * post's first visible row is its newest save. Keyset pagination includes
 * rowid because a whole import can share one timestamp. Never limit before
 * visibility or stop at a batch full of repeated copies.
 */
function recentKeys(viewerId: string, limit: number, window: SQL = sql`1`): KeyRow[] {
  type Saved = KeyRow & { processed_at: string; rid: number }
  const keys = new Map<string, KeyRow>()
  let after: Saved | undefined
  const batch = limit * 2
  do {
    const before: SQL = after
      ? sql`AND (b.processed_at,b.rowid)<(${after.processed_at},${after.rid})`
      : sql``
    const rows: Saved[] = db.all<Saved>(sql`
      SELECT b.platform,b.id,b.processed_at,b.rowid AS rid FROM bookmarks b
      WHERE ${window} ${before} AND ${seenBy(viewerId, 'b')}
      ORDER BY b.processed_at DESC, b.rowid DESC LIMIT ${batch}
    `)
    for (const row of rows) {
      const key = `${row.platform}:${row.id}`
      if (!keys.has(key)) keys.set(key, row)
      if (keys.size === limit) return [...keys.values()]
    }
    if (rows.length < batch) break
    after = rows.at(-1)
  } while (after)
  return [...keys.values()]
}

/**
 * Which posts the mode looks at, newest save first. New also takes every
 * post sent to the viewer that they haven't seen, however old.
 */
function candidateKeys(
  viewerId: string,
  mode: BlendMode,
  now: number,
  sent: ReadonlyMap<string, IncomingSend[]> = new Map(),
): string[] {
  if (mode === 'weekly') {
    const since = new Date(now - 7 * DAY).toISOString()
    return recentKeys(
      viewerId,
      MAX_POSTS,
      sql`b.processed_at >= ${since} AND b.user_id != ${viewerId} AND ${visibleSave('b')}`,
    ).map((r) => r.platform + ':' + r.id)
  }
  if (mode === 'mine') {
    const rows = db.all<KeyRow>(sql`
      SELECT b.platform, b.id FROM bookmarks b
      WHERE ${ownedSave(viewerId, 'b')}
        AND NOT EXISTS (SELECT 1 FROM archived_posts a
          WHERE a.user_id = b.user_id AND a.platform = b.platform AND a.bookmark_id = b.id)
      ORDER BY b.processed_at DESC LIMIT ${MAX_MINE}
    `)
    return rows.map((r) => `${r.platform}:${r.id}`)
  }
  const since = new Date(now - WINDOW_DAYS * DAY).toISOString()
  const recent = recentKeys(viewerId, MAX_POSTS, sql`b.processed_at >= ${since}`)
  if (mode === 'new') {
    const keys = recent.map((r) => `${r.platform}:${r.id}`)
    const have = new Set(keys)
    return [...[...sent.keys()].filter((k) => !have.has(k)), ...keys]
  }
  if (mode === 'lineup') {
    // The window for Just saved and Not seen yet, older saves for For you,
    // and anything sent to you you haven't seen.
    const older = recentKeys(viewerId, FALLBACK_POSTS, sql`b.processed_at < ${since}`)
    const keys = [...new Set([...recent, ...older].map((r) => `${r.platform}:${r.id}`))]
    const have = new Set(keys)
    return [...[...sent.keys()].filter((k) => !have.has(k)), ...keys]
  }
  if (recent.length >= MIN_POSTS) return recent.map((r) => `${r.platform}:${r.id}`)
  const older = recentKeys(viewerId, FALLBACK_POSTS)
  return older.map((r) => `${r.platform}:${r.id}`)
}

/** Every save of these posts the viewer may see, by member. */
function savesFor(keys: string[], viewerId: string): Map<string, BlendSave[]> {
  const wanted = new Set(keys)
  const out = new Map<string, BlendSave[]>()
  for (const part of postKeyBatches(keys)) {
    const rows = db
      .select({
        platform: bookmarks.platform,
        id: bookmarks.id,
        userId: bookmarks.userId,
        savedAt: bookmarks.processedAt,
        username: users.username,
        name: users.displayName,
      })
      .from(bookmarks)
      .innerJoin(users, eq(users.id, bookmarks.userId))
      .where(and(postKeyWhere(bookmarks.platform, bookmarks.id, part), seenBy(viewerId)))
      .all()
    for (const r of rows) {
      const key = `${r.platform}:${r.id}`
      if (!wanted.has(key)) continue
      const list = out.get(key) ?? []
      list.push({
        userId: r.userId,
        username: r.username,
        name: r.name ?? null,
        savedAt: parseSavedAt(r.savedAt),
      })
      out.set(key, list)
    }
  }
  return out
}

/**
 * Friend → how much of their visible saves (last 180 days) the viewer has
 * seen or saved too, smoothed: hits / (saves + 4).
 */
export function closenessFor(viewerId: string, now: number): Map<string, number> {
  const since = new Date(now - CLOSE_DAYS * DAY).toISOString()
  const rows = db.all<{ user_id: string; total: number; hits: number | null }>(sql`
    WITH known AS (
      SELECT platform, post_id AS id FROM post_views WHERE user_id = ${viewerId}
      UNION
      SELECT platform, id FROM bookmarks WHERE user_id = ${viewerId}
    ), totals AS (
      SELECT b.user_id, COUNT(*) AS total FROM bookmarks b
      WHERE ${visibleSave('b')} AND b.user_id != ${viewerId} AND b.processed_at >= ${since}
      GROUP BY b.user_id
    ), hits AS (
      SELECT b.user_id, COUNT(*) AS n FROM known k
      JOIN bookmarks b ON b.platform = k.platform AND b.id = k.id
      WHERE ${visibleSave('b')} AND b.user_id != ${viewerId} AND b.processed_at >= ${since}
      GROUP BY b.user_id
    )
    SELECT t.user_id, t.total, COALESCE(h.n, 0) AS hits
    FROM totals t LEFT JOIN hits h ON h.user_id = t.user_id
  `)
  const out = new Map<string, number>()
  for (const r of rows) {
    const total = Number(r.total) || 0
    const hits = Number(r.hits) || 0
    if (total > 0) out.set(r.user_id, hits / (total + CLOSE_PRIOR))
  }
  return out
}

// ——— Taste: "like what you keep" ———

/** One unit vector per post: its words, picture and video averaged (as Made for you does). */
function postVectors(keys: string[]): Map<string, Float32Array> {
  const wanted = new Set(keys)
  const sums = new Map<string, Float32Array>()
  for (const part of postKeyBatches(keys)) {
    const rows = db
      .select({
        platform: postEmbeddings.platform,
        postId: postEmbeddings.postId,
        vector: postEmbeddings.vector,
      })
      .from(postEmbeddings)
      .where(
        and(
          eq(postEmbeddings.model, SEMANTIC_MODEL_VERSION),
          eq(postEmbeddings.status, 'ok'),
          postKeyWhere(postEmbeddings.platform, postEmbeddings.postId, part),
        ),
      )
      .all()
    for (const r of rows) {
      const key = `${r.platform}:${r.postId}`
      const v = fromBlob(r.vector as Buffer | null)
      if (!v || !wanted.has(key)) continue
      const sum = sums.get(key)
      if (!sum) sums.set(key, v)
      else if (sum.length === v.length) for (let d = 0; d < sum.length; d++) sum[d] += v[d]
    }
  }
  for (const sum of sums.values()) normalize(sum)
  return sums
}

function normalize(v: Float32Array): Float32Array {
  let n = 0
  for (let d = 0; d < v.length; d++) n += v[d] * v[d]
  n = Math.sqrt(n) || 1
  for (let d = 0; d < v.length; d++) v[d] /= n
  return v
}

function dot(a: Float32Array, b: Float32Array): number {
  if (a.length !== b.length) return 0
  let s = 0
  for (let d = 0; d < a.length; d++) s += a[d] * b[d]
  return s
}

const KIND_NOUN = { video: 'video', photo: 'photo', post: 'post' } as const

/** Words for a kept post: its Made for you channel ("the frog videos"), else "@ana’s video". */
function keptLabels(
  viewerId: string,
  keys: string[],
): Map<string, { label: string; topic: string | null }> {
  const out = new Map<string, { label: string; topic: string | null }>()
  if (keys.length === 0) return out
  const wanted = new Set(keys)
  for (const row of db
    .select({ slug: autoChannels.slug, name: autoChannels.name, postKeys: autoChannels.postKeys })
    .from(autoChannels)
    .where(eq(autoChannels.userId, viewerId))
    .all()) {
    let channelKeys: string[] = []
    try {
      channelKeys = JSON.parse(row.postKeys) as string[]
    } catch {
      continue
    }
    const name = /^[A-Z][a-z]/.test(row.name)
      ? row.name[0].toLowerCase() + row.name.slice(1)
      : row.name
    for (const k of channelKeys) {
      if (wanted.has(k) && !out.has(k)) out.set(k, { label: `the ${name}`, topic: row.slug })
    }
  }
  const rest = keys.filter((k) => !out.has(k))
  if (rest.length === 0) return out
  const refs = rest.map(split)
  const [posts, media] = [
    db
      .select({ platform: bookmarks.platform, id: bookmarks.id, author: bookmarks.author })
      .from(bookmarks)
      .where(
        and(eq(bookmarks.userId, viewerId), postKeyWhere(bookmarks.platform, bookmarks.id, refs)),
      )
      .all(),
    db
      .select({
        platform: bookmarkMedia.platform,
        id: bookmarkMedia.bookmarkId,
        type: bookmarkMedia.mediaType,
      })
      .from(bookmarkMedia)
      .where(
        and(
          eq(bookmarkMedia.userId, viewerId),
          postKeyWhere(bookmarkMedia.platform, bookmarkMedia.bookmarkId, refs),
        ),
      )
      .all(),
  ]
  const kinds = new Map<string, keyof typeof KIND_NOUN>()
  for (const m of media) {
    const key = `${m.platform}:${m.id}`
    if (m.type === 'video' || m.type === 'animated_gif') kinds.set(key, 'video')
    else if (!kinds.has(key)) kinds.set(key, 'photo')
  }
  for (const p of posts) {
    const key = `${p.platform}:${p.id}`
    if (!wanted.has(key) || out.has(key) || !p.author) continue
    out.set(key, { label: `@${p.author}’s ${KIND_NOUN[kinds.get(key) ?? 'post']}`, topic: null })
  }
  return out
}

/**
 * Each candidate's cosine to the mean of the viewer's last saves, and the
 * kept post it's closest to. Posts not understood yet get null.
 */
function addTaste(
  viewerId: string,
  candidates: Candidate[],
  ctx: BlendContext,
  mode: BlendMode,
): void {
  if (!candidates.length) return
  const kept = db
    .select({ platform: bookmarks.platform, id: bookmarks.id })
    .from(bookmarks)
    .where(ownedSave(viewerId))
    .orderBy(desc(bookmarks.processedAt))
    .limit(TASTE_SAVES)
    .all()
    .map((r) => `${r.platform}:${r.id}`)
  if (!kept.length) return
  const vectors = postVectors([...new Set([...kept, ...candidates.map((c) => c.key)])])
  const keptVectors = kept.flatMap((k) => {
    const v = vectors.get(k)
    return v ? [{ key: k, v }] : []
  })
  if (!keptVectors.length) return
  const taste = new Float32Array(keptVectors[0].v.length)
  for (const { v } of keptVectors) {
    if (v.length === taste.length) for (let d = 0; d < taste.length; d++) taste[d] += v[d]
  }
  normalize(taste)
  for (const c of candidates) {
    const vector = vectors.get(c.key)
    if (vector) c.similarity = dot(vector, taste)
  }
  // The 50-way comparison only supplies the topic and "Like ..." label.
  // Only strong matches and the short For you list can ever use it. The
  // latter is capped before variety is applied, so labels cannot alter its
  // membership. Rank every candidate by personal similarity as before.
  const scores = likeScores(candidates)
  const forYou = new Set(
    mode === 'lineup'
      ? blend(candidates, ctx, mode)
          .filter((p) => p.section === 'foryou')
          .map((p) => p.key)
      : [],
  )
  const nearest = new Map<string, string>()
  for (const { key } of candidates) {
    if ((scores.get(key) ?? 0) < LIKE_SHOWN && !forYou.has(key)) continue
    const v = vectors.get(key)
    if (!v) continue
    let best = -2
    for (const k of keptVectors) {
      if (k.key === key) continue
      const s = dot(v, k.v)
      if (s > best) {
        best = s
        nearest.set(key, k.key)
      }
    }
  }
  const labels = keptLabels(viewerId, [...new Set(nearest.values())])
  for (const c of candidates) {
    const keptKey = nearest.get(c.key)
    if (!keptKey) continue
    const label = labels.get(keptKey)
    if (label) c.like = { ...label, post: split(keptKey) }
  }
}

// ——— Preferences ———

export function readFeedWeights(userId: string): Record<string, FeedWeight> {
  const [row] = db
    .select({ value: userPreferences.value })
    .from(userPreferences)
    .where(and(eq(userPreferences.userId, userId), eq(userPreferences.key, FEED_WEIGHTS_KEY)))
    .all()
  return parseWeights(row?.value)
}

/** Set "show more" (1), "show less" (-1) or back to normal (0) for one member. */
export function writeFeedWeight(
  userId: string,
  username: string,
  weight: FeedWeight,
): Record<string, FeedWeight> {
  const weights = readFeedWeights(userId)
  if (weight === 0) delete weights[username]
  else weights[username] = weight
  const value = JSON.stringify(weights)
  const updatedAt = new Date().toISOString()
  db.insert(userPreferences)
    .values({ userId, key: FEED_WEIGHTS_KEY, value, updatedAt })
    .onConflictDoUpdate({
      target: [userPreferences.userId, userPreferences.key],
      set: { value, updatedAt },
    })
    .run()
  // The next first page starts a new snapshot; drop this user's old ones now.
  for (const key of snapshots.keys()) if (key.startsWith(`${userId}|`)) snapshots.delete(key)
  return weights
}

/**
 * "Show more / less from …" by username, for the web and the phone: only
 * another member (not yourself). Returns the weights, or null when there's
 * no one else by that name.
 */
export function setFeedWeightFor(
  userId: string,
  username: string,
  weight: FeedWeight,
): Record<string, FeedWeight> | null {
  const [member] = db
    .select({ id: users.id, username: users.username })
    .from(users)
    .where(eq(users.username, username))
    .all()
  if (!member || member.id === userId) return null
  return writeFeedWeight(userId, member.username, weight)
}

// ——— Snapshots and pages ———

/** Everything the blend needs for one viewer and mode, then the blend itself. */
export async function computeBlend(
  viewerId: string,
  mode: BlendMode,
  opts: { now?: number; seed?: string; types?: readonly FeedKind[] } = {},
): Promise<{
  picks: BlendPick[]
  nothingYet: boolean
  waiting: Partial<Record<FeedKind, number>>
  candidates: Candidate[]
  context: BlendContext
}> {
  const types = opts.types ?? FEED_KINDS
  const now = opts.now ?? Date.now()
  const moderated = readModeratedPostKeys()
  if (!moderated.ok) throw moderated.error
  // Posts sent to you that you haven't seen yet ("Pete sent you this").
  const sends =
    mode === 'new' || mode === 'lineup'
      ? unseenSendsTo(viewerId)
      : new Map<string, IncomingSend[]>()
  let keys = candidateKeys(viewerId, mode, now, sends).filter((k) => !moderated.value.has(k))
  const gone = await goneKeys(keys)
  if (gone.size) keys = keys.filter((k) => !gone.has(k))
  const saves = savesFor(keys, viewerId)
  const seen = mode === 'lineup' ? new Set<string>() : seenKeys(viewerId, keys)
  // For you plays what you watched longest ago first (the lineup only).
  const watched =
    mode === 'lineup' ? lastWatchedAt(viewerId, keys, seen) : new Map<string, number>()
  const kinds = await postKinds(keys, viewerId)
  const all: (BlendCandidate & { kind: FeedKind })[] = keys.flatMap((key) => {
    const list = saves.get(key) ?? []
    if (!list.length && !sends.has(key)) return []
    return [
      {
        key,
        saves: list,
        similarity: null,
        like: null,
        // A send you haven't seen keeps it unseen, even if you saw the post before.
        seen: seen.has(key) && !sends.has(key),
        ...(watched.has(key) ? { watchedAt: watched.get(key)! } : {}),
        ...(sends.has(key)
          ? {
              sent: sends.get(key)!.map((x) => ({
                username: x.username,
                name: x.name,
                at: x.at,
                note: x.note,
                ...(x.direct ? { direct: true } : {}),
                ...(x.welcome ? { welcome: x.welcome } : {}),
              })),
            }
          : {}),
        kind: kinds.get(key) ?? 'text',
      },
    ]
  })
  // "What's in your feed": the blend, caught up and why all work inside it.
  const candidates = all.filter((c) => inFeed(types, c))
  const ctx = {
    viewerId,
    now,
    closeness: all.some((c) => c.saves.some((save) => save.userId !== viewerId))
      ? closenessFor(viewerId, now)
      : new Map(),
    weights: readFeedWeights(viewerId),
    seed: opts.seed,
    ...(mode === 'lineup' ? { lastLookedAt: lastLookedAt(viewerId, now) } : {}),
  }
  addTaste(viewerId, candidates, ctx, mode)
  const picks = blend(candidates, ctx, mode)
  const waiting =
    mode === 'new' || mode === 'lineup'
      ? waitingKinds(
          all.filter((c) => !inFeed(types, c)),
          ctx,
        )
      : {}
  // New with nothing at all from your people (not just nothing unseen), of any kind.
  const nothingYet =
    (mode === 'new' || mode === 'lineup') &&
    !all.some((c) => c.sent?.length || c.saves.some((s) => s.userId !== viewerId))
  return { picks, nothingYet, waiting, candidates: all, context: ctx }
}

function newSeed(): string {
  return randomBytes(6).toString('hex')
}

function remember(key: string, snapshot: Snapshot): void {
  snapshots.delete(key)
  snapshots.set(key, snapshot)
  while (snapshots.size > MAX_SNAPSHOTS) snapshots.delete(snapshots.keys().next().value!)
}

/**
 * The thumbnails beside "Like … you kept": each like reason's kept post's
 * cover, as an address from this ADHX's root (the feed's thumbnail rules).
 */
async function likePosters(
  picks: BlendPick[],
  viewerId: string,
): Promise<Map<string, string | null>> {
  const keys = [
    ...new Set(
      picks.flatMap((p) =>
        p.reasons.flatMap((r) =>
          r.kind === 'like' && r.post ? [`${r.post.platform}:${r.post.id}`] : [],
        ),
      ),
    ),
  ]
  const out = new Map<string, string | null>()
  if (keys.length === 0) return out
  const loaded = await loadSearchItems(keysToHits(keys), viewerId, { savers: false })
  for (const item of loaded) {
    out.set(`${item.post.platform ?? 'twitter'}:${item.post.id}`, coverImage(item.post))
  }
  return out
}

export class BadCursorError extends Error {
  constructor() {
    super('bad cursor')
    this.name = 'BadCursorError'
  }
}

/**
 * One page of the blend. Without a cursor it starts a new snapshot (a new
 * seed); with one it reads that snapshot. When the snapshot has expired it's
 * computed again from the same seed — New then starts over from what's still
 * unseen (the theater drops posts it already has).
 */
export async function blendPage(
  viewerId: string,
  mode: BlendMode,
  opts: {
    limit: number
    cursor?: string | null
    now?: number
    types?: FeedKind[] | null
    query?: string
  },
): Promise<BlendPage> {
  const now = opts.now ?? Date.now()
  // History uses its own stable boundary and always includes every kind.
  // It needs neither the Home filter query nor a ranking snapshot.
  if (mode === 'sent') {
    const cursor = opts.cursor ? decodeSentCursor(opts.cursor) : null
    if (opts.cursor && !cursor) throw new BadCursorError()
    return sentPage(viewerId, { limit: opts.limit, query: opts.query, cursor, now })
  }
  // Omitted: the person's stored choice, else videos and photos.
  const types = mode === 'weekly' ? [...FEED_KINDS] : (opts.types ?? readFeedTypes(viewerId))
  let seed: string
  let offset = 0
  if (opts.cursor) {
    const cursor = decodeCursor(opts.cursor)
    if (!cursor) throw new BadCursorError()
    seed = cursor.s
    offset = cursor.o
  } else {
    seed = newSeed()
  }
  const cacheKey = `${viewerId}|${mode}|${types.join(',')}|${seed}`
  let first: Awaited<ReturnType<typeof computeBlend>> | undefined
  let snapshot = snapshots.get(cacheKey)
  if (snapshot && (!snapshot.order || now - snapshot.at > SNAPSHOT_MS)) snapshot = undefined
  if (!snapshot) {
    first = await computeBlend(viewerId, mode, {
      now,
      seed,
      types,
    })
    const { picks, candidates, context } = first
    snapshot = {
      order: picks.map((p) => p.key),
      candidates: candidates.map(({ saves: _saves, sent: _sent, ...c }) => c),
      context,
      at: now,
    }
    remember(cacheKey, snapshot)
    if (opts.cursor && (mode === 'new' || mode === 'lineup')) offset = 0
  }

  // Cache ordering, never authorization or names. Re-read every candidate's
  // savers and moderation so counts and hidden-kind totals cannot reveal a
  // newly private save either. Keep the snapshot's seen state and offsets:
  // watching between pages must not move unconsumed posts backwards.
  const deliveries = mode === 'new' || mode === 'lineup'
  // Reuse this request's fresh checks only. A later cursor never reuses
  // authorization, delivery notes or member names from the first request.
  let current: Candidate[]
  let refreshed: BlendPick[]
  if (first) {
    current = first.candidates
    refreshed = first.picks
  } else {
    const keys = snapshot.candidates.map((c) => c.key)
    const gone = await goneKeys(keys)
    const moderated = readModeratedPostKeys()
    if (!moderated.ok) throw moderated.error
    const saves = savesFor(keys, viewerId)
    const sends = deliveries ? unseenSendsTo(viewerId) : new Map<string, IncomingSend[]>()
    current = snapshot.candidates.flatMap((c) => {
      const list = saves.get(c.key) ?? []
      return (list.length || sends.has(c.key)) && !moderated.value.has(c.key) && !gone.has(c.key)
        ? [{ ...c, saves: list, sent: sends.get(c.key) }]
        : []
    })
    refreshed = blend(
      current.filter((c) => inFeed(types, c)),
      snapshot.context,
      mode,
    )
  }
  const byKey = new Map(refreshed.map((p) => [p.key, p]))
  const slice: BlendPick[] = []
  let end = offset
  while (end < snapshot.order.length && slice.length < opts.limit) {
    const pick = byKey.get(snapshot.order[end++])
    if (pick) slice.push(pick)
  }
  // Skip now-invisible slots without changing any surviving post's offset.
  while (end < snapshot.order.length && !byKey.has(snapshot.order[end])) end++
  const nextCursor = end < snapshot.order.length ? encodeCursor({ s: seed, o: end }) : null
  const [loaded, posters] = await Promise.all([
    loadSearchItems(keysToHits(slice.map((p) => p.key)), viewerId, { deliveries }),
    likePosters(slice, viewerId),
  ])
  const posts = loaded.map((i) => i.post)
  const items: BlendItem[] = posts.flatMap((post) => {
    const pick = byKey.get(`${post.platform ?? 'twitter'}:${post.id}`)
    if (!pick) return []
    const reasons = pick.reasons.map((r) =>
      r.kind === 'like' && r.post
        ? {
            ...r,
            post: { ...r.post, posterUrl: posters.get(`${r.post.platform}:${r.post.id}`) ?? null },
          }
        : r,
    )
    // Legacy public sends used the sender's face. A direct or welcome
    // message is shown once, on the recipient's reason, never as a save note.
    const sent = reasons.find((r) => r.kind === 'sent')
    const savers =
      sent?.note && !sent.direct && !sent.welcome && post.savers
        ? post.savers.map((s) => (s.username === sent.username ? { ...s, note: sent.note } : s))
        : post.savers
    return [
      {
        ...post,
        ...(savers ? { savers } : {}),
        why: pick.why,
        whyReasons: reasons,
        ...(pick.section ? { section: pick.section } : {}),
      },
    ]
  })
  const sections =
    mode === 'lineup'
      ? snapshot.order.reduce<Record<LineupSection, number>>(
          (counts, key) => {
            const section = byKey.get(key)?.section
            if (section) counts[section]++
            return counts
          },
          { just: 0, unseen: 0, foryou: 0 },
        )
      : undefined
  const newish = mode === 'new' || mode === 'lineup'
  return {
    items,
    nextCursor,
    caughtUp: newish && nextCursor === null,
    nothingYet:
      newish && !current.some((c) => c.sent?.length || c.saves.some((s) => s.userId !== viewerId)),
    total: snapshot.order.filter((key) => byKey.has(key)).length,
    types,
    waiting: newish
      ? waitingKinds(
          current.filter((c) => !inFeed(types, c)),
          snapshot.context,
        )
      : {},
    ...(sections ? { sections } : {}),
  }
}
