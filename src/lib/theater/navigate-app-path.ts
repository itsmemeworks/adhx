import { isPreviewPath, markPreviewOpenIntent } from '@/lib/theater/autosave-shared'

/**
 * Navigate to an app-internal path only. `resolvePastedLink` already only
 * builds root-relative app paths, but the pasted text is user/clipboard
 * input, so the sink enforces the invariant too (defense-in-depth, and what
 * proves it to CodeQL: no `javascript:` scheme can survive the leading-`/`
 * requirement, no protocol-relative `//host` escape, and the resolved URL
 * must land on this origin).
 *
 * A failed save's "Watch it anyway" must survive a hard navigation without
 * triggering document-open autosave, even if session storage is blocked.
 */
export function navigateToAppPath(path: string, intent: 'paste' | 'watch' = 'paste'): void {
  if (!path.startsWith('/') || path.startsWith('//')) return
  const dest = new URL(path, window.location.origin)
  if (dest.origin !== window.location.origin) return
  const pathname = dest.pathname
  if (intent === 'watch') {
    dest.searchParams.set('watch', '1')
  } else if (isPreviewPath(pathname) || pathname.startsWith('/api/tiktok/resolve')) {
    markPreviewOpenIntent('paste')
  }
  window.location.assign(dest.toString())
}
