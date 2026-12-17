/**
 * The native Liquid Glass app bar of the iOS app (#1332): the web half's pure part.
 *
 * In the iOS app (iOS 26+) a native layer over the WKWebView (`src-tauri/gen/apple/Sources/app/KandoGlassBar.swift`)
 * draws the app bar in the system's Liquid Glass. The web bar (`AppNav`) stays the one source of layout, state, focus
 * and the accessibility tree: `readNativeNavState` reads its live boxes and state, `useNativeNav` posts them to the
 * native layer when they change and answers its taps. This file holds what needs no browser loop, so it is unit-tested.
 */

/** The message handler the native layer adds to the web view's user content controller */
export const NATIVE_NAV_HANDLER = 'kandoNativeNav'

/** The bar's parts the native layer may tap: places, ⋯ and the view trigger (their `data-testid`) */
export const NATIVE_NAV_PLACE_PREFIX = 'app-nav-place-'
export const NATIVE_NAV_MORE_ID = 'app-nav-more'
export const NATIVE_NAV_VIEW_ID = 'view-trigger'

export interface NavBox { x: number, y: number, w: number, h: number }
export type Rgb = [number, number, number]

/** Icon keys the native layer maps to SF Symbols (the web's Lucide icons in AppNav's PLACE_ICONS) */
export type NativeNavIcon = 'recap' | 'all' | 'board' | 'statistics' | 'settings' | 'trash'

export interface NativeNavPlace {
  id: string
  label: string
  icon: NativeNavIcon
  selected: boolean
  box: NavBox
  /** The web's fades below the pill (the third segment growing in, Rückblick leaving) */
  opacity: number
}

export interface NativeNavButton {
  id: string
  label: string
  box: NavBox
  open: boolean
  /** The status dot (⋯: a failing source; view: options changed) and its colour */
  dot: Rgb | null
}

export interface NativeNavState {
  /** The bar is on screen and no modal surface (sheet, dialog, drawer) covers the page */
  visible: boolean
  /** The web's fades of the whole bar (card drag, the new-day recap stepping back) */
  opacity: number
  /** Icons over the labels (phone); the iPad's top bar shows labels only */
  icons: boolean
  /** The labels' size in CSS px (= points) */
  fontSize: number
  /** The selected place's colour */
  tint: Rgb | null
  pill: NavBox | null
  indicator: { box: NavBox, opacity: number } | null
  places: NativeNavPlace[]
  more: NativeNavButton | null
  view: NativeNavButton | null
  /** The bar element with keyboard focus (`:focus-visible`), so the native layer draws the ring the hidden web bar cannot */
  focused: string | null
  /** The web still paints its own bar and waits for the native layer's first draw (`shown()`) */
  waiting: boolean
}

/** Turns any CSS colour the browser computed into sRGB bytes (a canvas in the app, a stub in tests); null when unknown */
export type ColorToRgb = (color: string) => Rgb | null

const round1 = (n: number) => Math.round(n * 10) / 10
const round2 = (n: number) => Math.round(n * 100) / 100

function boxOf(el: Element): NavBox {
  const r = el.getBoundingClientRect()
  return { x: round1(r.x), y: round1(r.y), w: round1(r.width), h: round1(r.height) }
}

function opacityOf(el: Element): number {
  const value = Number.parseFloat(getComputedStyle(el).opacity)
  return Number.isFinite(value) ? value : 1
}

/** The product of the opacities from `el` up to and including `stop`: the web's fades run on its own timeline */
export function opacityUpTo(el: Element, stop: Element): number {
  let product = 1
  for (let node: Element | null = el; node; node = node.parentElement) {
    product *= opacityOf(node)
    if (node === stop) break
  }
  return round2(product)
}

/** A modal surface is open (a sheet, dialog, alert or drawer): a stock tab bar is covered by sheets, so the glass bar hides. Popovers (the Mehr and view panels) are not modal */
export function isModalOpen(doc: Document): boolean {
  return Array.from(doc.querySelectorAll('[role="dialog"], [role="alertdialog"]')).some((dialog) => {
    if (dialog.closest('[data-reka-popper-content-wrapper]')) return false
    const r = dialog.getBoundingClientRect()
    return r.width > 0 && r.height > 0 && getComputedStyle(dialog).visibility !== 'hidden'
  })
}

function iconOf(place: HTMLElement): NativeNavIcon | null {
  const id = place.dataset.testid ?? ''
  if (id === `${NATIVE_NAV_PLACE_PREFIX}more`) {
    const icon = place.querySelector('[data-icon]')?.getAttribute('data-icon') ?? ''
    if (icon.includes('trash')) return 'trash'
    if (icon.includes('settings')) return 'settings'
    return null
  }
  const key = id.slice(NATIVE_NAV_PLACE_PREFIX.length)
  return key === 'recap' || key === 'all' || key === 'board' || key === 'statistics' ? key : null
}

