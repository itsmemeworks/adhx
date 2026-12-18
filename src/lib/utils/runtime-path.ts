import path from 'node:path'

/**
 * Use only for files created or mounted at runtime. A dynamic path.join()
 * in the startup graph can make Turbopack copy matching databases, secrets
 * and media from the developer's checkout into the standalone server.
 * Path validation and containment are still the caller's responsibility.
 */
export function joinRuntimePath(...parts: string[]) {
  return path.join(/* turbopackIgnore: true */ ...parts)
}

export function resolveRuntimePath(...parts: string[]) {
  return path.resolve(/* turbopackIgnore: true */ ...parts)
}
