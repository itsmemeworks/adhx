import fs from 'fs'
import { Readable } from 'stream'
import { NextRequest, NextResponse } from 'next/server'
import { and, eq, sql } from 'drizzle-orm'
import { db } from '@/lib/db'
import { bookmarkMedia, bookmarks } from '@/lib/db/schema'
import { readPostModeration } from '@/lib/admin/moderation'
import { absolutePath, isSlot, keptFile, type KeptFile, type Slot } from '@/lib/keep/store'
import { keepJobs } from '@/lib/db/schema'
import { proxySrc } from '@/lib/keep/src'
import { wakeKeep } from '@/lib/keep/worker'
import { keepReason } from '@/lib/keep/reason'
import { ensurePoster } from '@/lib/keep/poster'
import { canShrink, thumbFor, thumbWidth } from '@/lib/keep/thumb'
import { keptFileAccess, mayPlayPrivate, validFileToken } from '@/lib/keep/file-access'
import { getCurrentUserId } from '@/lib/auth/session'
import { phoneCaller } from '@/lib/api/phone-auth'

const PLATFORM = /^[a-z]{1,16}$/
const ID = /^[A-Za-z0-9._~:@-]{1,200}$/
const AUTHOR = /^[A-Za-z0-9._-]{1,64}$/
const TWIMG = /^https:\/\/pbs\.twimg\.com\//

/** A same-origin hand-off; relative so it works behind any host or proxy. */
function handOff(location: string): NextResponse {
  return new NextResponse(null, {
    status: 307,
    headers: { Location: location, 'Cache-Control': 'no-store' },
  })
}

function notFound(): NextResponse {
  return NextResponse.json(
    { error: 'Not found' },
    { status: 404, headers: { 'Cache-Control': 'no-store' } },
  )
}

/** Slot URLs stay stable when an uploaded browser copy replaces its source. */
function conversionPending(platform: string, id: string, slot: Slot): boolean {
  return (
    db.all(sql`SELECT 1 WHERE EXISTS (
    SELECT 1 FROM keep_jobs WHERE platform=${platform} AND post_id=${id} AND status='converting'
  ) OR EXISTS (
    SELECT 1 FROM media_conversions WHERE platform=${platform} AND post_id=${id} AND slot=${slot}
      AND status IN ('pending','running','failed')
  )`).length > 0
  )
}

const NOBODY_SAVED = 'Nobody here has saved this yet. Save it to watch it here.'

const WAIT_MS = 25_000
/**
 * A tile's picture (`?w=`) waits less: a shimmer that lasts 25 s reads as a
 * broken page, and the tile is drawn again on the next visit anyway.
 */
const THUMB_WAIT_MS = 4_000

/**
 * Why a post's video isn't here, for the player to say: the download gave up
 * (410, so a playlist skips it), it failed and will be tried again (404), or
 * nobody has saved it, so it was never downloaded (404: saving it fixes that).
 */
function notKeptReason(platform: string, id: string): { status: 404 | 410; reason: string } | null {
  const [job] = db
    .select({ status: keepJobs.status, lastError: keepJobs.lastError })
    .from(keepJobs)
    .where(and(eq(keepJobs.platform, platform), eq(keepJobs.postId, id)))
    .limit(1)
    .all()
  if (job?.status === 'unavailable') {
    // Why, as Processing says it ("Vimeo locks this one."): fixed phrases, never
    // the error itself. The phones fall back to "taken down" without it, which
    // was wrong for a post that still plays on its network.
    return { status: 410, reason: keepReason(job.lastError, platform) }
  }
  if (job?.status === 'failed') {
    return { status: 404, reason: 'This one couldn’t be downloaded yet. ADHX will try again.' }
  }
  if (job) return null
  const [saved] = db
    .select({ id: bookmarks.id })
    .from(bookmarks)
    .where(and(eq(bookmarks.platform, platform), eq(bookmarks.id, id)))
    .limit(1)
    .all()
  return saved ? null : { status: 404, reason: NOBODY_SAVED }
}

function findKept(platform: string, id: string, slot: Slot): KeptFile | null {
  return (
    keptFile(platform, id, slot) ??
    (slot === 'poster' ? keptFile(platform, id, 'photo-1') : null) ??
    (slot === 'video-1' ? keptFile(platform, id, 'audio-1') : null)
  )
}

/** Saved and on its way (or about to be queued). */
function downloading(platform: string, id: string): boolean {
  const [job] = db
    .select({ status: keepJobs.status })
    .from(keepJobs)
    .where(and(eq(keepJobs.platform, platform), eq(keepJobs.postId, id)))
    .limit(1)
    .all()
  if (job) return job.status === 'pending' || job.status === 'running'
  const [saved] = db
    .select({ id: bookmarkMedia.bookmarkId })
    .from(bookmarkMedia)
    .where(and(eq(bookmarkMedia.platform, platform), eq(bookmarkMedia.bookmarkId, id)))
    .limit(1)
    .all()
  return !!saved
}

