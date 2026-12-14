import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EINK_STORAGE_KEY, isAndroidApp, resolveEink, rewriteMotionQuery } from '~/utils/eink'

// The e-ink display mode switch (DESIGN.md "E-ink mode"): query > stored > Android app > off, the root attribute and the
// `matchMedia` answer. The look itself is assets/css/eink.css (tests/e2e/eink.spec.ts).

describe('resolveEink', () => {
  it('is off by default and on in the Android app', () => {
    expect(resolveEink({})).toEqual({ enabled: false, persist: false })
    expect(resolveEink({ android: true })).toEqual({ enabled: true, persist: false })
  })

  it('lets ?eink win over everything and asks to persist it', () => {
    expect(resolveEink({ queryParam: '1', stored: '0' })).toEqual({ enabled: true, persist: true })
    expect(resolveEink({ queryParam: '0', stored: '1', android: true })).toEqual({ enabled: false, persist: true })
  })

  it('lets the stored choice beat the Android default, both ways', () => {
    expect(resolveEink({ stored: '0', android: true })).toEqual({ enabled: false, persist: false })
    expect(resolveEink({ stored: '1' })).toEqual({ enabled: true, persist: false })
  })

  it('ignores any other value', () => {
    expect(resolveEink({ queryParam: 'yes', stored: 'true' })).toEqual({ enabled: false, persist: false })
    expect(resolveEink({ queryParam: '', android: true })).toEqual({ enabled: true, persist: false })
  })
})

describe('isAndroidApp', () => {
  const setAgent = (ua: string) => vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(ua)
  afterEach(() => {
    vi.restoreAllMocks()
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__
  })

  it('needs both the Tauri webview and an Android user agent', () => {
    setAgent('Mozilla/5.0 (Linux; Android 12) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36')
    expect(isAndroidApp()).toBe(false) // a phone's browser on the web build
    ;(window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {}
    expect(isAndroidApp()).toBe(true)
    setAgent('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15')
    expect(isAndroidApp()).toBe(false) // the Mac app
  })
})

describe('rewriteMotionQuery', () => {
  it('answers reduce with a query that always matches and no-preference with one that never does', () => {
    expect(rewriteMotionQuery('(prefers-reduced-motion: reduce)')).toBe('(min-width: 0px)')
    expect(rewriteMotionQuery('(prefers-reduced-motion:no-preference)')).toBe('(min-width: 100000px)')
    expect(rewriteMotionQuery('(prefers-reduced-motion)')).toBe('(min-width: 0px)')
    expect(rewriteMotionQuery('(max-width: 767px) and (prefers-reduced-motion: reduce)')).toBe('(max-width: 767px) and (min-width: 0px)')
  })

  it('leaves other queries alone', () => {
    expect(rewriteMotionQuery('(max-width: 767px)')).toBe('(max-width: 767px)')
    expect(rewriteMotionQuery('(prefers-color-scheme: dark)')).toBe('(prefers-color-scheme: dark)')
  })
})

describe('applyEink', () => {
  type Eink = typeof import('~/utils/eink')
  let eink: Eink
  const calls: string[] = []
  beforeEach(async () => {
    calls.length = 0
    window.localStorage.clear()
    // jsdom has no matchMedia; the stub records what the override passes on and reports `reduce` as not matching (a normal OS)
    window.matchMedia = ((query: string) => {
      calls.push(query)
      return { matches: query === '(min-width: 0px)' } as MediaQueryList
    }) as typeof window.matchMedia
    // The override wraps `window.matchMedia` once per module instance: a fresh one per test
    vi.resetModules()
    eink = await import('~/utils/eink')
  })
  afterEach(() => eink.applyEink(false))

  it('sets and removes the root attribute and flips the reactive flag', () => {
    eink.applyEink(true)
    expect(document.documentElement.hasAttribute('data-eink')).toBe(true)
    expect(eink.einkActive.value).toBe(true)
    eink.applyEink(false)
    expect(document.documentElement.hasAttribute('data-eink')).toBe(false)
    expect(eink.einkActive.value).toBe(false)
  })

  it('makes a reduced-motion query match while on and leaves it alone while off', () => {
    eink.applyEink(true)
    expect(window.matchMedia('(prefers-reduced-motion: reduce)').matches).toBe(true)
    expect(window.matchMedia('(prefers-reduced-motion: no-preference)').matches).toBe(false)
    eink.applyEink(false)
    expect(window.matchMedia('(prefers-reduced-motion: reduce)').matches).toBe(false)
    expect(calls.at(-1)).toBe('(prefers-reduced-motion: reduce)')
  })

  it('setEink keeps the choice on this device', () => {
    eink.setEink(true)
    expect(eink.readStoredEink()).toBe('1')
    expect(window.localStorage.getItem(EINK_STORAGE_KEY)).toBe('1')
    eink.setEink(false)
    expect(eink.readStoredEink()).toBe('0')
  })
})
