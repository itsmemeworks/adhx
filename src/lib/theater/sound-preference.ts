/** The viewer's last explicit Theater sound choice, shared by every same-origin tab. */
export const THEATER_SOUND_CHOICE_STORAGE_KEY = 'adhx-theater-sound'
export const THEATER_SOUND_DEFAULT_STORAGE_KEY = 'adhx-theater-sound-default'

export function parseStoredSoundPreference(value: string | null): boolean | null {
  if (value === 'on') return true
  if (value === 'off') return false
  return null
}

// In a restricted webview, even reading the Storage property can throw.
type SoundStorage = 'localStorage' | 'sessionStorage'

export function readStoredSoundPreference(storage: SoundStorage, key: string): boolean | null {
  try {
    return parseStoredSoundPreference(window[storage].getItem(key))
  } catch {
    // Storage may be unavailable in private browsing.
  }
  return null
}

export function writeStoredSoundPreference(
  storage: SoundStorage,
  key: string,
  soundOn: boolean,
): void {
  try {
    window[storage].setItem(key, soundOn ? 'on' : 'off')
  } catch {
    // Account persistence still works when browser storage is unavailable.
  }
}

export function removeStoredSoundPreference(storage: SoundStorage, key: string): void {
  try {
    window[storage].removeItem(key)
  } catch {
    // Storage may be unavailable in private browsing.
  }
}
