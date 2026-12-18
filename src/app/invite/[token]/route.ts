import { NextRequest, NextResponse } from 'next/server'
import { eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { users } from '@/lib/db/schema'
import { getCurrentUserId, getWaitingAccount, setSessionCookie } from '@/lib/auth/session'
import { readInvite, redeemInvite } from '@/lib/auth/invites'
import {
  INVITE_NAME_ERRORS,
  alreadyJoinedPage,
  inviteErrorPage,
  inviteJoinPage,
  inviteProblemPage,
} from '@/lib/auth/invite-page'
import { isSameOriginPost, readSmallForm } from '@/lib/auth/form-post'
import { sanitizeUsername } from '@/lib/auth/username-rules'
import { recordAnalytic } from '@/lib/analytics/record'
import { checkRateLimit, getClientIp } from '@/lib/rate-limit'
import { appUrl } from '@/lib/routes/app-url'

export const dynamic = 'force-dynamic'

/** Joins with group links from one address in an hour: a leaked link fills slowly. */
const GROUP_JOINS_PER_HOUR = 20

type Context = { params: Promise<{ token: string }> }

function goTo(path: string) {
  const response = NextResponse.redirect(new URL(path, appUrl()), 303)
  response.headers.set('Cache-Control', 'no-store')
  response.headers.set('Referrer-Policy', 'no-referrer')
  return response
}

// Opening the WhatsApp link again (or resubmitting an old form) must not
// replace the only session for an email-less account or take another place.
async function resumeJoin(post: boolean) {
  const userId = await getCurrentUserId()
  if (userId) {
    if (post) return goTo('/')
    const user = db
      .select({ username: users.username })
      .from(users)
      .where(eq(users.id, userId))
      .get()
    return alreadyJoinedPage(user?.username)
  }
  return (await getWaitingAccount())?.approval === 'pending' ? goTo('/invite/waiting') : null
}

/**
 * GET (and HEAD) /invite/<token>: who invited you, a name field and Join.
 * Script-free and read-only, so message previews can't spend the invite.
 */
export async function GET(_request: NextRequest, { params }: Context) {
  const existing = await resumeJoin(false)
  if (existing) return existing
  const { token } = await params
  const invite = readInvite(token)
  if (!invite.ok) return inviteProblemPage(invite.problem)
  return inviteJoinPage({
    token,
    inviter: invite.inviter,
    inviterUsername: invite.inviterUsername,
    name: sanitizeUsername(invite.nameHint ?? ''),
    group: invite.group,
  })
}

/**
 * POST /invite/<token> (the Join form, same origin only): spend the invite on
 * a new account with the chosen name, sign this browser in and go on to
 * /invite/done (or /invite/waiting, when an admin has to let them in
 * first). A bad or taken name shows the form again, invite unspent.
 */
export async function POST(request: NextRequest, { params }: Context) {
  const { token } = await params
  if (!isSameOriginPost(request)) {
    return inviteErrorPage('Open your invite link in this browser, then press Join.', 403)
  }
  let form: URLSearchParams | null
  try {
    form = await readSmallForm(request)
  } catch {
    form = null
  }
  if (!form) return inviteErrorPage('Open your invite link again, then press Join.', 400)
  const existing = await resumeJoin(true)
  if (existing) return existing

  const before = readInvite(token)
  if (before.ok && before.group) {
    const limit = checkRateLimit(`invites:group-join:${getClientIp(request)}`, {
      windowMs: 60 * 60 * 1000,
      max: GROUP_JOINS_PER_HOUR,
    })
    if (limit.limited) {
      return inviteErrorPage('Lots of people just joined from here. Try again in a bit.', 429)
    }
  }

  const result = redeemInvite(token, form.get('username') ?? '')
  if (!result.ok) {
    if ('problem' in result) return inviteProblemPage(result.problem)
    const invite = readInvite(token)
    if (!invite.ok) return inviteProblemPage(invite.problem)
    return inviteJoinPage({
      token,
      inviter: invite.inviter,
      inviterUsername: invite.inviterUsername,
      name: result.username,
      error:
        result.nameError === 'taken'
          ? INVITE_NAME_ERRORS.taken(result.username)
          : INVITE_NAME_ERRORS.invalid,
      group: invite.group,
      status: result.nameError === 'taken' ? 409 : 400,
    })
  }

  recordAnalytic({ name: 'auth.complete', userId: result.userId, source: 'invite' })
  // Joined with a group link, or a member's invite with approvals on: wait for an admin.
  const next = result.approval === 'pending' ? '/invite/waiting' : '/invite/done'
  const response = goTo(next)
  await setSessionCookie(response, { userId: result.userId, username: result.username })
  return response
}
