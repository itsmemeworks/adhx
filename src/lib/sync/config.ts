import { setting } from '@/lib/settings/value'

const DEFAULT_EVERY_MINUTES = 50

/** Minutes between one person's automatic syncs; 0 turns the job off. */
export function autoSyncEveryMinutes(): number {
  const raw = setting('AUTO_SYNC_EVERY_MINUTES')
  if (raw === null) return DEFAULT_EVERY_MINUTES
  const n = Number.parseInt(raw, 10)
  return Number.isFinite(n) && n >= 0 ? n : DEFAULT_EVERY_MINUTES
}

/**
 * Sync Configuration
 *
 * Centralized configuration for sync-related settings.
 * Values can be overridden via environment variables.
 */

/**
 * Default cooldown between syncs by hand in milliseconds (1 minute): enough
 * to stop a double tap, short enough to try again straight after.
 */
const DEFAULT_COOLDOWN_MS = 60 * 1000

/**
 * Get the sync cooldown duration in milliseconds.
 *
 * Can be configured via SYNC_COOLDOWN_MINUTES environment variable.
 * Defaults to 1 minute if not set.
 *
 * @example
 * // In .env.local
 * SYNC_COOLDOWN_MINUTES=15  // 15 minute cooldown
 */
export function getSyncCooldownMs(): number {
  const envMinutes = process.env.SYNC_COOLDOWN_MINUTES

  if (envMinutes) {
    const minutes = parseInt(envMinutes, 10)
    if (!isNaN(minutes) && minutes > 0) {
      return minutes * 60 * 1000
    }
  }

  return DEFAULT_COOLDOWN_MS
}

/**
 * Sync cooldown in milliseconds.
 * Use getSyncCooldownMs() for dynamic access that respects env changes.
 */
export const SYNC_COOLDOWN_MS = getSyncCooldownMs()
