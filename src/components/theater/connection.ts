/** A speculative media request should never spend data the user is saving.
 * Browsers without Network Information support still get the bounded probe. */
export function allowsMediaWarm() {
  if (typeof navigator === 'undefined' || navigator.onLine === false) return false
  const conn = (
    navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }
  ).connection
  return !conn?.saveData && !['slow-2g', '2g'].includes(conn?.effectiveType ?? '')
}
