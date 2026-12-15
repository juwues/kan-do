/**
 * @module mobileApp
 * @description Which Tauri build the page runs in: the desktop app (macOS), the Android app (the Boox build,
 * docs/features/android-boox-spike.md) or the iOS app (iPhone and iPad, docs/features/ios-spike.md). The web build is
 * none of them.
 *
 * The phone and tablet builds have no updater, native menu, floating Now window, Keychain page or Finder: UI for those
 * keys on `isMobileApp()`. Android-only behaviour (the e-ink mode turning itself on) keys on `isAndroidApp()`.
 *
 * Rust injects `window.__KANDO_PLATFORM__` (`std::env::consts::OS`, the `kando-platform` plugin in `src-tauri/src/lib.rs`)
 * before any page script runs. The user agent alone cannot tell an iPad from the Mac app: WKWebView on an iPad asks for
 * desktop pages and says "Macintosh". An Android build without the injected value still answers from its user agent.
 */
import { isTauri } from '~/utils/isTauri'

type KandoPlatform = 'macos' | 'android' | 'ios' | string

const injectedPlatform = (): KandoPlatform | undefined => {
  if (typeof window === 'undefined') return undefined
  const value = (window as unknown as { __KANDO_PLATFORM__?: unknown }).__KANDO_PLATFORM__
  return typeof value === 'string' ? value : undefined
}

/** The Android app: Tauri's webview on Android (the Boox build). A phone's browser on the web build is not it. */
export function isAndroidApp(): boolean {
  if (!isTauri()) return false
  const platform = injectedPlatform()
  if (platform) return platform === 'android'
  return typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent)
}

/** The iOS app: Tauri's webview on an iPhone or iPad. Safari on the web build is not it. */
export function isIOSApp(): boolean {
  return isTauri() && injectedPlatform() === 'ios'
}

/** A phone or tablet build of the app (Android or iOS): a Tauri webview without the desktop shell's extras. */
export function isMobileApp(): boolean {
  return isAndroidApp() || isIOSApp()
}
