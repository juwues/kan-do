/**
 * @module appStore
 * @description The Mac App Store build of the desktop app (ADR 025): sandboxed, updated by the store, with an iCloud folder
 * of its own. UI for the self-updater and the GitHub token is absent there, "In iCloud speichern" exists only there.
 *
 * Rust injects `window.__KANDO_APP_STORE__ = true` in that build alone (the `kando-platform` plugin in `src-tauri/src/lib.rs`).
 */
import { isTauri } from '~/utils/isTauri'

/** The Mac App Store build. False on the web, in the direct Mac build and in the phone and tablet builds. */
export function isAppStoreApp(): boolean {
  if (!isTauri() || typeof window === 'undefined') return false
  return (window as unknown as { __KANDO_APP_STORE__?: unknown }).__KANDO_APP_STORE__ === true
}

/** The app's own iCloud folder as macOS stores it: `…/Mobile Documents/iCloud~io~github~jaylouiz~kando/Documents`. */
const ICLOUD_FOLDER = /\/Mobile Documents\/iCloud~io~github~jaylouiz~kando\/Documents\/?$/

/** Whether `folder` is the folder that iCloud Drive shows as "Kan-do". */
export function isKandoICloudFolder(folder: string): boolean {
  return ICLOUD_FOLDER.test(folder)
}
