/**
 * @module androidStorage
 * @description The Android build keeps its data folder on shared storage, as a plain path (`/storage/emulated/0/Kan-do`),
 * so a sync app (Syncthing-Fork) can sync the file. The system folder picker cannot hand Rust a path there, so the
 * folder is typed in once; "All files access" is granted on the system page `KandoAndroid` opens (MainActivity.kt,
 * docs/features/android-boox-spike.md). Everywhere else the bridge is absent and nothing here runs.
 */
import { translate } from '~/lib/i18n'

/** The folder suggested on a first pick. */
export const ANDROID_SHARED_FOLDER = '/storage/emulated/0/Kan-do'

interface StorageBridge {
  hasAllFilesAccess: () => boolean
  requestAllFilesAccess: () => void
  ensureFolder: (path: string) => boolean
}

/** The bridge the Android activity injects into the webview, or null on every other platform. */
export function androidStorageBridge(): StorageBridge | null {
  if (typeof window === 'undefined') return null
  const bridge = (window as unknown as { KandoAndroid?: StorageBridge }).KandoAndroid
  return bridge ?? null
}

/**
 * The folder picker of the Android build. Without "All files access" it offers the system page and ends (null); the user
 * taps the button again on return. With it, the path is asked for (empty takes the suggestion) and the folder created. Null when cancelled.
 */
export function pickAndroidFolder(bridge: StorageBridge, current?: string): string | null {
  if (!bridge.hasAllFilesAccess()) {
    if (window.confirm(translate('settings.data.android.needsAccess'))) bridge.requestAllFilesAccess()
    return null
  }
  // The Android prompt shows no preset value, so the suggestion is in the question and an empty answer takes it
  const suggestion = current?.startsWith('/storage/') ? current : ANDROID_SHARED_FOLDER
  const answer = window.prompt(translate('settings.data.android.pathPrompt', { path: suggestion }), suggestion)
  if (answer === null) return null
  const path = (answer.trim() || suggestion).replace(/\/+$/, '')
  if (!path.startsWith('/')) return null
  return bridge.ensureFolder(path) ? path : null
}