async function waitForKept(
  platform: string,
  id: string,
  slot: Slot,
  signal: AbortSignal,
  waitMs = WAIT_MS,
): Promise<KeptFile | null> {
  const until = Date.now() + waitMs
  while (Date.now() < until && !signal.aborted) {
    await new Promise((r) => setTimeout(r, 750))
    const kept = findKept(platform, id, slot)
    if (kept) return kept
    if (!downloading(platform, id)) return null
  }
  return null
}

/**
 * Where a file that isn't kept yet can be had meanwhile: the network's proxy,
 * or for an X poster the picture X made for it (a video's still) or its first
 * photo. Null when there's nothing but waiting for the download.
 * Proxies answer anyone, so a hidden post still gets one.
 */
function standIn(
  platform: string,
  id: string,
  slot: Slot,
  rawAuthor: string,
  download: boolean,
  hidden: boolean,
): string | null {
  const author = AUTHOR.test(rawAuthor) ? rawAuthor : ''
  const proxy = proxySrc(platform, id, slot, author, download)
  if (proxy) return proxy
  // A saver's stored picture would say someone saved it: not for a hidden post.
  if (hidden || slot !== 'poster' || platform !== 'twitter') return null
  const [row] = db
    .select({ previewUrl: bookmarkMedia.previewUrl })
    .from(bookmarkMedia)
    .where(and(eq(bookmarkMedia.platform, platform), eq(bookmarkMedia.bookmarkId, id)))
    .limit(1)
    .all()
  if (row?.previewUrl && TWIMG.test(row.previewUrl)) return row.previewUrl
  return proxySrc(platform, id, 'photo-1', author)
}

/** Parse a single `bytes=a-b` range against a file size. */
function parseRange(header: string | null, size: number): { start: number; end: number } | null {
  const m = header?.match(/^bytes=(\d*)-(\d*)$/)
  if (!m || (m[1] === '' && m[2] === '')) return null
  let start: number
  let end: number
  if (m[1] === '') {
    start = Math.max(0, size - Number(m[2]))
    end = size - 1
  } else {
    start = Number(m[1])
    end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1)
  }
  return start <= end && start < size ? { start, end } : null
}

/**
 * GET /api/files/:platform/:id/:slot — a post's kept file (`video-1`,
 * `photo-2`, `audio-1`, `poster`), served with Range support so video seeks.
 *
 * Until the file is downloaded, X, Instagram and TikTok hand off to their old
 * proxies (`?a=` carries the author they need); other networks wait for the
 * download.
 *
 * `?w=` asks for a picture or poster at most that wide (a tile or cover): a
 * smaller WebP copy made once and kept beside the original (`thumb.ts`).
 *
 * A post whose only saves are Just for me is served to its owners only (their
 * session or phone key, or a `?k=` file token issued to one of their phones)
 * and never cached. To
 * anyone else it looks exactly like a post nobody saved, and why a file isn't
 * here is only said to members (`src/lib/keep/file-access.ts`).
 */
