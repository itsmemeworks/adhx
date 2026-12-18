import type { NextRequest } from 'next/server'
import { appUrl } from '@/lib/routes/app-url'

/**
 * A form posted from one of our own pages: the browser says it came from this
 * address (`Origin`) and not from another site (`Sec-Fetch-Site`). Pages that
 * spend a link (sign-in, invites) refuse everything else.
 */
export function isSameOriginPost(request: NextRequest): boolean {
  return (
    request.headers.get('origin') === appUrl() &&
    request.headers.get('sec-fetch-site') !== 'cross-site'
  )
}

/**
 * A small URL-encoded form body, or null when it isn't one or is bigger than
 * `maxBytes`. Reads no further than the limit.
 */
export async function readSmallForm(
  request: NextRequest,
  maxBytes = 1024,
): Promise<URLSearchParams | null> {
  const body = await readSmallBody(request, 'application/x-www-form-urlencoded', maxBytes)
  return body === null ? null : new URLSearchParams(body)
}

/** Bound actual bytes, including a chunked request without a length. */
export async function readSmallBody(
  request: Request,
  type: string,
  maxBytes: number,
): Promise<string | null> {
  if (request.headers.get('content-type')?.split(';')[0].trim() !== type || !request.body)
    return null
  const reader = request.body.getReader()
  const decoder = new TextDecoder()
  let body = ''
  let bytes = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      bytes += value.byteLength
      if (bytes > maxBytes) {
        await reader.cancel()
        return null
      }
      body += decoder.decode(value, { stream: true })
    }
    return body + decoder.decode()
  } finally {
    reader.releaseLock()
  }
}
