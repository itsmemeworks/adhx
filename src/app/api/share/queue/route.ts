import { NextResponse } from 'next/server'
import { withAuth } from '@/lib/api/with-auth'
import { isSameOriginPost, readSmallForm } from '@/lib/auth/form-post'
import { demoMode } from '@/lib/demo/mode'
import { checkRateLimit } from '@/lib/rate-limit'
import { enqueueSave, queuedSave, QueuedSaveConflict } from '@/lib/app/save-queue'
import { appPost, savedPost } from '@/lib/app/phone-app'
import { incomingPost } from '@/lib/utils/incoming-share'
import { cleanNote } from '@/lib/people/note-text'
import { recipientFor } from '@/lib/sends/access'

const headers = { 'Cache-Control': 'private, no-store' }
const problem = (status: number, error: string) => NextResponse.json({ error }, { status, headers })

/** A share target is a navigation. Only a confirmed, account-bound action may save. */
export const POST = withAuth(async (request, userId) => {
  if (demoMode() || !isSameOriginPost(request) || request.headers.has('authorization'))
    return problem(403, 'Open this page in the browser where you joined.')
  const form = await readSmallForm(request, 16384)
  if (!form || form.size !== (form.has('message') ? 5 : 4) || form.get('account') !== userId)
    return problem(403, 'Your account changed. Share the post again.')
  const id = form.get('requestId') ?? ''
  const post = incomingPost(form.get('url') ?? '')
  const audience = form.get('audience')
  const recipientId = audience?.startsWith('direct:')
    ? recipientFor(userId, audience.slice(7))
    : null
  if (
    !/^[a-zA-Z0-9_-]{21}$/.test(id) ||
    !post ||
    (audience !== 'private' && audience !== 'friends' && !recipientId) ||
    (!recipientId && form.has('message'))
  )
    return problem(422, 'Share a link to a single supported post.')
  if (checkRateLimit('share-target:' + userId, { windowMs: 60000, max: 60 }).limited)
    return problem(429, 'Give it a minute, then try again.')
  try {
    // The first acknowledgement owns the intent. A retry never edits privacy.
    const receipt = enqueueSave(userId, post.url, undefined, {
      private: audience !== 'friends',
      ...(recipientId
        ? { delivery: { recipientId, message: cleanNote(form.get('message') ?? '') } }
        : {}),
      requestId: id,
    })
    return NextResponse.json({ id: receipt.id, state: receipt.state }, { status: 202, headers })
  } catch (error) {
    if (error instanceof QueuedSaveConflict)
      return problem(409, 'Share this post again to start a new save.')
    throw error
  }
})

export const GET = withAuth(async (request, userId) => {
  const id = request.nextUrl.searchParams.get('id') ?? ''
  const receipt = /^[a-zA-Z0-9_-]{21}$/.test(id) ? queuedSave(userId, id) : null
  if (!receipt) return problem(404, 'This share could not be found.')
  const { state, platform, postId, alreadySaved } = receipt
  if (state === 'saved' && platform && postId) {
    const row = savedPost(userId, platform, postId)
    if (!row) return problem(404, 'This post is no longer saved.')
    const post = appPost(row, alreadySaved)
    return NextResponse.json(
      {
        state,
        path: post.openPath,
        private: post.isPrivate,
        platform,
        postId,
        alreadySaved,
        author: row.author,
      },
      { headers },
    )
  }
  return NextResponse.json({ state, error: state === 'failed' ? receipt.error : null }, { headers })
})
