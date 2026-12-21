import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { sql } from 'drizzle-orm'
import * as schema from '@/lib/db/schema'
import { createTestBookmark, createTestDb, type TestDbInstance } from './setup'

/**
 * The board features over HTTP (docs/specs/friends-feed.md):
 * - Send straight to your people: `GET|POST /api/posts/send`, `/api/app/send`,
 *   and the recipient's "Pete sent you this" in New.
 * - "Tell me when it's live": the forming bell and alerts.
 * - The thumbnail beside "Like … you kept".
 * - "Keep this channel" on a From everyone channel.
 *
 * Pete, Ana, Ben and Jo are members; Mum is banned. Ana keeps one post just
 * for herself; Pete keeps one just for himself.
 */

let testInstance: TestDbInstance
let viewer: string | null = null

vi.mock('@/lib/db', () => ({
  get db() {
    return testInstance.db
  },
  runInTransaction: <R>(fn: () => R): R => testInstance.sqlite.transaction(fn)(),
}))
vi.mock('@/lib/auth/session', () => ({
  getCurrentUserId: vi.fn(async () => viewer),
  getSession: vi.fn(async () => (viewer ? { userId: viewer, username: 'x' } : null)),
  clearSessionCookie: vi.fn(),
}))
vi.mock('@/lib/sentry', () => ({
  metrics: new Proxy({}, { get: () => vi.fn() }),
  captureException: vi.fn(),
}))
vi.mock('@/lib/semantic/supervisor', () => ({
  embedQuery: async () => {
    throw new Error('no model')
  },
  embedQueries: async () => {
    throw new Error('no model')
  },
  wakeJobs: () => {},
  jobActivity: () => null,
  startSemanticProcesses: () => {},
}))

import { __resetRateLimitState } from '@/lib/rate-limit'
import { __resetBlendSnapshots } from '@/lib/feed/blend-db'
import { createAccessKey } from '@/lib/auth/access-keys'
import { saveEmbedding } from '@/lib/semantic/store'
import { __resetVectorIndex } from '@/lib/semantic/vector-index'
import { normalize } from '@/lib/moments/group'
import { __moments, __resetMoments, getMomentsSnapshot } from '@/lib/moments/engine'
import { groupKeepTag } from '@/lib/channels/group-keep'

const PETE = 'u_pete'
const ANA = 'u_ana'
const BEN = 'u_ben'
const JO = 'u_jo'
const MUM = 'u_mum'
const H = 3_600_000
const BASE = 'http://localhost'

function save(
  userId: string,
  id: string,
  hoursAgo: number,
  extra: Partial<schema.NewBookmark> = {},
) {
  testInstance.db
    .insert(schema.bookmarks)
    .values(
      createTestBookmark(userId, id, {
        processedAt: new Date(Date.now() - hoursAgo * H).toISOString(),
        text: `post ${id}`,
        ...extra,
      }),
    )
    .run()
}

