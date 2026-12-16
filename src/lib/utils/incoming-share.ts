import { isNetworkShortLink, networkLabel } from '@/lib/platform/networks'
import { detectPlatformPost } from '@/lib/platform/url'
import { matchTikTokShortLink } from './parse-share-url'

/** Accept a post, never arbitrary text, credentials or a nested URL. Used on both sides of the queue. */
export function incomingPost(raw: string) {
  if (raw.length > 4096 || !/^https:\/\//i.test(raw) || /[\s\\]/.test(raw)) return null
  let u: URL
  try {
    u = new URL(raw)
  } catch {
    return null
  }
  if (u.username || u.password || u.port) return null
  u.hash = ''
  // Strip share tracking without dropping the video id of a watch URL.
  const post = detectPlatformPost(u.href)
  if (post) {
    for (const key of [...u.searchParams.keys()]) {
      if (/^(?:utm_.+|si|feature|fbclid|igsh|igshid|_r|_t|s|t|ref_src|ref_url)$/i.test(key))
        u.searchParams.delete(key)
    }
    if (['twitter', 'instagram', 'tiktok'].includes(post.platform)) u.search = ''
    const clean = detectPlatformPost(u.href)
    if (!clean || clean.platform !== post.platform || clean.id !== post.id) return null
    return { url: u.href, network: networkLabel(post.platform) }
  }
  u.search = ''
  const short = matchTikTokShortLink(u.href)
  if (short) return { url: short, network: 'TikTok' }
  return isNetworkShortLink(u.href) ? { url: u.href, network: u.hostname } : null
}

/** X can put a caption in text, TikTok uses short URLs and some senders fill title only. */
export function sharedPost(search: string, hash: string) {
  const params = new URLSearchParams(hash.startsWith('#url=') ? hash.slice(1) : search)
  for (const key of ['url', 'text', 'title']) {
    const text = (params.get(key) ?? '').slice(0, 12000)
    // Tokenise whole URLs before validating. An unrelated site's query is not a post.
    for (const [raw] of text.matchAll(/https?:\/\/[^\s<>"'“”‘’]+/gi)) {
      const post = incomingPost(raw.replace(/[.,;:!?)\]}>]+$/, ''))
      if (post) return post
    }
  }
  return null
}
