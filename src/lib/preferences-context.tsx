'use client'

import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  useCallback,
  type ReactNode,
} from 'react'
import type { AvatarSource } from '@/lib/avatar/generated-avatar'
import {
  readStoredSoundPreference,
  THEATER_SOUND_CHOICE_STORAGE_KEY,
  THEATER_SOUND_DEFAULT_STORAGE_KEY,
  writeStoredSoundPreference,
} from '@/lib/theater/sound-preference'

export type BodyFont = 'ibm-plex' | 'inter' | 'lexend' | 'atkinson'
export type { AvatarSource }

export const FONT_OPTIONS: Record<BodyFont, { name: string; description: string }> = {
  'ibm-plex': {
    name: 'IBM Plex Sans',
    description: 'Clean and professional - the default choice',
  },
  lexend: {
    name: 'Lexend',
    description: 'Designed specifically for ADHD and reading difficulties',
  },
  atkinson: {
    name: 'Atkinson Hyperlegible',
    description: 'Maximum legibility - great letter differentiation',
  },
  inter: {
    name: 'Inter',
    description: 'Neutral and familiar with excellent screen rendering',
  },
}

interface Preferences {
  bionicReading: boolean
  bodyFont: BodyFont
  avatarSource: AvatarSource
  soundOn: boolean
  /** Bring in new X bookmarks about every hour (on unless turned off). */
  autoSync: boolean
}

interface PreferencesContextType {
  preferences: Preferences
  updatePreference: <K extends keyof Preferences>(key: K, value: Preferences[K]) => Promise<void>
  loading: boolean
}

const defaultPreferences: Preferences = {
  bionicReading: false,
  bodyFont: 'ibm-plex',
  avatarSource: 'x',
  soundOn: false,
  autoSync: true,
}

const PreferencesContext = createContext<PreferencesContextType | undefined>(undefined)

export function PreferencesProvider({
  children,
  accountId,
}: {
  children: ReactNode
  /** Verified by AppShell. Undefined while the two account scopes disagree. */
  accountId: string | null | undefined
}) {
  const [preferences, setPreferences] = useState<Preferences>(defaultPreferences)
  const [loading, setLoading] = useState(true)
  const loadedFor = useRef<string | null | undefined>(undefined)

  // Share AppShell's auth check. A delayed reply for a previous account
  // must never change the current font or browser sound default.
  useEffect(() => {
    if (accountId === undefined || accountId === loadedFor.current) return
    const controller = new AbortController()
    async function fetchPreferences() {
      const localSoundOn = readStoredSoundPreference(
        'localStorage',
        THEATER_SOUND_DEFAULT_STORAGE_KEY,
      )
      try {
        if (!accountId) {
          setPreferences({ ...defaultPreferences, soundOn: localSoundOn ?? false })
          return
        }

        const response = await fetch('/api/preferences', {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]),
        })
        if (controller.signal.aborted) return
        if (response.ok) {
          const data = await response.json()
          if (controller.signal.aborted) return
          const soundOn = data.soundOn === 'true'
          writeStoredSoundPreference('localStorage', THEATER_SOUND_DEFAULT_STORAGE_KEY, soundOn)
          setPreferences({
            bionicReading: data.bionicReading === 'true',
            bodyFont: (data.bodyFont as BodyFont) || 'ibm-plex',
            avatarSource: data.avatarSource === 'generated' ? 'generated' : 'x',
            soundOn,
            autoSync: data.autoSync !== 'false',
          })
        } else if (localSoundOn !== null) {
          setPreferences((current) => ({ ...current, soundOn: localSoundOn }))
        }
      } catch (error) {
        if (controller.signal.aborted) return
        console.error('Failed to fetch preferences:', error)
        if (localSoundOn !== null) {
          setPreferences((current) => ({ ...current, soundOn: localSoundOn }))
        }
      } finally {
        if (!controller.signal.aborted) {
          loadedFor.current = accountId
          setLoading(false)
        }
      }
    }

    void fetchPreferences()
    return () => controller.abort()
  }, [accountId])

  const updatePreference = useCallback(
    async <K extends keyof Preferences>(key: K, value: Preferences[K]) => {
      // Store previous value for revert
      const previousValue = preferences[key]
      const isSoundUpdate = key === 'soundOn' && typeof value === 'boolean'
      const soundOnValue = isSoundUpdate ? (value as boolean) : null

      // Optimistic update
      setPreferences((prev) => ({ ...prev, [key]: value }))
      if (soundOnValue !== null) {
        // Publish the interaction immediately so open Theaters follow it.
        // Never write this choice again after the network round-trip: a
        // player action in another tab may be newer by then.
        writeStoredSoundPreference('localStorage', THEATER_SOUND_CHOICE_STORAGE_KEY, soundOnValue)
      }

      try {
        const response = await fetch('/api/preferences', {
          method: 'PATCH',
          signal: AbortSignal.timeout(10_000),
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ [key]: String(value) }),
        })

        if (!response.ok) {
          throw new Error('Failed to update preference')
        }
        if (soundOnValue !== null) {
          writeStoredSoundPreference(
            'localStorage',
            THEATER_SOUND_DEFAULT_STORAGE_KEY,
            soundOnValue,
          )
        }
      } catch (error) {
        console.error('Failed to update preference:', error)
        // Revert the account setting, but retain the browser's explicit
        // choice. Rolling that shared value back can overwrite a newer player
        // action (including an off → on ABA sequence) from another tab.
        setPreferences((prev) => ({ ...prev, [key]: previousValue }))
      }
    },
    [preferences],
  )

  return (
    <PreferencesContext.Provider value={{ preferences, updatePreference, loading }}>
      {children}
    </PreferencesContext.Provider>
  )
}

export function usePreferences() {
  const context = useContext(PreferencesContext)
  if (context === undefined) {
    throw new Error('usePreferences must be used within a PreferencesProvider')
  }
  return context
}

export function usePreferencesOptional() {
  return useContext(PreferencesContext)
}