function json(url: string, method: string, body?: unknown, headers: Record<string, string> = {}) {
  return new NextRequest(`${BASE}${url}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
}

async function targets(platform: string, id: string) {
  const { GET } = await import('@/app/api/posts/send/route')
  const res = await GET(json(`/api/posts/send?platform=${platform}&id=${id}`, 'GET'))
  return { status: res.status, body: await res.json() }
}

async function send(body: unknown) {
  const { POST } = await import('@/app/api/posts/send/route')
  const res = await POST(json('/api/posts/send', 'POST', body))
  return { status: res.status, body: await res.json(), headers: res.headers }
}

type Reason = {
  kind: string
  text: string
  username?: string
  note?: string
  post?: { platform: string; id: string; posterUrl: string | null }
}
type Item = {
  id: string
  media: { thumbnailUrl: string }[] | null
  why: string
  whyReasons: Reason[]
  savers: { username: string; note?: string }[]
}

async function newFeed(): Promise<Item[]> {
  const { GET } = await import('@/app/api/feed/blend/route')
  const res = await GET(
    new NextRequest(`${BASE}/api/feed/blend?mode=new&limit=50&types=video,photo,text,article`),
  )
  expect(res.status).toBe(200)
  return (await res.json()).items
}

beforeEach(() => {
  testInstance = createTestDb()
  viewer = null
  __resetRateLimitState()
  __resetBlendSnapshots()
  __resetVectorIndex()
  __resetMoments()
  vi.stubEnv('MOMENT_MIN_SAVERS', '2')
  vi.stubEnv('TYPESAFE_API_KEY', '')
  testInstance.db
    .insert(schema.users)
    .values([
      { id: PETE, username: 'pete', displayName: 'Pete' },
      { id: ANA, username: 'ana', displayName: 'Ana' },
      { id: BEN, username: 'ben', displayName: 'Ben' },
      { id: JO, username: 'jo', displayName: 'Jo' },
      { id: MUM, username: 'mum', displayName: 'Mum' },
    ])
    .run()
  testInstance.db
    .insert(schema.userBans)
    .values({ userId: MUM, createdAt: new Date().toISOString(), createdBy: PETE })
    .run()
})

afterEach(() => {
  vi.unstubAllEnvs()
  __resetMoments()
})

describe('send straight to your people', () => {
  beforeEach(() => {
    save(PETE, 'sauce', 2)
    save(JO, 'sauce', 1)
    save(ANA, 'secret', 1, { isPrivate: true })
    save(PETE, 'mine-only', 1, { isPrivate: true })
    save(ANA, 'shared', 3)
    save(PETE, 'shared', 3, { isPrivate: true })
  })

  it('lists every other member with has and sent, never you or a banned account', async () => {
    viewer = PETE
    const { status, body } = await targets('twitter', 'sauce')
    expect(status).toBe(200)
    expect(body.sendable).toBe(true)
    const people = body.people as { username: string; has: boolean; sent: boolean }[]
    expect(people.map((p) => p.username).sort()).toEqual(['ana', 'ben', 'jo'])
    expect(people.find((p) => p.username === 'jo')).toMatchObject({ has: true, sent: false })
    expect(people.find((p) => p.username === 'ana')).toMatchObject({ has: false, sent: false })
    expect(Object.keys(people[0]).sort()).toEqual(['avatarUrl', 'has', 'name', 'sent', 'username'])
  })

  it('never reveals a Just for me save: a private holder is offered and can be sent it', async () => {
    save(BEN, 'sauce', 1, { isPrivate: true })
    viewer = PETE
    const { body } = await targets('twitter', 'sauce')
    expect(body.people.find((p: { username: string }) => p.username === 'ben')).toMatchObject({
      has: false,
    })
    const sent = await send({ platform: 'twitter', id: 'sauce', to: ['ben'] })
    expect(sent.body).toEqual({ sent: ['ben'], skipped: [] })
  })

  it('sends, skips who has it, who already got it and who isn’t a member', async () => {
    viewer = PETE
    const first = await send({
      platform: 'twitter',
      id: 'sauce',
      to: ['ana', 'jo', 'mum', 'nobody', 'pete'],
      note: '  making this  Sunday ',
    })
    expect(first.status).toBe(200)
    expect(first.body.sent).toEqual(['ana'])
    expect(first.body.skipped).toEqual([
      { username: 'jo', reason: 'has' },
      { username: 'mum', reason: 'unknown' },
      { username: 'nobody', reason: 'unknown' },
      { username: 'pete', reason: 'unknown' },
    ])
    const again = await send({ platform: 'twitter', id: 'sauce', to: ['ana'] })
    expect(again.body).toEqual({ sent: [], skipped: [{ username: 'ana', reason: 'sent' }] })
    const { body } = await targets('twitter', 'sauce')
    expect(body.people.find((p: { username: string }) => p.username === 'ana').sent).toBe(true)
    const [row] = testInstance.db.select().from(schema.postSends).all()
    expect(row).toMatchObject({ fromUserId: PETE, toUserId: ANA, note: 'making this Sunday' })
  })

  it('never sends another person’s private post', async () => {
    viewer = PETE
    expect((await targets('twitter', 'secret')).status).toBe(404)
    const sent = await send({ platform: 'twitter', id: 'secret', to: ['ben'] })
    expect(sent.status).toBe(404)
    expect(sent.body.code).toBe('not_found')
    expect(testInstance.db.select().from(schema.postSends).all()).toHaveLength(0)
  })

  it('keeps a shared clip and sends privately in one transaction without copying a personal note or tags', async () => {
    viewer = BEN
    save(ANA, 'picked', 1, { note: 'my note', rawJson: 'debug', summary: 'my summary' })
    testInstance.db
      .insert(schema.bookmarkMedia)
      .values({
        id: 'picked_v',
        userId: ANA,
        platform: 'twitter',
        bookmarkId: 'picked',
        mediaType: 'video',
        originalUrl: 'https://example.org/picked',
      })
      .run()
    testInstance.db
      .insert(schema.bookmarkTags)
      .values({
        userId: ANA,
        platform: 'twitter',
        bookmarkId: 'picked',
        tag: 'mine',
        createdAt: new Date().toISOString(),
      })
      .run()
    const intent = {
      keep: true,
      platform: 'twitter',
      id: 'picked',
      private: true,
      to: 'jo',
      message: 'meet here',
    }
    expect((await send({ ...intent, id: 'secret' })).status).toBe(404)
    expect((await send({ ...intent, private: false })).status).toBe(400)
    expect((await send({ ...intent, to: 'mum' })).status).toBe(404)
    expect((await send(intent)).body).toEqual({
      saved: true,
      sent: true,
      private: true,
      alreadySaved: false,
    })
    expect((await send(intent)).body).toMatchObject({
      saved: true,
      sent: false,
      alreadySaved: true,
    })
    expect(
      (await send({ keep: true, platform: 'twitter', id: 'picked', private: false })).status,
    ).toBe(409)
    const own = testInstance.db
      .select()
      .from(schema.bookmarks)
      .all()
      .filter((r) => r.userId === BEN)
    expect(own).toMatchObject([
      { isPrivate: true, id: 'picked', note: null, rawJson: null, summary: null },
    ])
    expect(
      testInstance.db
        .select()
        .from(schema.bookmarkTags)
        .all()
        .filter((r) => r.userId === BEN),
    ).toEqual([])
    expect(
      testInstance.db
        .select()
        .from(schema.bookmarkMedia)
        .all()
        .filter((r) => r.userId === BEN),
    ).toMatchObject([{ id: 'picked_v' }])
    expect(testInstance.db.select().from(schema.postSends).all()).toMatchObject([
      { fromUserId: BEN, toUserId: JO, direct: true, note: 'meet here' },
    ])
    expect(testInstance.db.select().from(schema.activity).all()).toEqual([])
  })

  it('never sends your own private-only post, and says so', async () => {
    viewer = PETE
    expect(await targets('twitter', 'mine-only')).toEqual({
      status: 200,
      body: { sendable: false, people: [] },
    })
    const sent = await send({ platform: 'twitter', id: 'mine-only', to: ['ben'] })
    expect(sent.status).toBe(403)
    expect(sent.body.code).toBe('private')
    expect(testInstance.db.select().from(schema.postSends).all()).toHaveLength(0)
  })

  it('sends a post you keep privately when a friend shared it', async () => {
    viewer = PETE
    expect((await targets('twitter', 'shared')).body.sendable).toBe(true)
    expect((await send({ platform: 'twitter', id: 'shared', to: ['ben'] })).body.sent).toEqual([
      'ben',
    ])
  })

  it('rejects a bad body and needs sign-in', async () => {
    expect((await send({ platform: 'twitter', id: 'sauce', to: ['ana'] })).status).toBe(401)
    viewer = PETE
    expect((await send({ platform: 'twitter', id: 'sauce' })).status).toBe(400)
    expect((await send({ platform: 'twitter', id: 'sauce', to: ['a b'] })).status).toBe(400)
    expect((await targets('twitter', '')).status).toBe(400)
  })

  it('is rate limited to 60 a minute, with Retry-After', async () => {
    viewer = PETE
    for (let i = 0; i < 60; i++) await send({ platform: 'twitter', id: 'sauce', to: ['ben'] })
    const busy = await send({ platform: 'twitter', id: 'sauce', to: ['ben'] })
    expect(busy.status).toBe(429)
    expect(busy.body.code).toBe('busy')
    expect(Number(busy.headers.get('Retry-After'))).toBeGreaterThan(0)
  })

  it('leads Ana’s New with "Pete sent you this" until she sees it, with his note', async () => {
    // Older than New's window, and already seen by Ana once: a send brings it back.
    save(BEN, 'old', 24 * 30)
    save(PETE, 'old', 24 * 30)
    testInstance.db
      .insert(schema.postViews)
      .values({ userId: ANA, platform: 'twitter', postId: 'old', seenAt: new Date().toISOString() })
      .run()
    save(BEN, 'fresh1', 0.1)
    save(JO, 'fresh2', 0.2)
    viewer = PETE
    await send({ platform: 'twitter', id: 'old', to: ['ana'], note: 'this is so you' })

    viewer = ANA
    const items = await newFeed()
    expect(items[0].id).toBe('old')
    expect(items[0].why).toBe('Pete sent you this')
    expect(items[0].whyReasons[0]).toMatchObject({
      kind: 'sent',
      text: 'Pete sent you this',
      username: 'pete',
    })
    expect(items[0].savers.find((s) => s.username === 'pete')?.note).toBe('this is so you')

    // Seen: it stops leading (and, already seen, leaves New).
    const { POST } = await import('@/app/api/views/route')
    await POST(json('/api/views', 'POST', { posts: [{ platform: 'twitter', id: 'old' }] }))
    __resetBlendSnapshots()
    expect((await newFeed()).map((i) => i.id)).not.toContain('old')
  })

  it('shows a sent text post even to someone who only watches videos and photos', async () => {
    save(BEN, 'words', 1)
    save(JO, 'clip', 0.5, {
      category: 'video',
    })
    viewer = PETE
    await send({ platform: 'twitter', id: 'words', to: ['ana'] })

    viewer = ANA
    const { GET } = await import('@/app/api/feed/blend/route')
    const res = await GET(
      new NextRequest(`${BASE}/api/feed/blend?mode=new&limit=50&types=video,photo`),
    )
    const ids = ((await res.json()).items as Item[]).map((i) => i.id)
    expect(ids[0]).toBe('words')
  })

  it('reaches the phone the same way', async () => {
    save(BEN, 'fresh1', 0.1)
    const pete = createAccessKey(PETE, 'Phone', 'phone')!.key
    const ana = createAccessKey(ANA, 'Phone', 'phone')!.key
    const { GET, POST } = await import('@/app/api/app/send/route')
    const auth = (key: string) => ({ authorization: `Bearer ${key}` })
    const got = await GET(
      json('/api/app/send?platform=twitter&id=sauce', 'GET', undefined, auth(pete)),
    )
    expect(got.status).toBe(200)
    expect((await got.json()).sendable).toBe(true)
    const sent = await POST(
      json('/api/app/send', 'POST', { platform: 'twitter', id: 'sauce', to: ['ana'] }, auth(pete)),
    )
    expect(await sent.json()).toEqual({ sent: ['ana'], skipped: [] })
    expect((await GET(json('/api/app/send?platform=twitter&id=sauce', 'GET'))).status).toBe(401)

    const feed = await import('@/app/api/app/feed/route')
    const res = await feed.GET(
      json('/api/app/feed?mode=new&types=video,photo,text,article', 'GET', undefined, auth(ana)),
    )
    const body = await res.json()
    expect(body.items[0]).toMatchObject({ id: 'sauce', why: 'Pete sent you this' })
    expect(body.items[0].whyReasons[0]).toEqual({
      kind: 'sent',
      text: 'Pete sent you this',
      username: 'pete',
      at: expect.any(Number),
    })
  })

  it('clears every send to or from an account when it is deleted', async () => {
    viewer = PETE
    await send({ platform: 'twitter', id: 'sauce', to: ['ana', 'ben'] })
    save(ANA, 'steak', 1)
    viewer = ANA
    await send({ platform: 'twitter', id: 'steak', to: ['pete'] })
    expect(testInstance.db.select().from(schema.postSends).all()).toHaveLength(3)
    viewer = PETE
    const { DELETE } = await import('@/app/api/account/route')
    expect((await DELETE(json('/api/account', 'DELETE'))).status).toBe(200)
    expect(testInstance.db.select().from(schema.postSends).all()).toHaveLength(0)
  })
})

// ——— Forming moments ———

function noise(seed: number, dims: number): Float32Array {
  const v = new Float32Array(dims)
  let t = seed * 9973 + 1
  for (let i = 0; i < dims; i++) {
    t = (t * 16807) % 2147483647
    v[i] = (t / 2147483647 - 0.5) * 0.12
  }
  return v
}

function topic(axis: number, seed: number, dims = 768): Float32Array {
  const v = noise(seed, dims)
  v[axis] += 1
  return normalize(v)
}

async function understood(id: string, vector: Float32Array) {
  await saveEmbedding({
    platform: 'twitter',
    postId: id,
    kind: 'text',
    contentHash: `h-${id}`,
    status: 'ok',
    vector,
  })
}

/** Background posts so regrouping has something to centre on, and a frog moment. */
async function seedLibrary() {
  for (let i = 0; i < 6; i++) {
    save(ANA, `frog${i}`, 1, { text: `frog video number ${i}` })
    await understood(`frog${i}`, topic(0, i + 1))
  }
  save(BEN, 'frog0', 1, { text: 'frog video number 0' })
  for (let i = 0; i < 50; i++) {
    save(ANA, `bg${i}`, 1, { text: `something else ${i}` })
    await understood(`bg${i}`, topic(10 + i, 200 + i))
  }
}

/** Jo and Ben save two synth posts after the engine has started: a forming group. */
async function seedForming() {
  await seedLibrary()
  await __moments.recompute()
  save(JO, 'synth1', 0, { text: 'kitchen synth patch one' })
  await understood('synth1', topic(3, 401))
  await __moments.processNewSaves()
  save(JO, 'synth2', 0, { text: 'kitchen synth patch two' })
  await understood('synth2', topic(3, 402))
  // Ben's own save is private: never a face.
  save(BEN, 'synth2', 0, { text: 'kitchen synth patch two', isPrivate: true })
  await __moments.processNewSaves()
}

async function moments(): Promise<{
  forming: { id: string; people?: { username: string }[]; alert?: boolean }[]
}> {
  const { GET } = await import('@/app/api/moments/route')
  const res = await GET(new NextRequest(`${BASE}/api/moments`))
  return res.json()
}

async function bell(id: string, on: boolean) {
  const route = await import('@/app/api/moments/forming/[id]/alert/route')
  const res = await (on ? route.PUT : route.DELETE)(
    json(`/api/moments/forming/${id}/alert`, on ? 'PUT' : 'DELETE'),
    { params: Promise.resolve({ id }) },
  )
  return { status: res.status, body: await res.json() }
}

async function alerts() {
  const { GET } = await import('@/app/api/moments/alerts/route')
  const res = await GET(json('/api/moments/alerts', 'GET'))
  return { status: res.status, body: await res.json() }
}

describe('forming moments: faces and the bell', () => {
  it('names visible savers to members only; strangers get no people or alert', async () => {
    await seedForming()
    viewer = null
    const signedOut = await moments()
    expect(signedOut.forming).toHaveLength(1)
    expect(signedOut.forming[0]).not.toHaveProperty('people')
    expect(signedOut.forming[0]).not.toHaveProperty('alert')
    expect(JSON.stringify(signedOut)).not.toContain('"jo"')

    viewer = PETE
    const [f] = (await moments()).forming
    expect(f.people?.map((p) => p.username)).toEqual(['jo'])
    expect(f.alert).toBe(false)
    expect(Object.keys(f.people![0]).sort()).toEqual(['avatarUrl', 'name', 'username'])
  })

  it('rings per user, and each subscriber gets one alert when it goes live', async () => {
    await seedForming()
    viewer = PETE
    const [f] = (await moments()).forming
    expect(await bell(f.id, true)).toEqual({ status: 200, body: { alert: true } })
    expect((await moments()).forming[0].alert).toBe(true)
    viewer = ANA
    expect((await moments()).forming[0].alert).toBe(false)
    expect((await alerts()).body.alerts).toEqual([])

    // Ana saves one too: two people now, it goes live.
    save(ANA, 'synth3', 0, { text: 'kitchen synth patch three' })
    await understood('synth3', topic(3, 403))
    await __moments.processNewSaves()
    const live = (await getMomentsSnapshot()).moments.find((m) => m.title !== 'Frog')
    expect(live).toBeTruthy()

    expect((await alerts()).body.alerts).toEqual([])
    viewer = PETE
    const mine = (await alerts()).body.alerts
    expect(mine).toEqual([
      {
        id: expect.stringMatching(/^a\d+$/),
        slug: live!.slug,
        title: live!.title,
        at: expect.any(String),
      },
    ])

    // Seen by someone else: nothing changes. Seen by Pete: gone.
    viewer = ANA
    const { POST } = await import('@/app/api/moments/alerts/seen/route')
    await POST(json('/api/moments/alerts/seen', 'POST', { ids: [mine[0].id] }))
    viewer = PETE
    expect((await alerts()).body.alerts).toHaveLength(1)
    const seen = await POST(json('/api/moments/alerts/seen', 'POST', { ids: [mine[0].id] }))
    expect(await seen.json()).toEqual({ ok: true })
    expect((await alerts()).body.alerts).toEqual([])
  })

  it('carries the bell when the group merges, and says forming_gone for a vanished one', async () => {
    await seedForming()
    viewer = PETE
    const [f] = (await moments()).forming
    await bell(f.id, true)
    expect(await bell('fnope-1', true)).toEqual({
      status: 404,
      body: { error: expect.any(String), code: 'forming_gone' },
    })
    const { carryFormingSubscriptions, formingAlertsFor } = await import('@/lib/moments/alerts')
    carryFormingSubscriptions([{ from: f.id, to: 'fnew-2' }])
    expect([...formingAlertsFor(PETE, [f.id, 'fnew-2'])]).toEqual(['fnew-2'])
    expect(await bell(f.id, false)).toEqual({ status: 200, body: { alert: false } })
  })

  it('works from the phone, with people and alert on /api/app/live', async () => {
    await seedForming()
    const key = createAccessKey(PETE, 'Phone', 'phone')!.key
    const auth = { authorization: `Bearer ${key}` }
    const live = await import('@/app/api/app/live/route')
    const body = await (await live.GET(json('/api/app/live', 'GET', undefined, auth))).json()
    expect(body.forming[0]).toMatchObject({ people: [{ username: 'jo' }], alert: false })
    const route = await import('@/app/api/app/live/forming/[id]/alert/route')
    const put = await route.PUT(
      json(`/api/app/live/forming/${body.forming[0].id}/alert`, 'PUT', undefined, auth),
    )
    expect(await put.json()).toEqual({ alert: true })
    const again = await (await live.GET(json('/api/app/live', 'GET', undefined, auth))).json()
    expect(again.forming[0].alert).toBe(true)
    const appAlerts = await import('@/app/api/app/alerts/route')
    expect(
      await (await appAlerts.GET(json('/api/app/alerts', 'GET', undefined, auth))).json(),
    ).toEqual({ alerts: [] })
  })
})

// ——— Like … you kept ———

describe('the thumbnail beside "Like … you kept"', () => {
  it('names the viewer’s own kept post it’s most like, with a poster address', async () => {
    // Pete's kept posts: frogs. Ana's new frog is like them.
    for (let i = 0; i < 4; i++) {
      save(PETE, `kept${i}`, 48)
      testInstance.db
        .insert(schema.bookmarkMedia)
        .values({
          id: `m${i}`,
          userId: PETE,
          platform: 'twitter',
          bookmarkId: `kept${i}`,
          mediaType: 'photo',
          originalUrl: `https://pbs.twimg.com/media/k${i}.jpg`,
          previewUrl: `https://pbs.twimg.com/media/k${i}.jpg`,
        })
        .run()
      await understood(`kept${i}`, topic(0, 10 + i))
    }
    save(ANA, 'newfrog', 1)
    await understood('newfrog', topic(0, 20))
    for (let i = 0; i < 6; i++) {
      save(BEN, `other${i}`, 1)
      await understood(`other${i}`, topic(20 + i, 30 + i))
    }
    viewer = PETE
    const items = await newFeed()
    const frog = items.find((i) => i.id === 'newfrog')!
    const like = frog.whyReasons.find((r) => r.kind === 'like')
    expect(like?.post).toMatchObject({ platform: 'twitter', id: expect.stringMatching(/^kept\d$/) })
    expect(typeof like?.post?.posterUrl).toBe('string')
    expect(
      like?.post?.posterUrl?.startsWith('/') || like?.post?.posterUrl?.startsWith('http'),
    ).toBe(true)
  })
})

