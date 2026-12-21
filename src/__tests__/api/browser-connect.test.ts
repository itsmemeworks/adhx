import { createHash, randomBytes } from 'node:crypto'
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { eq } from 'drizzle-orm'
import * as schema from '@/lib/db/schema'
import { createTestDb, type TestDbInstance } from './setup'
import { GET as consent, POST as grant } from '@/app/api/app/connect/route'
import { POST as redeem } from '@/app/api/app/connect/exchange/route'
import { GET as receipt, POST as save } from '@/app/api/share/queue/route'
import { GET as me, DELETE as disconnect } from '@/app/api/app/me/route'
import { createPairCode, redeemPairCode } from '@/lib/auth/phone-pairing'

let test: TestDbInstance
let user: string | null
vi.mock('@/lib/db', () => ({
  get db() {
    return test.db
  },
  runInTransaction<R>(fn: () => R): R {
    return test.sqlite.transaction(fn)()
  },
}))
vi.mock('@/lib/auth/session', () => ({ getCurrentUserId: async () => user }))
vi.mock('@/lib/sentry', () => ({ metrics: {}, captureException: vi.fn() }))
const base = 'https://example.test'
const path = base + '/api/app/connect'
const verifier = randomBytes(32).toString('base64url')
const state = randomBytes(32).toString('base64url')
const entrance = randomBytes(32).toString('base64url')
const args = {
  client: 'ios',
  state,
  challenge: createHash('sha256').update(verifier).digest('base64url'),
}
const query = new URLSearchParams(args)
const through = { 'x-adhx-entrance': entrance }
beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_APP_URL', base)
  test = createTestDb()
  user = 'member'
  test.db
    .insert(schema.users)
    .values([
      { id: user, username: 'mira' },
      { id: 'second', username: 'alex' },
      { id: 'owner', username: 'owner', role: 'admin' },
      { id: 'waiting', username: 'waiting', approval: 'pending' },
    ])
    .run()
})
afterEach(() => {
  test.close()
  vi.unstubAllEnvs()
  vi.useRealTimers()
})
const open = () => consent(new NextRequest(path + '?' + query, { headers: through }))
const form = (url: string, body: Record<string, string>, extra: Record<string, string> = {}) =>
  new NextRequest(url, {
    method: 'POST',
    headers: { origin: base, ...through, ...extra },
    body: new URLSearchParams(body),
  })
const approve = (proof: string, extra?: Record<string, string>) =>
  grant(form(path, { ...args, proof }, extra))
const proof = async () => {
  const res = await open()
  expect(res.status).toBe(200)
  const html = await res.text()
  expect(html).toContain('Continue as @mira')
  expect(html).not.toContain('<script')
  return html.match(/name="proof" value="([^"]+)"/)![1]
}
async function issue() {
  const response = await approve(await proof())
  expect(response.status).toBe(303)
  const location = response.headers.get('location')!
  expect(location).toMatch(/^com\.adhx\.share:\/\/connected\?code=[\w-]{43}&state=/)
  expect(location).not.toContain('adhx_')
  const params = new URL(location).searchParams
  expect(params.get('state')).toBe(state)
  return params.get('code')!
}
const spend = (
  code: string,
  change: Record<string, string> = {},
  extra: Record<string, string> = {},
) =>
  redeem(
    new NextRequest(path + '/exchange', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...through, ...extra },
      body: JSON.stringify({ code, state, verifier, client: 'ios', ...change }),
    }),
  )

