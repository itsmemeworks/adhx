import { NextResponse } from 'next/server'
import { appError, withPhoneKey } from '@/lib/api/phone-auth'
import { toPhonePost } from '@/lib/app/phone-post'
import { parseBlendQuery } from '@/lib/feed/blend'
import { blendPage } from '@/lib/feed/blend-db'
import { checkRateLimit } from '@/lib/rate-limit'
import { inboxSnapshot } from '@/lib/sends/sends'
import { captureException } from '@/lib/sentry'

const LIMIT = { windowMs: 60_000, max: 60 }

/**
 * GET /api/app/feed?mode=new|lineup|everyone|friends|mine|sent|weekly&types=video,photo&cursor&limit
 * — the blended feed for the phone: `{ items: PhonePost[], nextCursor,
 * caughtUp, nothingYet, total, types, waiting, hidden }`. `types` (video, photo, text,
 * article; audio plays with video) defaults to the stored choice
 * (`/api/app/feed/types`), else video and photo. Each item carries `why` (and `whyReasons`) besides
 * the usual `savers` / `isPrivate`. Mark what's been on screen with
 * `POST /api/app/seen`. `hidden` is `waiting` again under the name the
 * iPhone and Android apps read ("4 text posts waiting · Show them").
 *
 * `sent` (optional `q`) and `weekly` include every kind.
 * `mode=lineup` is New on the phones: Just saved (since you last looked),
 * Not seen yet, then For you, always in that order. Each item says its
 * `section` (`just`, `unseen`, `foryou`) and `sections` counts each part.
 */
export const GET = withPhoneKey(async (request, { userId }) => {
  const params = new URL(request.url).searchParams
  const query = parseBlendQuery(params)
  if ('error' in query) return appError(400, 'bad_query', query.error)
  const limited = checkRateLimit(`blend:${userId}`, LIMIT)
  if (limited.limited) {
    const response = appError(429, 'busy', 'Lots of requests just now. Give it a moment.')
    response.headers.set('Retry-After', Math.ceil(limited.resetMs / 1000).toString())
    return response
  }
  try {
    if (params.get('inbox') === '1') {
      return NextResponse.json(inboxSnapshot(userId), { headers: { 'Cache-Control': 'no-store' } })
    }
    // Read before blending so a concurrent send can never be silently skipped.
    const inbox =
      !query.cursor && params.get('withInbox') === '1' ? inboxSnapshot(userId) : undefined
    const page = await blendPage(userId, query.mode, {
      limit: query.limit,
      cursor: query.cursor,
      types: query.types,
      query: query.mode === 'sent' ? (params.get('q') ?? undefined) : undefined,
    })
    return NextResponse.json(
      {
        ...inbox,
        items: page.items.map((post) => ({
          ...toPhonePost(
            {
              post,
              saved: !!post.savers?.some((s) => s.isYou),
              matched: [],
              strength: 'strong',
            },
            false,
          ),
          why: post.why,
          whyReasons: post.whyReasons,
          ...(post.section ? { section: post.section } : {}),
        })),
        nextCursor: page.nextCursor,
        caughtUp: page.caughtUp,
        nothingYet: page.nothingYet,
        total: page.total,
        types: page.types,
        waiting: page.waiting,
        hidden: page.waiting,
        ...(page.sections ? { sections: page.sections } : {}),
      },
      { headers: { 'Cache-Control': 'no-store' } },
    )
  } catch (error) {
    captureException(error, { endpoint: '/api/app/feed' })
    return appError(500, 'failed', 'The feed didn’t load just now. Try again.')
  }
})