// ——— Keep this channel ———

describe('keep a From everyone channel', () => {
  beforeEach(() => {
    save(MUM, 'banned-post', 1)
    save(ANA, 'steak', 2)
    save(BEN, 'pasta', 3)
    save(PETE, 'pasta', 4)
    save(JO, 'hidden', 1, { isPrivate: true })
    testInstance.db
      .insert(schema.groupChannels)
      .values({
        slug: 'food-x1',
        name: 'Food you’ll cook one day',
        size: 4,
        postKeys: JSON.stringify([
          'twitter:steak',
          'twitter:pasta',
          'twitter:hidden',
          'twitter:banned-post',
        ]),
        savers: '{}',
        position: 0,
        savesAtCompute: 0,
        computedAt: new Date(Date.now() + 30 * 86_400_000).toISOString(),
        modelVersion: 'x',
      })
      .run()
  })

  it('names the tag after the channel', () => {
    expect(groupKeepTag('Food you’ll cook one day', 'food-x1')).toBe('food-youll-cook')
    expect(groupKeepTag("Food you'll cook one day", 'food-x1')).toBe('food-youll-cook')
  })

  it('saves what you lack (not private), tags only visible posts, and says kept', async () => {
    viewer = PETE
    const { POST } = await import('@/app/api/channels/group/[slug]/keep/route')
    const res = await POST(json('/api/channels/group/food-x1/keep', 'POST'), {
      params: Promise.resolve({ slug: 'food-x1' }),
    })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      tag: 'food-youll-cook',
      url: '/t/pete/food-youll-cook',
      added: 2,
    })
    const mine = testInstance.db.all<{ id: string; source: string; is_private: number }>(
      sql`SELECT id, source, is_private FROM bookmarks WHERE user_id = ${PETE} ORDER BY id`,
    )
    expect(mine).toEqual([
      { id: 'pasta', source: 'sync', is_private: 0 },
      { id: 'steak', source: 'channel_keep', is_private: 0 },
    ])
    const tags = testInstance.db.all<{ bookmark_id: string; tag: string }>(
      sql`SELECT bookmark_id, tag FROM bookmark_tags WHERE user_id = ${PETE} ORDER BY bookmark_id`,
    )
    expect(tags).toEqual([
      { bookmark_id: 'pasta', tag: 'food-youll-cook' },
      { bookmark_id: 'steak', tag: 'food-youll-cook' },
    ])
    // Not public.
    expect(testInstance.db.select().from(schema.tagShares).all()).toEqual([])

    const queue = await import('@/app/api/channels/group/[slug]/route')
    const q = await queue.GET(json('/api/channels/group/food-x1', 'GET'), {
      params: Promise.resolve({ slug: 'food-x1' }),
    })
    expect((await q.json()).kept).toEqual({
      tag: 'food-youll-cook',
      url: '/t/pete/food-youll-cook',
    })

    viewer = ANA
    const other = await queue.GET(json('/api/channels/group/food-x1', 'GET'), {
      params: Promise.resolve({ slug: 'food-x1' }),
    })
    expect((await other.json()).kept).toBeNull()
  })

  it("follows the keeper's Just for me by default for new copies", async () => {
    testInstance.db
      .insert(schema.userPreferences)
      .values({ userId: PETE, key: 'save.privateDefault', value: 'true' })
      .run()
    viewer = PETE
    const { POST } = await import('@/app/api/channels/group/[slug]/keep/route')
    const res = await POST(json('/api/channels/group/food-x1/keep', 'POST'), {
      params: Promise.resolve({ slug: 'food-x1' }),
    })
    expect(res.status).toBe(200)
    const mine = testInstance.db.all<{ id: string; is_private: number }>(
      sql`SELECT id, is_private FROM bookmarks WHERE user_id = ${PETE} AND source = 'channel_keep'`,
    )
    expect(mine).toEqual([{ id: 'steak', is_private: 1 }])
  })

  it('skips posts already at five tags, and 404s an unknown channel', async () => {
    for (const t of ['a', 'b', 'c', 'd', 'e']) {
      testInstance.db
        .insert(schema.bookmarkTags)
        .values({ userId: PETE, platform: 'twitter', bookmarkId: 'pasta', tag: t })
        .run()
    }
    viewer = PETE
    const { POST } = await import('@/app/api/channels/group/[slug]/keep/route')
    const res = await POST(json('/api/channels/group/food-x1/keep', 'POST'), {
      params: Promise.resolve({ slug: 'food-x1' }),
    })
    expect((await res.json()).added).toBe(1)
    const missing = await POST(json('/api/channels/group/nope/keep', 'POST'), {
      params: Promise.resolve({ slug: 'nope' }),
    })
    expect(missing.status).toBe(404)
  })

  it('works from the phone, and the phone queue says kept', async () => {
    const key = createAccessKey(PETE, 'Phone', 'phone')!.key
    const auth = { authorization: `Bearer ${key}` }
    const { POST } = await import('@/app/api/app/channels/[kind]/[slug]/keep/route')
    const res = await POST(json('/api/app/channels/group/food-x1/keep', 'POST', undefined, auth))
    expect(await res.json()).toMatchObject({ tag: 'food-youll-cook', added: 2 })
    const friend = await POST(json('/api/app/channels/friend/ana/keep', 'POST', undefined, auth))
    expect(friend.status).toBe(404)
    const { GET } = await import('@/app/api/app/channels/[kind]/[slug]/route')
    const q = await GET(json('/api/app/channels/group/food-x1', 'GET', undefined, auth), {
      params: Promise.resolve({ kind: 'group', slug: 'food-x1' }),
    })
    expect((await q.json()).kept).toEqual({
      tag: 'food-youll-cook',
      url: '/t/pete/food-youll-cook',
    })
  })

  it('leaving preserves pre-existing same-name tags and saves from another kept channel', async () => {
    viewer = PETE
    testInstance.db
      .insert(schema.bookmarkTags)
      .values({
        userId: PETE,
        platform: 'twitter',
        bookmarkId: 'pasta',
        tag: 'food-youll-cook',
      })
      .run()
    save(PETE, 'other-keep', 1, { source: 'channel_keep' })
    testInstance.db
      .insert(schema.bookmarkTags)
      .values({
        userId: PETE,
        platform: 'twitter',
        bookmarkId: 'other-keep',
        tag: 'food-youll-cook',
      })
      .run()
    const auth = { authorization: `Bearer ${createAccessKey(PETE, 'Phone', 'phone')!.key}` }
    const route = await import('@/app/api/app/channels/[kind]/[slug]/keep/route')
    await route.POST(json('/api/app/channels/group/food-x1/keep', 'POST', undefined, auth))
    const left = await route.DELETE(
      json('/api/app/channels/group/food-x1/keep', 'DELETE', undefined, auth),
    )
    expect(await left.json()).toEqual({ removed: 1 })
    expect(
      testInstance.db
        .select()
        .from(schema.bookmarkTags)
        .all()
        .filter((r) => r.userId === PETE)
        .map((r) => r.bookmarkId)
        .sort(),
    ).toEqual(['other-keep', 'pasta'])
    expect(
      testInstance.db
        .select()
        .from(schema.bookmarks)
        .all()
        .some((r) => r.userId === PETE && r.id === 'other-keep'),
    ).toBe(true)
  })

  it('leaves the original kept tag after a group channel is renamed', async () => {
    const auth = { authorization: `Bearer ${createAccessKey(PETE, 'Phone', 'phone')!.key}` }
    const route = await import('@/app/api/app/channels/[kind]/[slug]/keep/route')
    await route.POST(json('/api/app/channels/group/food-x1/keep', 'POST', undefined, auth))
    testInstance.db.run(
      sql`UPDATE group_channels SET name = 'A different name' WHERE slug = 'food-x1'`,
    )
    const left = await route.DELETE(
      json('/api/app/channels/group/food-x1/keep', 'DELETE', undefined, auth),
    )
    expect(await left.json()).toEqual({ removed: 1 })
    expect(
      testInstance.db
        .select()
        .from(schema.bookmarkTags)
        .all()
        .filter((r) => r.userId === PETE),
    ).toEqual([])
  })

  it('keeps explicit repeat saves and re-added tags when leaving', async () => {
    const auth = { authorization: `Bearer ${createAccessKey(PETE, 'Phone', 'phone')!.key}` }
    const route = await import('@/app/api/app/channels/[kind]/[slug]/keep/route')
    await route.POST(json('/api/app/channels/group/food-x1/keep', 'POST', undefined, auth))
    const { applyRepeatSave } = await import('@/lib/bookmarks/privacy')
    applyRepeatSave({ userId: PETE, platform: 'twitter', id: 'steak' }, {})
    testInstance.db.run(
      sql`UPDATE bookmark_tags SET created_at = '2099-01-01T00:00:00.000Z' WHERE user_id = ${PETE} AND bookmark_id = 'pasta'`,
    )
    const left = await route.DELETE(
      json('/api/app/channels/group/food-x1/keep', 'DELETE', undefined, auth),
    )
    expect(await left.json()).toEqual({ removed: 0 })
    expect(
      testInstance.db
        .select()
        .from(schema.bookmarks)
        .all()
        .filter((r) => r.userId === PETE)
        .map((r) => r.id)
        .sort(),
    ).toEqual(['pasta', 'steak'])
    expect(
      testInstance.db
        .select()
        .from(schema.bookmarkTags)
        .all()
        .filter((r) => r.userId === PETE)
        .map((r) => r.bookmarkId),
    ).toEqual(['pasta'])
  })

  it('leaves even after the generated channel disappears and serializes duplicate keeps', async () => {
    const auth = { authorization: `Bearer ${createAccessKey(PETE, 'Phone', 'phone')!.key}` }
    const route = await import('@/app/api/app/channels/[kind]/[slug]/keep/route')
    const responses = await Promise.all([
      route.POST(json('/api/app/channels/group/food-x1/keep', 'POST', undefined, auth)),
      route.POST(json('/api/app/channels/group/food-x1/keep', 'POST', undefined, auth)),
    ])
    expect((await Promise.all(responses.map((r) => r.json()))).map((r) => r.added).sort()).toEqual([
      0, 2,
    ])
    testInstance.db.run(sql`DELETE FROM group_channels WHERE slug = 'food-x1'`)
    const left = await route.DELETE(
      json('/api/app/channels/group/food-x1/keep', 'DELETE', undefined, auth),
    )
    expect(await left.json()).toEqual({ removed: 1 })
    expect(
      testInstance.db
        .select()
        .from(schema.bookmarkTags)
        .all()
        .filter((r) => r.userId === PETE),
    ).toEqual([])
  })

  it('does not guess ownership of a channel kept before provenance was recorded', async () => {
    testInstance.db
      .insert(schema.bookmarkTags)
      .values({ userId: PETE, platform: 'twitter', bookmarkId: 'pasta', tag: 'food-youll-cook' })
      .run()
    const auth = { authorization: `Bearer ${createAccessKey(PETE, 'Phone', 'phone')!.key}` }
    const route = await import('@/app/api/app/channels/[kind]/[slug]/keep/route')
    const left = await route.DELETE(
      json('/api/app/channels/group/food-x1/keep', 'DELETE', undefined, auth),
    )
    expect(left.status).toBe(404)
    expect(
      testInstance.db
        .select()
        .from(schema.bookmarkTags)
        .all()
        .some((r) => r.userId === PETE && r.bookmarkId === 'pasta'),
    ).toBe(true)
  })

  it('leaves from the phone: the channel goes, with only the saves the keep added', async () => {
    const key = createAccessKey(PETE, 'Phone', 'phone')!.key
    const auth = { authorization: `Bearer ${key}` }
    const route = await import('@/app/api/app/channels/[kind]/[slug]/keep/route')
    await route.POST(json('/api/app/channels/group/food-x1/keep', 'POST', undefined, auth))
    const left = await route.DELETE(
      json('/api/app/channels/group/food-x1/keep', 'DELETE', undefined, auth),
    )
    expect(left.status).toBe(200)
    expect(await left.json()).toEqual({ removed: 1 })
    // Pete's own pasta stays; the steak the keep copied for him goes.
    const mine = testInstance.db.all<{ id: string }>(
      sql`SELECT id FROM bookmarks WHERE user_id = ${PETE} ORDER BY id`,
    )
    expect(mine).toEqual([{ id: 'pasta' }])
    expect(
      testInstance.db.all(
        sql`SELECT tag FROM bookmark_tags WHERE user_id = ${PETE} AND tag = 'food-youll-cook'`,
      ),
    ).toEqual([])
    const missing = await route.DELETE(
      json('/api/app/channels/group/nope/keep', 'DELETE', undefined, auth),
    )
    expect(missing.status).toBe(404)
  })
})