describe('Connect this phone', () => {
  it('never spends a GET, binds the approval to the original account, rejects a foreign form and admin at a gateway', async () => {
    const token = await proof()
    expect(test.db.select().from(schema.appPairCodes).all()).toEqual([])
    expect((await approve(token, { origin: 'https://other.test' })).status).toBe(403)
    expect((await approve(token, { 'sec-fetch-site': 'cross-site' })).status).toBe(403)
    expect((await approve(token, { 'x-adhx-entrance': state })).status).toBe(403)
    user = 'second'
    expect((await approve(token)).status).toBe(403)
    for (user of ['owner', 'waiting', null]) {
      expect((await open()).status).toBe(403)
    }
    user = 'member'
    expect(
      (await consent(new NextRequest(path + '?' + query + '&redirect_uri=https://other.test')))
        .status,
    ).toBe(403)
    expect(test.db.select().from(schema.appPairCodes).all()).toHaveLength(0)
  })
  it('keeps a pending QR, checks the client, state, S256 proof and entrance, then redeems only once', async () => {
    const qr = createPairCode('member')
    const code = await issue()
    expect(JSON.stringify(test.db.select().from(schema.appPairCodes).all())).not.toContain(code)
    expect(redeemPairCode(qr.code, 'Other').ok).toBe(true)
    for (const change of [
      { verifier: state },
      { client: 'android' },
      { state: verifier },
      { verifier: args.challenge },
      { verifier: verifier.repeat(40) },
    ] as Record<string, string>[]) {
      expect((await spend(code, change)).status).toBe(400)
    }
    for (const extra of [
      { origin: base },
      { cookie: 'session=bogus' },
      { authorization: 'Bearer bogus' },
      { 'x-adhx-entrance': state },
    ] as Record<string, string>[]) {
      expect((await spend(code, {}, extra)).status).toBe(400)
    }
    const results = await Promise.all([spend(code), spend(code)])
    expect(results.map((r) => r.status).sort()).toEqual([201, 400])
    const { key, username } = await results.find((r) => r.status === 201)!.json()
    expect(username).toBe('mira')
    const req = new NextRequest(base + '/api/app/me', {
      headers: { authorization: 'Bearer ' + key },
    })
    expect((await me(req)).status).toBe(200)
    expect((await disconnect(req)).status).toBe(200)
    expect((await me(req)).status).toBe(401)
  })
  it('expires and checks that the account still belongs to an approved member', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const expired = await issue()
    vi.setSystemTime(Date.now() + 121000)
    expect((await spend(expired)).status).toBe(400)
    const changed = await issue()
    test.db
      .update(schema.users)
      .set({ approval: 'declined' })
      .where(eq(schema.users.id, 'member'))
      .run()
    expect((await spend(changed)).status).toBe(400)
    expect(test.db.select().from(schema.accessKeys).all()).toHaveLength(0)
  })
})
describe('browser share target', () => {
  const route = base + '/api/share/queue'
  const body = {
    account: 'member',
    url: 'https://x.com/test/status/42?s=6',
    audience: 'private',
    requestId: 'a'.repeat(21),
  }
  it('records once even after a lost response, never changes the first audience and scopes receipts', async () => {
    const response = await save(form(route, body))
    expect(response.status).toBe(202)
    const { id } = await response.json()
    expect(await (await save(form(route, { ...body, audience: 'friends' }))).json()).toMatchObject({
      id,
    })
    expect(test.db.select().from(schema.phoneSaveQueue).all()).toMatchObject([
      { isPrivate: true, url: 'https://x.com/test/status/42' },
    ])
    expect((await save(form(route, { ...body, url: 'https://x.com/test/status/43' }))).status).toBe(
      409,
    )
    const check = () => receipt(new NextRequest(route + '?id=' + id))
    expect((await check()).status).toBe(200)
    user = 'second'
    expect((await check()).status).toBe(404)
    expect((await save(form(route, body))).status).toBe(403)
  })
  it('retries a one-person receipt without accepting a changed recipient, message or audience', async () => {
    const choice = { ...body, audience: 'direct:alex', message: 'just us' }
    const response = await save(form(route, choice))
    expect(response.status).toBe(202)
    const { id } = await response.json()
    expect(await (await save(form(route, choice))).json()).toMatchObject({ id })
    for (const changed of [
      body,
      { ...body, audience: 'friends' },
      { ...choice, audience: 'direct:owner' },
      { ...choice, message: 'another' },
    ]) {
      expect((await save(form(route, changed))).status).toBe(409)
    }
    expect(test.db.select().from(schema.phoneSaveQueue).all()).toMatchObject([
      { isPrivate: true, recipientId: 'second', recipientMessage: 'just us', note: null },
    ])
  })
  it('refuses a foreign form, unsupported link, missing audience and unauthenticated visitor', async () => {
    expect((await save(form(route, body, { origin: 'https://elsewhere.test' }))).status).toBe(403)
    expect(
      (
        await save(
          form(route, { ...body, url: 'https://bad.example/https://x.com/test/status/42' }),
        )
      ).status,
    ).toBe(422)
    expect((await save(form(route, { ...body, audience: '' }))).status).toBe(422)
    user = null
    expect((await save(form(route, body))).status).toBe(401)
    expect(test.db.select().from(schema.phoneSaveQueue).all()).toHaveLength(0)
  })
})
