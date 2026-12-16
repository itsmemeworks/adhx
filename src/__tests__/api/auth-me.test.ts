import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import * as schema from '@/lib/db/schema'
import { createTestDb, type TestDbInstance } from './setup'

/**
 * API Route Tests: /api/auth/me
 *
 * The account-aware read of auth state: unauthenticated shape, X-only user,
 * email-only user, and a user with both identities linked.
 */

let testInstance: TestDbInstance
let mockSession: { userId: string; username: string } | null = null

vi.mock('@/lib/db', () => ({
  get db() {
    return testInstance.db
  },
}))

vi.mock('@/lib/auth/session', () => ({
  getCurrentUserId: vi.fn(() => {
    if (!mockSession?.userId) return Promise.resolve(null)
    const banned = testInstance.sqlite
      .prepare('SELECT user_id FROM user_bans WHERE user_id = ?')
      .get(mockSession.userId)
    return Promise.resolve(banned ? null : mockSession.userId)
  }),
  renewSessionCookie: vi.fn(() => Promise.resolve(false)),
}))

describe('API: /api/auth/me', () => {
  beforeEach(() => {
    testInstance = createTestDb()
    mockSession = null
  })

  afterEach(() => {
    testInstance.close()
  })

  it('returns the unauthenticated shape when there is no session', async () => {
    const { GET } = await import('@/app/api/auth/me/route')
    const response = await GET()
    expect(response.status).toBe(200)
    const data = await response.json()
    expect(data).toEqual({
      authenticated: false,
      user: null,
      identities: { x: null, email: null },
      xConnected: false,
      isAdmin: false,
    })
  })

  it('reports an X-only user with xConnected: true', async () => {
    await testInstance.db.insert(schema.users).values({
      id: 'x-user-1',
      username: 'xuser',
      displayName: 'X User',
      avatarUrl: 'https://example.com/avatar.jpg',
      usernameChosen: true,
    })
    await testInstance.db.insert(schema.userIdentities).values({
      provider: 'x',
      providerId: 'x-user-1',
      userId: 'x-user-1',
    })
    await testInstance.db.insert(schema.oauthTokens).values({
      userId: 'x-user-1',
      username: 'xuser',
      accessToken: 'a',
      refreshToken: 'r',
      expiresAt: Math.floor(Date.now() / 1000) + 3600,
    })
    mockSession = { userId: 'x-user-1', username: 'xuser' }

    const { GET } = await import('@/app/api/auth/me/route')
    const response = await GET()
    const data = await response.json()

    expect(data.authenticated).toBe(true)
    expect(data.user).toEqual({
      id: 'x-user-1',
      username: 'xuser',
      displayName: 'X User',
      avatarUrl: 'https://example.com/avatar.jpg',
      avatarSource: 'x',
      usernameChosen: true,
      usernameChangeCount: 0,
      privateDefault: false,
    })
    expect(data.identities.x).toEqual({
      providerId: 'x-user-1',
      username: 'xuser',
      avatarUrl: 'https://example.com/avatar.jpg',
    })
    expect(data.identities.email).toBeNull()
    expect(data.xConnected).toBe(true)
    expect(data.isAdmin).toBe(false)
  })

  it('reports an email-only user with xConnected: false', async () => {
    await testInstance.db.insert(schema.users).values({
      id: 'u_abc123',
      username: 'reader',
      email: 'reader@example.com',
    })
    await testInstance.db.insert(schema.userIdentities).values({
      provider: 'email',
      providerId: 'reader@example.com',
      userId: 'u_abc123',
    })
    mockSession = { userId: 'u_abc123', username: 'reader' }

    const { GET } = await import('@/app/api/auth/me/route')
    const response = await GET()
    const data = await response.json()

    expect(data.authenticated).toBe(true)
    expect(data.user.id).toBe('u_abc123')
    expect(data.identities.x).toBeNull()
    expect(data.identities.email).toEqual({ email: 'reader@example.com' })
    expect(data.xConnected).toBe(false)
    expect(data.isAdmin).toBe(false)
  })

  it('reports both identities for a user who linked email + X', async () => {
    await testInstance.db.insert(schema.users).values({
      id: 'u_both1',
      username: 'bothuser',
      email: 'both@example.com',
    })
    await testInstance.db.insert(schema.userIdentities).values([
      { provider: 'email', providerId: 'both@example.com', userId: 'u_both1' },
      { provider: 'x', providerId: 'x-999', userId: 'u_both1' },
    ])
    await testInstance.db.insert(schema.oauthTokens).values({
      userId: 'u_both1',
      username: 'xhandle',
      accessToken: 'a',
      refreshToken: 'r',
      expiresAt: Math.floor(Date.now() / 1000) + 3600,
    })
    mockSession = { userId: 'u_both1', username: 'bothuser' }

    const { GET } = await import('@/app/api/auth/me/route')
    const response = await GET()
    const data = await response.json()

    expect(data.authenticated).toBe(true)
    expect(data.identities.x).toEqual({ providerId: 'x-999', username: 'xhandle', avatarUrl: null })
    expect(data.identities.email).toEqual({ email: 'both@example.com' })
    expect(data.xConnected).toBe(true)
  })

  it('keeps a stale deleted-account session signed out without recreating the user', async () => {
    mockSession = { userId: 'deleted-user', username: 'former-user' }

    const { GET } = await import('@/app/api/auth/me/route')
    const response = await GET()
    const data = await response.json()

    expect(data.authenticated).toBe(false)
    expect(data.user).toBeNull()

    const rows = await testInstance.db.select().from(schema.users)
    expect(rows).toHaveLength(0)
    expect(data.isAdmin).toBe(false)
  })

  it('sets isAdmin from the immutable account role', async () => {
    await testInstance.db.insert(schema.users).values({
      id: 'admin-1',
      username: 'xuser',
      role: 'admin',
    })
    mockSession = { userId: 'admin-1', username: 'xuser' }
    const { GET } = await import('@/app/api/auth/me/route')
    const data = await (await GET()).json()
    expect(data.isAdmin).toBe(true)
  })

  it('tells admins how many sign-in links are waiting, and nobody else', async () => {
    vi.stubEnv('EMAIL_LINKS_TO_ADMIN', '1')
    await testInstance.db.insert(schema.users).values([
      { id: 'admin-1', username: 'owner', role: 'admin' },
      { id: 'friend-1', username: 'sam' },
      { id: 'waiting-1', username: 'lee', approval: 'pending' },
      {
        id: 'snoozed-1',
        username: 'matt',
        approval: 'pending',
        approvalSnoozedUntil: Date.now() + 60_000,
      },
    ])
    await testInstance.db.insert(schema.userIdentities).values([
      { userId: 'waiting-1', provider: 'invite', providerId: 'inv_first' },
      { userId: 'snoozed-1', provider: 'invite', providerId: 'inv_later' },
    ])
    const later = Date.now() + 10 * 60_000
    const hold = async (tokenHash: string, email: string, usedAt: string | null) => {
      await testInstance.db
        .insert(schema.loginTokens)
        .values({ tokenHash, email, intent: 'signin', expiresAt: later, usedAt })
      await testInstance.db.insert(schema.adminSignInLinks).values({
        tokenHash,
        email,
        url: `http://localhost:3000/api/auth/email/callback?token=${tokenHash}`,
        intent: 'signin',
        createdAt: new Date().toISOString(),
        expiresAt: later,
      })
    }
    await hold('t1', 'ana@friends.example', null)
    await hold('t2', 'ben@friends.example', null)
    await hold('t3', 'used@friends.example', new Date().toISOString())
    const { GET } = await import('@/app/api/auth/me/route')

    mockSession = { userId: 'admin-1', username: 'owner' }
    expect(await (await GET()).json()).toMatchObject({ waitingSignIns: 2, waitingJoins: 1 })

    mockSession = { userId: 'friend-1', username: 'sam' }
    const friend = await (await GET()).json()
    expect(friend.waitingSignIns).toBeUndefined()
    expect(friend.waitingJoins).toBeUndefined()

    vi.stubEnv('EMAIL_LINKS_TO_ADMIN', '')
    mockSession = { userId: 'admin-1', username: 'owner' }
    expect((await (await GET()).json()).waitingSignIns).toBeUndefined()
    vi.unstubAllEnvs()
  })

  it('returns the signed-out shape for a banned session', async () => {
    await testInstance.db.insert(schema.users).values({
      id: 'banned-1',
      username: 'spammer',
    })
    await testInstance.db.insert(schema.userBans).values({
      userId: 'banned-1',
      reason: 'spam',
      createdAt: new Date().toISOString(),
      createdBy: 'admin-1',
    })
    mockSession = { userId: 'banned-1', username: 'spammer' }
    const { GET } = await import('@/app/api/auth/me/route')
    const data = await (await GET()).json()
    expect(data.authenticated).toBe(false)
    expect(data.isAdmin).toBe(false)
  })
})
