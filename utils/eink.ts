/**
 * @module eink
 * @description The e-ink display mode (DESIGN.md "E-ink mode"): one switch, two effects. Motion is off (the app's
 * reduced-motion behaviour, CSS and script alike) and the greys step up to a stronger contrast (`assets/css/eink.css`).
 *
 * Pure helpers plus the two small browser effects; `plugins/eink.client.ts` gathers the inputs and calls them before the
 * first render, so nothing animated is ever painted.
 *
 * Switch precedence: URL query `?eink=1|0` (persisted) > stored `kando-eink` (`1`|`0`, per device, never in the synced
 * stores) > the Android app (a Tauri webview on Android) > off.
 *
 * The CSS half hangs on `html[data-eink]`. The script half is one override of `window.matchMedia`: while the mode is on, a
 * `prefers-reduced-motion: reduce` query matches and `no-preference` does not, so every existing reduced-motion check in
 * the app (and in a library) answers "reduced" without being edited.
 */
import { ref } from 'vue'
import { isTauri } from '~/utils/isTauri'

export const EINK_STORAGE_KEY = 'kando-eink'
export const EINK_QUERY_PARAM = 'eink'
export const EINK_ATTRIBUTE = 'data-eink'

export interface EinkResolutionInput {
  queryParam?: string | null
  stored?: string | null
  /** The Android app: a Tauri webview whose user agent says Android. */
  android?: boolean
}

export interface EinkResolution {
  enabled: boolean
  /** Whether the caller should write the choice to storage (`?eink` was explicit). */
  persist: boolean
}

const asChoice = (value: string | null | undefined): boolean | null =>
  value === '1' ? true : value === '0' ? false : null

export function resolveEink({ queryParam, stored, android }: EinkResolutionInput): EinkResolution {
  const fromQuery = asChoice(queryParam)
  if (fromQuery !== null) return { enabled: fromQuery, persist: true }
  const fromStore = asChoice(stored)
  if (fromStore !== null) return { enabled: fromStore, persist: false }
  return { enabled: android === true, persist: false }
}

/** The Android app: Tauri's webview on Android (the Boox build). A phone's browser on the web build is not it. */
export function isAndroidApp(): boolean {
  if (typeof navigator === 'undefined') return false
  return isTauri() && /Android/i.test(navigator.userAgent)
}

/** What the media query rewrite substitutes: a query that always matches and one that never does. */
const ALWAYS = '(min-width: 0px)'
const NEVER = '(min-width: 100000px)'

/** `prefers-reduced-motion: reduce` (or the bare feature) becomes "always", `no-preference` "never"; other queries stay. */
export function rewriteMotionQuery(query: string): string {
  return query
    .replace(/\(\s*prefers-reduced-motion\s*:\s*no-preference\s*\)/gi, NEVER)
    .replace(/\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)/gi, ALWAYS)
    .replace(/\(\s*prefers-reduced-motion\s*\)/gi, ALWAYS)
}

/** Reactive, so the settings switch follows the mode; also what the `matchMedia` override reads. */
export const einkActive = ref(false)
let installed = false

/** Turns the mode on or off for this page: the root attribute and the answer of `matchMedia`. */
export function applyEink(enabled: boolean): void {
  einkActive.value = enabled
  if (typeof document === 'undefined') return
  if (enabled) document.documentElement.setAttribute(EINK_ATTRIBUTE, '')
  else document.documentElement.removeAttribute(EINK_ATTRIBUTE)
  if (!installed && typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    installed = true
    const original = window.matchMedia.bind(window)
    window.matchMedia = (query: string) => original(einkActive.value ? rewriteMotionQuery(query) : query)
  }
}

export function readStoredEink(): string | null {
  try {
    return window.localStorage.getItem(EINK_STORAGE_KEY)
  } catch {
    return null
  }
}

/** The settings switch: applies the mode now and keeps the choice on this device. */
export function setEink(enabled: boolean): void {
  applyEink(enabled)
  writeStoredEink(enabled)
}

export function writeStoredEink(enabled: boolean): void {
  try {
    window.localStorage.setItem(EINK_STORAGE_KEY, enabled ? '1' : '0')
  } catch {
    // Storage blocked: the mode still applies for this session.
  }
}
