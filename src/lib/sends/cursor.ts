import { POST_ID_PATTERN } from '@/lib/platform/networks'

/** An inbox boundary is the last delivery's position in the sort order,
 * never a row offset. Withdrawing an earlier post cannot skip a later one.
 * No sender, recipient, message, search term or access grant travels with it. */
export type SentCursor = { until: number; at: number; platform: string; id: string }

export function encodeSentCursor({ until, at, platform, id }: SentCursor): string {
  return btoa(JSON.stringify({ until, at, platform, id }))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
}

export function decodeSentCursor(value: string): SentCursor | null {
  if (!value || value.length > 340 || !/^[A-Za-z0-9_-]+$/.test(value)) return null
  try {
    const { until, at, platform, id } = JSON.parse(
      atob(value.replace(/-/g, '+').replace(/_/g, '/')),
    ) as SentCursor
    if (
      !Number.isSafeInteger(until) ||
      until > 8640000000000000 ||
      !Number.isSafeInteger(at) ||
      at < 0 ||
      at > until ||
      typeof platform !== 'string' ||
      !/^[a-z]{1,16}$/.test(platform) ||
      typeof id !== 'string' ||
      !POST_ID_PATTERN.test(id)
    )
      return null
    return { until, at, platform, id }
  } catch {
    return null
  }
}
