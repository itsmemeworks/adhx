import { NextResponse, type NextRequest } from 'next/server'
import { getCurrentUserId } from '@/lib/auth/session'
import { isSameOriginPost, readSmallForm } from '@/lib/auth/form-post'
import { escapeHtml, scriptFreePage } from '@/lib/auth/link-page'
import {
  authorise,
  CALLBACK,
  confirmation,
  deviceName,
  member,
  readAttempt,
} from '@/lib/auth/browser-connect'
import { demoMode } from '@/lib/demo/mode'
import { checkRateLimit } from '@/lib/rate-limit'

export const dynamic = 'force-dynamic'

function restart() {
  return scriptFreePage({
    title: 'Open your invite first',
    content:
      '<p>Use the browser where you joined ADHX. Once you can see your feed there, return to the app and tap Connect this phone.</p><p class="note">Waiting for approval? You can close this screen.</p>',
    status: 403,
  })
}

async function identity(request: NextRequest) {
  if (request.headers.has('authorization') || demoMode()) return null
  return getCurrentUserId()
}

/** The system browser shows a named consent screen. A preview never creates a grant. */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams
  const attempt = readAttempt(params)
  const id = await identity(request)
  const entrance = request.headers.get('x-adhx-entrance')
  if (!id || !attempt || params.size !== 3) return restart()
  const user = member(id, entrance)
  if (!user) return restart()
  const fields = { ...attempt, proof: confirmation(attempt, entrance, id, user.username) }
  const page = scriptFreePage({
    kicker: 'ADHX for ' + deviceName(attempt.client),
    title: 'Connect this phone?',
    content: `<p>The ADHX app on this phone will be able to see your saves and messages, play videos and save posts as you.</p>
      <form action="/api/app/connect" method="post">
        ${Object.entries(fields)
          .map(([key, value]) => `<input type="hidden" name="${key}" value="${escapeHtml(value)}">`)
          .join('')}
        <button type="submit">Continue as @${escapeHtml(user.username)}</button>
      </form>
      <p class="note">Only continue if you opened the app yourself. To cancel, close this window. You can remove the phone in Settings.</p>`,
  })
  // Some browsers check the final destination of a form redirect too.
  page.headers.set(
    'Content-Security-Policy',
    page.headers
      .get('Content-Security-Policy')!
      .replace("form-action 'self'", "form-action 'self' com.adhx.share:"),
  )
  return page
}

export async function POST(request: NextRequest) {
  if (!isSameOriginPost(request) || request.nextUrl.search) return restart()
  const id = await identity(request)
  const fields = await readSmallForm(request)
  const attempt = fields && readAttempt(fields)
  if (!id || !fields || fields.size !== 4 || !attempt) return restart()
  if (checkRateLimit('connect:' + id, { windowMs: 60_000, max: 10 }).limited) {
    return scriptFreePage({
      title: 'Give it a minute',
      content: '<p>Try connecting this phone again in a minute.</p>',
      status: 429,
    })
  }
  const code = authorise(
    attempt,
    request.headers.get('x-adhx-entrance'),
    id,
    fields.get('proof') ?? '',
  )
  if (!code) return restart()
  const to = CALLBACK + '?' + new URLSearchParams({ code, state: attempt.state })
  return new NextResponse(null, {
    status: 303,
    headers: { Location: to, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' },
  })
}