describe('one person, a personal welcome and a permanent inbox', () => {
  const platform = 'twitter'
  function clip(id: string, isPrivate = false, owner = PETE) {
    save(owner, id, 600, {
      isPrivate,
      category: 'video',
      note: 'owner-only words',
      summary: 'hidden summary',
      text: 'lob off the glass',
    })
    testInstance.db
      .insert(schema.bookmarkMedia)
      .values({
        userId: owner,
        bookmarkId: id,
        id: owner + '_' + id,
        platform,
        mediaType: 'video',
        originalUrl: 'https://example.org/signed-source',
      })
      .run()
    testInstance.db
      .insert(schema.bookmarkTags)
      .values({ userId: owner, bookmarkId: id, tag: 'surprise-party' })
      .run()
  }
  async function inbox(user: string, q = '', limit = 20, cursor: string | null = null) {
    const { blendPage } = await import('@/lib/feed/blend-db')
    return blendPage(user, 'sent', { limit, query: q, cursor })
  }
  beforeEach(() => {
    viewer = PETE
    vi.stubEnv('SESSION_SECRET', 'session-for-adhx-privacy-tests-only')
    testInstance.sqlite.prepare("UPDATE users SET role='admin' WHERE id=?").run(PETE)
  })

  it('ignores late receipts for older deliveries of the same post, including a normal view before a send', async () => {
    const { sendPost, inboxDeliveries } = await import('@/lib/sends/sends')
    const { markSeen, parseViewBody } = await import('@/lib/feed/views')
    const ref = { platform, id: 'again' }
    clip(ref.id)
    const at = Date.now() - 10000
    const body = { ...ref, to: ['ana'], note: null }
    sendPost(PETE, body, new Date(at))
    sendPost(JO, body, new Date(at + 1))
    const read = (...times: number[]) => {
      const parsed = parseViewBody({ posts: times.map((sentThrough) => ({ ...ref, sentThrough })) })
      if ('error' in parsed) throw new Error(parsed.error)
      markSeen(ANA, parsed.posts)
    }
    read(0)
    expect(inboxDeliveries(ANA)).toHaveLength(2)
    read(at)
    expect(inboxDeliveries(ANA)).toHaveLength(1)
    read(at + 1, at)
    expect(inboxDeliveries(ANA)).toHaveLength(0)
    expect((await inbox(ANA)).items[0].whyReasons.map((r) => r.at)).toEqual([at + 1, at])
    expect(parseViewBody({ posts: [{ ...ref, sentThrough: -1 }] })).toHaveProperty('error')
  })

  it('grants only the chosen person access, without turning them into a saver or revealing owner metadata', async () => {
    const { mayPlayPrivate, ownsSave, validFileToken } = await import('@/lib/keep/file-access')
    const { loadSearchItems } = await import('@/lib/semantic/items')
    const { keysToHits } = await import('@/lib/channels/channels')
    const { inboxDeliveries, inboxSnapshot } = await import('@/lib/sends/sends')
    const { GET } = await import('@/app/api/posts/send/route')
    clip('safe', true)
    testInstance.db
      .insert(schema.bookmarkMedia)
      .values({
        userId: PETE,
        bookmarkId: 'safe',
        id: PETE + '_another',
        platform,
        mediaType: 'video',
        originalUrl: 'https://example.org/signed-source-2',
        previewUrl: 'https://example.org/signed-source-poster',
      })
      .run()
    const req = { platform, id: 'safe', to: ['ana'], direct: true, note: 'try this on Sunday' }
    const options = await (
      await GET(json('/api/posts/send?platform=twitter&id=safe&direct=1', 'GET'))
    ).json()
    expect(options).toMatchObject({ sendable: true, privateSend: true })
    expect(options.people.map((p: { username: string }) => p.username)).not.toContain('mum')
    expect((await send({ ...req, to: ['ana', 'jo'] })).status).toBe(400)
    expect((await send({ ...req, to: ['mum'] })).body.sent).toEqual([])
    expect((await send({ ...req, to: ['pete'] })).body.sent).toEqual([])
    expect((await send(req)).body.sent).toEqual(['ana'])
    expect((await send(req)).body.skipped[0].reason).toBe('sent')
    expect(inboxDeliveries(ANA)).toHaveLength(1)
    const before = inboxSnapshot(ANA).inboxVersion
    const other = inboxSnapshot(JO)
    expect(inboxDeliveries(JO)).toEqual([])
    expect(mayPlayPrivate(ANA, platform, 'safe')).toBe(true)
    expect(mayPlayPrivate(JO, platform, 'safe')).toBe(false)
    expect(mayPlayPrivate(ANA, 'instagram', 'safe')).toBe(false)
    expect(ownsSave(ANA, platform, 'safe')).toBe(false)
    expect(await loadSearchItems(keysToHits(['twitter:safe']), ANA)).toEqual([])
    viewer = ANA
    expect((await send({ ...req, to: ['jo'] })).status).toBe(404)
    const items = await newFeed()
    expect(items[0]).toMatchObject({
      id: 'safe',
      directOnly: true,
      savers: [],
      tags: [],
      whyReasons: [{ kind: 'sent', username: 'pete', direct: true, note: req.note }],
    })
    expect(JSON.stringify(items)).not.toMatch(
      /owner-only|surprise-party|signed-source|u_pete|hidden summary/,
    )
    expect(items[0].media?.[1].thumbnailUrl).toMatch(/^\/api\/files\/twitter\/safe\/poster\?/)
    const phone = createAccessKey(ANA, 'test', 'phone')!
    const { GET: phoneFeed } = await import('@/app/api/app/feed/route')
    const fromPhone = await phoneFeed(
      json('/api/app/feed?mode=sent&q=sunday', 'GET', undefined, {
        authorization: 'Bearer ' + phone.key,
      }),
    )
    const card = (await fromPhone.json()).items[0]
    expect(card).toMatchObject({ directOnly: true, id: 'safe', savers: [] })
    expect(card.media[1].posterUrl).toContain('/api/files/twitter/safe/poster?')
    expect(JSON.stringify(card)).not.toContain('signed-source')
    const token = new URL(card.media[0].url, BASE).searchParams.get('k')
    expect(validFileToken(platform, 'safe', token)).toBe(true)
    const { markSeen } = await import('@/lib/feed/views')
    markSeen(ANA, [req])
    expect(await newFeed()).toEqual([])
    expect(inboxDeliveries(ANA)).toEqual([])
    expect(inboxSnapshot(ANA).inboxVersion).toBe(before)
    for (const query of ['@pete', 'sunday', 'GLASS'])
      expect((await inbox(ANA, query)).total).toBe(1)
    for (const query of ['owner-only', 'surprise', 'signed-source'])
      expect((await inbox(ANA, query)).total).toBe(0)
    expect((await inbox(BEN)).total).toBe(0)
    viewer = PETE
    expect((await send({ ...req, revoke: true })).body.sent).toEqual(['ana'])
    expect(inboxSnapshot(ANA)).toEqual({ inbox: [], inboxVersion: before + 1 })
    expect(inboxSnapshot(JO)).toEqual(other)
    expect(validFileToken(platform, 'safe', token)).toBe(false)
    expect(mayPlayPrivate(ANA, platform, 'safe')).toBe(false)
    expect((await inbox(ANA)).total).toBe(0)
    const { onAPost } = await import('@/lib/people/on-a-post')
    clip('safe', false, JO)
    markSeen(ANA, [req])
    markSeen(BEN, [{ ...req, privateView: true }]) // offline receipt after withdrawal
    markSeen(JO, [req])
    expect(onAPost(PETE, platform, 'safe')?.watched.map((w) => w.username)).toEqual(['jo'])
  })

  it('does not restore private access after deleting and saving again, and rechecks bans and moderation', async () => {
    const { mayPlayPrivate } = await import('@/lib/keep/file-access')
    clip('removed', true)
    const req = { platform, id: 'removed', to: ['ana'], direct: true }
    await send(req)
    const sqlite = testInstance.sqlite
    sqlite.prepare("UPDATE users SET approval='pending' WHERE id=?").run(PETE)
    expect((await inbox(ANA)).total).toBe(0)
    sqlite.prepare("UPDATE users SET approval='approved' WHERE id=?").run(PETE)
    sqlite
      .prepare("INSERT INTO user_bans(user_id,created_at,created_by) VALUES (?,datetime('now'),?)")
      .run(PETE, JO)
    expect(mayPlayPrivate(ANA, platform, 'removed')).toBe(false)
    sqlite.prepare('DELETE FROM user_bans WHERE user_id=?').run(PETE)
    sqlite
      .prepare(
        "INSERT INTO moderated_posts(platform,bookmark_id,hidden,created_at,created_by) VALUES ('twitter','removed',1,datetime('now'),?)",
      )
      .run(PETE)
    expect((await inbox(ANA)).total).toBe(0)
    sqlite.prepare('DELETE FROM moderated_posts').run()
    expect(mayPlayPrivate(ANA, platform, 'removed')).toBe(true)
    sqlite.prepare('DELETE FROM bookmarks WHERE user_id=? AND id=?').run(PETE, 'removed')
    save(PETE, 'removed', 2, { isPrivate: true })
    expect(mayPlayPrivate(ANA, platform, 'removed')).toBe(false)
    expect((await inbox(ANA)).total).toBe(0)
  })

  it('paginates by post, retains each personal message and searches beyond the first page', async () => {
    for (let i = 0; i < 5; i++) {
      save(PETE, 'p' + i, 10)
      await send({ platform, id: 'p' + i, to: ['ana'], note: 'words' + i })
    }
    viewer = JO
    await send({ platform, id: 'p3', to: ['ana'], note: 'another sender' })
    const page = await inbox(ANA, '', 2)
    const page2 = await inbox(ANA, '', 2, page.nextCursor)
    const last = await inbox(ANA, '', 2, page2.nextCursor)
    expect(page.total).toBe(5)
    expect(last.nextCursor).toBeNull()
    expect(new Set([...page.items, ...page2.items, ...last.items].map((p) => p.id)).size).toBe(5)
    expect((await inbox(ANA, 'words0')).items[0].id).toBe('p0')
    const reasons = (await inbox(ANA, 'another')).items[0].whyReasons
    expect(reasons.map((r) => r.note).sort()).toEqual(['another sender', 'words3'])
    expect(reasons.every((r) => r.at && r.username)).toBe(true)
  })

  it('continues Sent to me past a withdrawn page boundary even with tied send times', async () => {
    const { sendPost } = await import('@/lib/sends/sends')
    const { blendPage } = await import('@/lib/feed/blend-db')
    const { parseBlendQuery } = await import('@/lib/feed/blend')
    const at = Date.now() - 30_000
    const ids = ['alpha', 'b'.repeat(128), 'charlie', 'delta', 'echo']
    const intent = (id: string) => ({ platform, id, to: ['ana'], direct: true, note: 'visit' })
    for (const id of ids) {
      clip(id, true)
      sendPost(PETE, intent(id), new Date(at))
    }
    const first = await blendPage(ANA, 'sent', { limit: 2, query: 'visit', now: at + 10 })
    expect(first.items.map((p) => p.id)).toEqual(ids.slice(0, 2))
    const cursor = first.nextCursor!
    expect(parseBlendQuery(new URLSearchParams({ mode: 'sent', cursor }))).toMatchObject({
      mode: 'sent',
      cursor,
    })
    sendPost(PETE, { ...intent(ids[1]), revoke: true }, new Date(at + 20))
    clip('later', true)
    sendPost(PETE, intent('later'), new Date(at + 30))
    const second = await inbox(ANA, 'visit', 2, cursor)
    expect(second.items.map((p) => p.id)).toEqual(['charlie', 'delta'])
    expect(second.total).toBe(4)
    expect(second.caughtUp).toBe(false)
    expect((await inbox(BEN, 'visit', 2, cursor)).items).toEqual([])
    viewer = ANA
    const { GET: webFeed } = await import('@/app/api/feed/blend/route')
    const { GET: phoneFeed } = await import('@/app/api/app/feed/route')
    const phone = createAccessKey(ANA, 'test', 'phone')!
    const params = new URLSearchParams({ mode: 'sent', q: 'visit', limit: '2', cursor })
    const web = await webFeed(json('/api/feed/blend?' + params, 'GET'))
    const fromApp = await phoneFeed(
      json('/api/app/feed?' + params, 'GET', undefined, {
        authorization: 'Bearer ' + phone.key,
      }),
    )
    for (const response of [web, fromApp]) {
      expect(response.status).toBe(200)
      const data = await response.json()
      expect(data.items.map((p: { id: string }) => p.id)).toEqual(['charlie', 'delta'])
      expect(data.nextCursor).toBe(second.nextCursor)
    }
    const last = await inbox(ANA, 'visit', 2, second.nextCursor)
    expect(last.items.map((p) => p.id)).toEqual(['echo'])
    expect(last.nextCursor).toBeNull()
    expect(last.caughtUp).toBe(true)
    expect((await inbox(ANA, 'visit', 1)).items[0].id).toBe('later')
  })

  it('sends up to three shared clips in the chosen order on admission and never puts them on a public invite', async () => {
    const { createInvite, redeemInvite, readInvite } = await import('@/lib/auth/invites')
    const { welcomeOptions } = await import('@/lib/sends/welcome')
    const { blendPage } = await import('@/lib/feed/blend-db')
    const picks = ['three', 'one', 'two'].map((id) => ({ id, platform, note: 'only to you ' + id }))
    for (const p of picks) clip(p.id)
    clip('other', false, BEN)
    clip('private', true)
    clip('gone')
    testInstance.db
      .insert(schema.keepJobs)
      .values({
        platform,
        postId: 'gone',
        status: 'unavailable',
        updatedAt: new Date().toISOString(),
      })
      .run()
    save(PETE, 'justtext', 1)
    expect(welcomeOptions(PETE, 'glass')).toHaveLength(3)
    for (const bad of [
      [...picks, picks[0]],
      [picks[0], picks[0]],
      [{ id: 'private', platform }],
      [{ id: 'justtext', platform }],
      [{ id: 'gone', platform }],
      [{ id: 'other', platform }],
      [null],
      { id: 'one' },
    ]) {
      expect(createInvite(PETE, { picks: bad })).toEqual({ ok: false, reason: 'bad_picks' })
    }
    testInstance.sqlite.prepare("DELETE FROM bookmarks WHERE id='gone' AND user_id=?").run(PETE)
    const made = createInvite(PETE, { picks })
    if (!made.ok) throw Error('no invite')
    expect(JSON.stringify(readInvite(made.token))).not.toMatch(
      /only to you|welcome_picks|welcomePicks|three/,
    )
    const join = redeemInvite(made.token, 'newbee')
    if (!join.ok) throw Error('no member')
    const home = await blendPage(join.userId, 'lineup', { limit: 10 })
    expect(home.items.map((p) => p.id)).toEqual(['three', 'one', 'two', 'other'])
    expect(home.items.map((p) => p.whyReasons[0].welcome)).toEqual([1, 2, 3, undefined])
    expect(home.items[0].whyReasons[0].note).toBe('only to you three')
    expect(home.items[0].savers?.[0]?.note).not.toBe('only to you three')
    expect((await inbox(join.userId)).total).toBe(3)
    testInstance.sqlite
      .prepare("UPDATE bookmarks SET is_private=1 WHERE user_id=? AND id='two'")
      .run(PETE)
    expect((await inbox(join.userId)).total).toBe(2)
  })

  it('holds group picks until approval, skips withdrawn clips and supports individual replacements', async () => {
    const { createInvite, redeemInvite } = await import('@/lib/auth/invites')
    const { answerJoinRequest } = await import('@/lib/people/view')
    for (const id of ['oldclip', 'stillhere', 'newclip']) clip(id)
    const made = createInvite(PETE, {
      group: true,
      picks: ['oldclip', 'stillhere'].map((id) => ({ platform, id, note: 'group welcome' })),
    })
    if (!made.ok) throw Error('no invite')
    for (const [i, username] of ['first', 'second', 'third', 'fourth'].entries()) {
      const join = redeemInvite(made.token, username)
      if (!join.ok) throw Error('no member')
      const request = testInstance.sqlite
        .prepare('SELECT id FROM invites WHERE used_by=?')
        .get(join.userId) as { id: string }
      expect((await inbox(join.userId)).total).toBe(0)
      testInstance.sqlite
        .prepare("UPDATE bookmarks SET is_private=1 WHERE user_id=? AND id='oldclip'")
        .run(PETE)
      expect(
        (
          await answerJoinRequest(PETE, request.id, {
            decision: 'approve',
            picks: [{ platform, id: 'oldclip' }],
          })
        ).status,
      ).toBe(400)
      const decision = i === 3 ? 'decline' : 'approve'
      const picks =
        i === 1 ? [{ platform, id: 'newclip', note: 'just for you' }] : i === 2 ? [] : undefined
      expect((await answerJoinRequest(PETE, request.id, { decision, picks })).status).toBe(200)
      expect((await inbox(join.userId)).items.map((p) => p.id)).toEqual(
        i === 0 ? ['stillhere'] : i === 1 ? ['newclip'] : [],
      )
    }
  })

  it('builds a finite seven-day mix, strictly from other shared saves, with unseen and different people first', async () => {
    const { blendPage } = await import('@/lib/feed/blend-db')
    const { markSeen } = await import('@/lib/feed/views')
    for (let i = 0; i < 10; i++) save(PETE, 'clip' + i, i + 1)
    save(BEN, 'ben', 155)
    save(JO, 'watched', 1)
    markSeen(ANA, [{ id: 'watched', platform }])
    save(ANA, 'myown', 0)
    save(PETE, 'too-old', 170)
    save(MUM, 'banned', 1)
    save(PETE, 'secret', 1, { isPrivate: true })
    await send({ platform, id: 'secret', to: ['ana'], direct: true })
    const week = await blendPage(ANA, 'weekly', { limit: 20 })
    expect(week.total).toBe(7)
    expect(week.nextCursor).toBeNull()
    expect(week.items.slice(0, 2).map((p) => p.id)).toContain('ben')
    expect(week.items.every((p) => p.id.startsWith('clip') || p.id === 'ben')).toBe(true)
    expect(
      (await blendPage(ANA, 'weekly', { limit: 7, now: Date.now() + 8 * 24 * H })).items,
    ).toEqual([])
  })
})
