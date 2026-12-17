import { captureException } from '@/lib/sentry'

// Next can compile the send and stream routes into different modules. Share
// listeners in this process only. Reconnects reconcile against durable sends.
type Listener = () => void
const host = globalThis as typeof globalThis & { __adhxInbox?: Map<string, Set<Listener>> }
const inboxes = (host.__adhxInbox ??= new Map())

export function onInboxChange(recipient: string, listener: Listener): () => void {
  const listeners = inboxes.get(recipient) ?? new Set<Listener>()
  listeners.add(listener)
  inboxes.set(recipient, listeners)
  return () => {
    listeners.delete(listener)
    if (!listeners.size && inboxes.get(recipient) === listeners) inboxes.delete(recipient)
  }
}

export function notifyInbox(recipient: string): void {
  const listeners = inboxes.get(recipient)
  if (!listeners) return
  for (const listener of [...listeners]) {
    try {
      listener()
    } catch (error) {
      // The send has already committed. A stale stream cannot fail it.
      captureException(error, { endpoint: 'sends.notify' })
    }
  }
}