/** The dot's colour when a status chip shows on the button (Nuxt UI `UChip`, its `base` slot) */
function dotOf(button: Element, toRgb: ColorToRgb): Rgb | null {
  const chip = button.querySelector('[data-slot="base"]')
  if (!chip) return null
  return toRgb(getComputedStyle(chip).backgroundColor) ?? [0, 0, 0]
}

function buttonOf(button: HTMLElement | null, id: string, toRgb: ColorToRgb): NativeNavButton | null {
  if (!button) return null
  return {
    id,
    label: button.getAttribute('aria-label') ?? '',
    box: boxOf(button),
    open: button.classList.contains('is-open'),
    dot: dotOf(button, toRgb),
  }
}

/**
 * Reads the live state of the web bar for the native layer. `nav` is AppNav's root (`null` while the route hides the
 * bar). The web decides every state; this only reports what it shows.
 */
export function readNativeNavState(nav: HTMLElement | null, doc: Document, toRgb: ColorToRgb, waiting: boolean): NativeNavState {
  const empty: NativeNavState = {
    visible: false, opacity: 0, icons: false, fontSize: 0, tint: null, pill: null, indicator: null,
    places: [], more: null, view: null, focused: null, waiting,
  }
  if (!nav) return empty
  const pill = nav.querySelector<HTMLElement>('[data-testid="app-nav-pill"]')
  if (!pill) return { ...empty, visible: !isModalOpen(doc) }

  const placeEls = Array.from(pill.querySelectorAll<HTMLElement>('a.app-nav-place'))
  const places: NativeNavPlace[] = []
  for (const el of placeEls) {
    const icon = iconOf(el)
    if (!icon) continue
    places.push({
      id: el.dataset.testid ?? '',
      label: (el.textContent ?? '').trim(),
      icon,
      selected: el.getAttribute('aria-current') === 'page',
      box: boxOf(el),
      opacity: opacityUpTo(el, pill),
    })
  }
  const selected = placeEls.find(el => el.getAttribute('aria-current') === 'page')
  const firstIcon = placeEls[0]?.querySelector('.app-nav-place-icon')
  const indicator = pill.querySelector('.app-nav-indicator')
  const active = doc.activeElement
  const focused = active instanceof HTMLElement && nav.contains(active) && active.matches(':focus-visible')
    ? (active.dataset.testid ?? null)
    : null

  return {
    visible: !isModalOpen(doc),
    opacity: opacityUpTo(pill, nav),
    icons: !!firstIcon && getComputedStyle(firstIcon).display !== 'none',
    fontSize: placeEls[0] ? round1(Number.parseFloat(getComputedStyle(placeEls[0]).fontSize) || 0) : 0,
    tint: selected ? toRgb(getComputedStyle(selected).color) : null,
    pill: boxOf(pill),
    indicator: indicator ? { box: boxOf(indicator), opacity: round2(opacityOf(indicator)) } : null,
    places,
    more: buttonOf(nav.querySelector<HTMLElement>(`[data-testid="${NATIVE_NAV_MORE_ID}"]`), NATIVE_NAV_MORE_ID, toRgb),
    view: buttonOf(nav.querySelector<HTMLElement>(`[data-testid="${NATIVE_NAV_VIEW_ID}"]`), NATIVE_NAV_VIEW_ID, toRgb),
    focused,
    waiting,
  }
}

/** The ids a native tap may click: only what the last posted state named, so the native side cannot click anything else */
export function tappableIds(state: NativeNavState | null): Set<string> {
  const ids = new Set<string>()
  if (!state?.visible) return ids
  for (const place of state.places) ids.add(place.id)
  if (state.more) ids.add(state.more.id)
  if (state.view) ids.add(state.view.id)
  return ids
}

/**
 * The web element a native tap clicks, or null when the id was not in the last state, is not in the bar, or sits in a
 * segment that is leaving (`inert` while it shrinks: `.click()` would ignore that, a web tap does not reach it)
 */
export function tapTarget(nav: HTMLElement | null, state: NativeNavState | null, id: unknown): HTMLElement | null {
  if (!nav || typeof id !== 'string' || !tappableIds(state).has(id)) return null
  const target = Array.from(nav.querySelectorAll<HTMLElement>('[data-testid]')).find(el => el.dataset.testid === id)
  return target && !target.closest('[inert]') ? target : null
}
