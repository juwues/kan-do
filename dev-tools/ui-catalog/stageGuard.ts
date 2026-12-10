/**
 * @module stageGuard
 * @description The guards that keep the overlays on `/ui`'s stages inert to the app and to each other (#1154, D3). A stage
 * (`OverlayStage.vue`, `data-kd-stage`) holds a real app overlay, open; nothing it offers may reach real data, and no
 * interaction on the page may close it, except an activation or Escape inside its own stage, which closes that example
 * (the stage reopens it after a beat).
 *
 * - `activationTarget`: what a click inside a stage activates (a button, a link, a menu item, a list option; a synthetic
 *   click from Enter or Space is a click too). Choices that only change the form inside the overlay (radio, checkbox,
 *   switch, tab, a combobox or a submenu trigger) are not activations: they stay usable, so a sample can be tried out.
 * - `installStageDismissGuard`: one page-wide guard while any stage is mounted. reka dismisses a layer on a pointer-down or
 *   focus outside it and on Escape for the top layer, wherever the focus is; with many stages open, a click in one stage
 *   is "outside" for every other. The guard cancels those outside events (reka checks `defaultPrevented`) while every
 *   open layer is a staged one, and an Escape outside every stage when the top layer is staged. An app layer of the
 *   catalog itself (a menu of the page) keeps its own dismissal: while one is open, nothing is cancelled.
 * - `recentTab`: whether focus moved by the Tab key just now; a stage lets only such focus (or focus after a pointer or a
 *   key inside it) in, so an overlay that focuses itself on mount never takes the page's focus.
 *
 * Dev tool only: `/ui` is removed from every shipped build.
 */

/** Marks a stage's root element. */
export const STAGE_SELECTOR = '[data-kd-stage]'

const ACTIVATION = 'button, a[href], input[type="submit"], input[type="button"], input[type="reset"], [role^="menuitem"], [role="option"]'
/** Changes a value inside the overlay or opens a part of it: no action of the app. */
const POPUP = '[aria-haspopup]:not([aria-haspopup="false"])'
const SELECTION = `[role="radio"], [role="checkbox"], [role="switch"], [role="tab"], [role="combobox"], ${POPUP}`
const SELECTION_WITHOUT_POPUPS = '[role="radio"], [role="checkbox"], [role="switch"], [role="tab"], [role="combobox"]'

/**
 * The element a click on `target` activates inside `root`, or `null` when the click activates nothing there. A trigger of a popup
 * opens a part of the overlay and is no activation on a stage; `popups` (a block with `inertActions`, #1165) counts it as one:
 * the popup would portal to <body>, outside the sample, where its rows reach the app (the app bar's Mehr panel).
 */
export function activationTarget(target: EventTarget | null, root: Element, { popups = false }: { popups?: boolean } = {}): Element | null {
  if (!(target instanceof Element) || !root.contains(target)) return null
  const element = target.closest(ACTIVATION)
  if (!element || !root.contains(element)) return null
  if (element.matches(popups ? SELECTION_WITHOUT_POPUPS : SELECTION)) return null
  return element
}

const POINTER_DOWN_OUTSIDE = 'dismissableLayer.pointerDownOutside'
const FOCUS_OUTSIDE = 'dismissableLayer.focusOutside'
const LAYER = '[data-dismissable-layer]'

/** Every open reka layer sits inside a stage (none of the page's own menus or dialogs is open). */
function onlyStagedLayers(doc: Document): boolean {
  return Array.from(doc.querySelectorAll(LAYER)).every(layer => layer.closest(STAGE_SELECTOR))
}

/** reka's top layer is the one opened last; staged layers portal into their stage, the page's own ones to the end of <body>. */
function topLayerIsStaged(doc: Document): boolean {
  const layers = doc.querySelectorAll(LAYER)
  const top = layers[layers.length - 1]
  return Boolean(top?.closest(STAGE_SELECTOR))
}

let installs = 0
let lastTabAt = Number.NEGATIVE_INFINITY
let uninstall: (() => void) | null = null

/** Focus that moved by Tab (or Shift+Tab) within this many ms counts as the user's own. */
const TAB_WINDOW_MS = 300

/** Whether the user pressed Tab a moment ago (the focus that follows is theirs, not an overlay's own). */
export function recentTab(now = performance.now()): boolean {
  return now - lastTabAt < TAB_WINDOW_MS
}

/** Installs the page-wide guard (once for all stages) and returns its release; the last release removes it. */
export function installStageDismissGuard(win: Window = window): () => void {
  installs += 1
  if (installs === 1) {
    const doc = win.document
    const cancelOutside = (event: Event) => {
      if (onlyStagedLayers(doc)) event.preventDefault()
    }
    const onKeydown = (event: KeyboardEvent) => {
      if (event.key === 'Tab') lastTabAt = performance.now()
      if (event.key !== 'Escape') return
      // Escape inside a stage is that stage's (it closes its example itself); outside every stage it closes nothing staged
      const inStage = event.target instanceof Element && event.target.closest(STAGE_SELECTOR)
      if (!inStage && topLayerIsStaged(doc)) event.preventDefault()
    }
    win.addEventListener(POINTER_DOWN_OUTSIDE, cancelOutside, true)
    win.addEventListener(FOCUS_OUTSIDE, cancelOutside, true)
    win.addEventListener('keydown', onKeydown, true)
    uninstall = () => {
      win.removeEventListener(POINTER_DOWN_OUTSIDE, cancelOutside, true)
      win.removeEventListener(FOCUS_OUTSIDE, cancelOutside, true)
      win.removeEventListener('keydown', onKeydown, true)
    }
  }
  let released = false
  return () => {
    if (released) return
    released = true
    installs -= 1
    if (installs === 0) {
      uninstall?.()
      uninstall = null
    }
  }
}
