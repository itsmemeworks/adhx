import { checkRateLimit } from '@/lib/rate-limit'
import { captureException } from '@/lib/sentry'
import { welcomeOptions } from './welcome'
import { keepVisiblePost } from './keep'
import {
  SEND_LIMIT,
  parseSendBody,
  sendPost,
  sendTargets,
  validPost,
  sendRecipients,
} from './sends'

/**
 * The send routes' work, shared by the web (`/api/posts/send`, session) and
 * the phone (`/api/app/send`, phone key): status, JSON body and any headers.
 * Errors carry `{ error, code }` like every `/api/app/*` route.
 */
export type HandlerResult = { status: number; body: unknown; headers?: Record<string, string> }

function fail(status: number, code: string, error: string): HandlerResult {
  return { status, body: { error, code } }
}

/** GET ?platform=&id= → `{ sendable, people }`, or 404 `not_found`. */
export function getSendTargets(userId: string, params: URLSearchParams): HandlerResult {
  const platform = params.get('platform')
  const id = params.get('id')
  try {
    if (params.get('recipients') === '1')
      return { status: 200, body: { direct: true, people: sendRecipients(userId) } }
    if (params.get('picker') === '1')
      return { status: 200, body: { picks: welcomeOptions(userId, params.get('q') ?? '') } }
    if (!validPost(platform, id))
      return fail(400, 'bad_request', 'Say which post: platform and id.')
    const targets = sendTargets(
      userId,
      platform as string,
      id as string,
      params.get('direct') === '1',
    )
    if (!targets) return fail(404, 'not_found', 'That post isn’t here.')
    return { status: 200, body: targets }
  } catch (error) {
    captureException(error, { endpoint: 'send.targets' })
    return fail(500, 'failed', 'That didn’t load just now. Try again.')
  }
}

/** POST `{ platform, id, to, note? }` → `{ sent, skipped }`. */
export function postSend(userId: string, body: unknown): HandlerResult {
  const keep = body as {
    keep?: unknown
    platform?: unknown
    id?: unknown
    private?: unknown
    to?: unknown
    message?: unknown
  } | null
  const parsed = keep?.keep === true ? null : parseSendBody(body)
  if (parsed && 'error' in parsed) return fail(400, 'bad_request', parsed.error)
  const limited = checkRateLimit(`send:${userId}`, SEND_LIMIT)
  if (limited.limited) {
    const out = fail(429, 'busy', 'Lots of sends just now. Give it a moment.')
    return { ...out, headers: { 'Retry-After': Math.ceil(limited.resetMs / 1000).toString() } }
  }
  try {
    if (!parsed) {
      if (
        !keep ||
        !validPost(keep.platform, keep.id) ||
        typeof keep.private !== 'boolean' ||
        (keep.to !== undefined && (typeof keep.to !== 'string' || keep.private !== true)) ||
        (keep.message !== undefined && (typeof keep.message !== 'string' || !keep.to))
      )
        return fail(400, 'bad_request', 'Choose who can see this post.')
      const result = keepVisiblePost(userId, keep.platform, keep.id as string, {
        private: keep.private,
        to: keep.to,
        message: keep.message,
      })
      if (!result) return fail(404, 'not_found', 'The post or friend is no longer available.')
      if (result === 'changed')
        return fail(409, 'changed', 'You’ve saved this already. Check your audience in My saves.')
      return { status: 200, body: result }
    }
    const result = sendPost(userId, parsed)
    if (result === null) return fail(404, 'not_found', 'That post isn’t here.')
    if (result === 'private') {
      return fail(403, 'private', 'Just for you. Share it first to send it.')
    }
    return { status: 200, body: result }
  } catch (error) {
    captureException(error, { endpoint: 'send.post' })
    return fail(500, 'failed', 'That didn’t send just now. Try again.')
  }
}
