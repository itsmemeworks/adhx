import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { and, eq, gt, isNull, like, lte, or } from 'drizzle-orm'
import { db, runInTransaction } from '@/lib/db'
import { appPairCodes, users } from '@/lib/db/schema'
import { readUserBan } from '@/lib/admin/moderation'
import { appUrl } from '@/lib/routes/app-url'
import { serverSecret } from './server-secret'
import { createAccessKey } from './access-keys'

/** App-initiated sign-in. No invitation, session cookie or phone key ever goes in a URL. */
export const CALLBACK = 'com.adhx.share://connected'
export const proofString = (s: unknown): s is string =>
  typeof s === 'string' && /^[a-zA-Z0-9_-]{43}$/.test(s)
export const deviceName = (client: unknown) =>
  client === 'ios' ? 'iPhone' : client === 'android' ? 'Android' : null

export interface Attempt {
  client: string
  state: string
  challenge: string
}

export function readAttempt(params: URLSearchParams): Attempt | null {
  const [client, state, challenge] = ['client', 'state', 'challenge'].map((key) =>
    params.getAll(key).length === 1 ? params.get(key) : null,
  )
  return client && deviceName(client) && proofString(state) && proofString(challenge)
    ? { client, state, challenge }
    : null
}

// A gateway overwrites this header on BOTH legs with its own unguessable,
// per-entrance binding. A missing header uses a different namespace. Supplying
// one can only narrow permissions, never vouch for a session or grant access.
function context(a: Attempt, entrance: string | null) {
  return [appUrl(), entrance, CALLBACK, a.client, a.state, a.challenge]
}

export function member(userId: string, entrance: string | null) {
  if (entrance !== null && !proofString(entrance)) return null
  const user = db
    .select({ username: users.username, role: users.role, approval: users.approval })
    .from(users)
    .where(eq(users.id, userId))
    .get()
  if (!user || user.approval !== 'approved' || (entrance !== null && user.role !== 'user'))
    return null
  const ban = readUserBan(userId)
  return ban.ok && !ban.value ? user : null
}

// A POST from an old tab must not switch accounts under a name someone saw.
export function confirmation(
  a: Attempt,
  entrance: string | null,
  id: string,
  name: string,
  now = Date.now(),
) {
  const mac = createHmac('sha256', serverSecret())
    .update(JSON.stringify(['connect-form:v1', ...context(a, entrance), id, name, now]))
    .digest('base64url')
  return String(now) + '.' + mac
}

function validConfirmation(
  form: string,
  a: Attempt,
  entrance: string | null,
  id: string,
  name: string,
  now: number,
) {
  const then = Number(form.split('.')[0])
  if (!Number.isSafeInteger(then) || then > now || now - then > 300_000) return false
  const expected = Buffer.from(confirmation(a, entrance, id, name, then))
  const got = Buffer.from(form)
  return expected.length === got.length && timingSafeEqual(expected, got)
}

function digest(value: string) {
  return createHash('sha256').update(value).digest('base64url')
}

function codeHash(a: Attempt, entrance: string | null, code: string) {
  return 's256:' + digest(JSON.stringify(['connect-code:v1', ...context(a, entrance), code]))
}

export function authorise(
  a: Attempt,
  entrance: string | null,
  id: string,
  form: string,
  now = Date.now(),
) {
  return runInTransaction(() => {
    const user = member(id, entrance)
    if (!user || !validConfirmation(form, a, entrance, id, user.username, now)) return null
    const code = randomBytes(32).toString('base64url')
    // Only the latest app attempt per account. A pending QR code stays usable.
    db.delete(appPairCodes)
      .where(
        and(
          eq(appPairCodes.userId, id),
          or(like(appPairCodes.codeHash, 's256:%'), lte(appPairCodes.expiresAt, now)),
        ),
      )
      .run()
    db.insert(appPairCodes)
      .values({
        codeHash: codeHash(a, entrance, code),
        userId: id,
        expiresAt: now + 120_000,
        createdAt: new Date(now).toISOString(),
      })
      .run()
    return code
  })
}

export function exchange(data: unknown, entrance: string | null, now = Date.now()) {
  if (!data || typeof data !== 'object') return null
  const { code, verifier, state, client } = data as Record<string, unknown>
  if (
    !proofString(code) ||
    !proofString(verifier) ||
    !proofString(state) ||
    typeof client !== 'string'
  )
    return null
  const name = deviceName(client)
  if (!name) return null
  const hash = codeHash({ client, state, challenge: digest(verifier) }, entrance, code)
  return runInTransaction(() => {
    const row = db
      .delete(appPairCodes)
      .where(
        and(
          eq(appPairCodes.codeHash, hash),
          gt(appPairCodes.expiresAt, now),
          isNull(appPairCodes.usedAt),
        ),
      )
      .returning({ userId: appPairCodes.userId })
      .get()
    if (!row) return null
    const user = member(row.userId, entrance)
    if (!user) return null
    const key = createAccessKey(row.userId, name, 'phone')
    return key ? { key: key.key, username: user.username, name } : 'full'
  })
}
