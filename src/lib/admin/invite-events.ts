/**
 * Payload-free invalidation, local to one web process. Next can load route
 * modules in separate bundles, so they must share the same set of listeners.
 * A failed notification must never change the outcome of a committed join.
 */
const root = globalThis as typeof globalThis & { __adhxInviteChanges?: Set<() => void> }
const listeners = (root.__adhxInviteChanges ??= new Set<() => void>())

export function onInviteChange(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function notifyInviteChange() {
  for (const listener of listeners) {
    try {
      listener()
    } catch {
      listeners.delete(listener)
    }
  }
}