export async function GET(
  request: NextRequest,
  ctx: { params: Promise<{ platform: string; id: string; slot: string }> },
) {
  const { platform, id, slot } = await ctx.params
  if (!PLATFORM.test(platform) || !ID.test(id) || !isSlot(slot)) return notFound()
  const moderation = readPostModeration(platform, id)
  if (!moderation.ok || moderation.value) return notFound()

  // Who's asking, read once and only when it matters.
  let caller: string | null | undefined
  const callerId = async (): Promise<string | null> => {
    if (caller === undefined) {
      caller = (await getCurrentUserId()) ?? (await phoneCaller(request))?.userId ?? null
    }
    return caller
  }
  const access = keptFileAccess(platform, id)
  let privateToOwner = false
  if (access === 'private') {
    if (validFileToken(platform, id, request.nextUrl.searchParams.get('k'))) {
      privateToOwner = true
    } else {
      const who = await callerId()
      privateToOwner = !!who && mayPlayPrivate(who, platform, id)
    }
  }
  // Someone else's Just for me save: answer as if nobody had saved it.
  // An unsaved retained file may have belonged to a private save. Never
  // expose orphaned bytes while the asynchronous disk cleanup catches up.
  const hidden = access === 'private' && !privateToOwner
  const retainedAllowed = access !== 'unsaved' && !hidden

  // A picture post has no separate poster: its first picture is the poster.
  // A sound-only post (SoundCloud) plays its sound in the video slot.
  let kept = retainedAllowed ? findKept(platform, id, slot) : null
  const author = request.nextUrl.searchParams.get('a') ?? ''
  const download = request.nextUrl.searchParams.get('download') === '1'
  const width =
    download || slot.startsWith('video-') || slot.startsWith('audio-')
      ? null
      : thumbWidth(request.nextUrl.searchParams.get('w'))
  // Where to send it meanwhile, worked out only when it isn't kept.
  const meanwhile = kept ? null : standIn(platform, id, slot, author, download, !retainedAllowed)
  // Nothing to hand over (no proxy, no stored picture): a fresh save is
  // usually seconds from kept. Wait for it rather than failing the player.
  if (!kept && retainedAllowed && !meanwhile && downloading(platform, id)) {
    wakeKeep()
    kept = await waitForKept(platform, id, slot, request.signal, width ? THUMB_WAIT_MS : WAIT_MS)
  }
  // A video kept before stills were taken on download: make its poster now.
  if (!kept && retainedAllowed && slot === 'poster') kept = await ensurePoster(platform, id)
  if (kept) {
    let file: string
    let size: number
    let modified: number
    let mime = kept.mime
    try {
      file = absolutePath(kept.path)
      const stat = fs.statSync(file)
      size = stat.size
      modified = Math.floor(stat.mtimeMs)
    } catch {
      return notFound()
    }
    // A tile's copy; the original when one can't be made.
    const thumb = width && canShrink(kept.mime) ? await thumbFor(file, modified, width) : null
    if (thumb) {
      file = thumb.file
      size = thumb.size
      modified = thumb.modified
      mime = 'image/webp'
    }
    // Waiting for a download, a poster or a tile's copy crosses asynchronous
    // boundaries: privacy, deletion and moderation may have changed meanwhile.
    // Checked last: nothing is awaited between the final reads and the response.
    const token = validFileToken(platform, id, request.nextUrl.searchParams.get('k'))
    let currentAccess = keptFileAccess(platform, id)
    if (currentAccess === 'private' && !token) {
      await callerId()
      currentAccess = keptFileAccess(platform, id)
    }
    privateToOwner =
      currentAccess === 'private' && (token || (!!caller && mayPlayPrivate(caller, platform, id)))
    const currentModeration = readPostModeration(platform, id)
    if (
      currentAccess === 'unsaved' ||
      (currentAccess === 'private' && !privateToOwner) ||
      !currentModeration.ok ||
      currentModeration.value
    )
      return notFound()
    const headers: Record<string, string> = {
      'Content-Type': mime,
      'Accept-Ranges': 'bytes',
      'Cache-Control': privateToOwner
        ? 'private, no-store'
        : conversionPending(platform, id, kept.slot)
          ? 'no-store'
          : 'private, no-cache, max-age=0, must-revalidate',
      'X-Content-Type-Options': 'nosniff',
    }
    if (!privateToOwner && !conversionPending(platform, id, kept.slot)) {
      const etag = `"${size}-${modified}${thumb ? `-w${width}` : ''}"`
      headers['ETag'] = etag
      if (request.headers.get('if-none-match') === etag) {
        return new NextResponse(null, { status: 304, headers })
      }
    }
    if (request.nextUrl.searchParams.get('download') === '1') {
      const ext = kept.path.split('.').pop()
      // Some streaming proxies remove Content-Length. This hint describes
      // only the full kept file and is never a substitute for access checks.
      if (!request.headers.has('range')) headers['X-ADHX-File-Bytes'] = String(size)
      headers['Content-Disposition'] =
        `attachment; filename="${platform}-${id.replace(/[^A-Za-z0-9_-]/g, '_')}-${slot}.${ext}"`
    }
    const range = request.headers.get('range')
    const r = parseRange(range, size)
    if (range && !r) {
      return new NextResponse(null, {
        status: 416,
        headers: { 'Content-Range': `bytes */${size}` },
      })
    }
    const start = r?.start ?? 0
    const end = r?.end ?? size - 1
    const stream = Readable.toWeb(fs.createReadStream(file, { start, end })) as ReadableStream
    return new NextResponse(stream, {
      status: r ? 206 : 200,
      headers: {
        ...headers,
        'Content-Length': String(end - start + 1),
        ...(r ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {}),
      },
    })
  }

  // Not kept yet: make sure it's on its way, and use the stand-in meanwhile.
  if (!hidden) wakeKeep()
  if (meanwhile) return handOff(meanwhile)
  // Why it isn't here is for members: to a stranger it would say whether
  // anyone on this server saved the post. Someone else's Just for me save
  // gets exactly what a post nobody saved gets.
  if (/^(video|audio)-/.test(slot) && (await callerId())) {
    if (hidden) return NextResponse.json({ reason: NOBODY_SAVED }, { status: 404 })
    const why = notKeptReason(platform, id)
    if (why) return NextResponse.json({ reason: why.reason }, { status: why.status })
  }
  return notFound()
}
