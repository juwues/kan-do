import { afterEach, describe, expect, it, vi } from 'vitest'
import { isAndroidApp, isIOSApp, isMobileApp } from '~/utils/mobileApp'

// Which Tauri build the page runs in (utils/mobileApp.ts): the platform Rust injects wins over the user agent, so an
// iPad (whose WKWebView says "Macintosh") is not taken for the Mac app.

const MAC_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15'
const ANDROID_UA = 'Mozilla/5.0 (Linux; Android 12) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36'
const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_0 like Mac OS X) AppleWebKit/605.1.15'

const win = window as unknown as Record<string, unknown>
const setAgent = (ua: string) => vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(ua)
const inTauri = (platform?: string) => {
  win.__TAURI_INTERNALS__ = {}
  if (platform) win.__KANDO_PLATFORM__ = platform
}

afterEach(() => {
  vi.restoreAllMocks()
  delete win.__TAURI_INTERNALS__
  delete win.__KANDO_PLATFORM__
})

describe('isAndroidApp', () => {
  it('needs both the Tauri webview and an Android user agent when no platform is injected', () => {
    setAgent(ANDROID_UA)
    expect(isAndroidApp()).toBe(false) // a phone's browser on the web build
    inTauri()
    expect(isAndroidApp()).toBe(true)
    setAgent(MAC_UA)
    expect(isAndroidApp()).toBe(false) // the Mac app
  })

  it('follows the injected platform over the user agent', () => {
    setAgent(ANDROID_UA)
    inTauri('macos')
    expect(isAndroidApp()).toBe(false)
    win.__KANDO_PLATFORM__ = 'android'
    setAgent(MAC_UA)
    expect(isAndroidApp()).toBe(true)
  })
})

describe('isIOSApp', () => {
  it('is the Tauri webview with the injected ios platform, also on an iPad that says Macintosh', () => {
    setAgent(MAC_UA)
    inTauri('ios')
    expect(isIOSApp()).toBe(true)
    expect(isAndroidApp()).toBe(false)
  })

  it('is not Safari on the web build, nor the Mac app', () => {
    setAgent(IPHONE_UA)
    win.__KANDO_PLATFORM__ = 'ios'
    expect(isIOSApp()).toBe(false) // no Tauri: the web build
    inTauri('macos')
    expect(isIOSApp()).toBe(false)
  })
})

describe('isMobileApp', () => {
  it('covers Android and iOS, not the Mac app or the web build', () => {
    expect(isMobileApp()).toBe(false)
    inTauri('macos')
    setAgent(MAC_UA)
    expect(isMobileApp()).toBe(false)
    win.__KANDO_PLATFORM__ = 'ios'
    expect(isMobileApp()).toBe(true)
    win.__KANDO_PLATFORM__ = 'android'
    expect(isMobileApp()).toBe(true)
  })
})
