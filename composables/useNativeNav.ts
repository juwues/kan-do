/**
 * The web half of the native Liquid Glass app bar in the iOS app (#1332). Called once from AppNav.
 *
 * Only in the iOS app outside e-ink, and only while the native layer's message handler exists (iOS 26+,
 * `KandoGlassBar.swift`): a frame loop reads the bar (`readNativeNavState`) and posts it as JSON whenever it changed.
 * The native layer draws the glass at those boxes and calls back through `window.__kandoNativeNav`:
 * - `attach()`: the layer is installed (it may come after this page loaded), start posting
 * - `shown(veil)`: the layer drew its first state; only then the web bar stops painting (`html[data-native-nav]`), so no
 *   frame shows no bar, and a layer that never draws leaves the web bar as it is (#1330). `veil === true`: the layer
 *   also draws the blur behind the bar (#1358), so the web's CSS blur stops painting (`html[data-native-veil]`) while a
 *   veil is posted; a layer without it (no filter, an older build calling `shown()`) leaves the CSS blur
 * - `tap(id)`: a native tap or scrub release clicks the web element, so routing and panels run unchanged; only ids of
 *   the last posted state are clicked
 * Without the handler (web, desktop, Android, iOS before 26) nothing runs and nothing is hidden.
 */
import { onBeforeUnmount, onMounted, type Ref } from 'vue'
import { isIOSApp } from '~/utils/mobileApp'
import { NATIVE_NAV_HANDLER, readNativeNavState, tapTarget, type NativeNavState, type Rgb } from '~/lib/nativeNav'

interface MessageHandler { postMessage: (message: string) => void }
export interface NativeNavBridge {
  attach: () => void
  shown: (veil?: unknown) => void
  tap: (id: unknown) => boolean
}
type NativeNavWindow = Window & {
  webkit?: { messageHandlers?: Record<string, MessageHandler | undefined> }
  __kandoNativeNav?: NativeNavBridge
}

const rgbCache = new Map<string, Rgb | null>()
let colorCtx: CanvasRenderingContext2D | null | undefined
/** Any computed CSS colour (oklch, color(), rgb) as sRGB bytes, read back from a 1×1 canvas */
function colorToRgb(color: string): Rgb | null {
  if (rgbCache.has(color)) return rgbCache.get(color)!
  if (colorCtx === undefined) colorCtx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
  let rgb: Rgb | null = null
  if (colorCtx) {
    colorCtx.clearRect(0, 0, 1, 1)
    colorCtx.fillStyle = color
    colorCtx.fillRect(0, 0, 1, 1)
    const [r = 0, g = 0, b = 0] = colorCtx.getImageData(0, 0, 1, 1).data
    rgb = [r, g, b]
  }
  rgbCache.set(color, rgb)
  return rgb
}

export function useNativeNav(navEl: Ref<HTMLElement | null>) {
  if (!import.meta.client || !isIOSApp()) return
  const win = window as NativeNavWindow
  const root = document.documentElement
  const handler = () => win.webkit?.messageHandlers?.[NATIVE_NAV_HANDLER]

  let frameId = 0
  let shown = false
  let nativeVeil = false
  let last: NativeNavState | null = null
  let lastText = ''

  function post(state: NativeNavState) {
    const text = JSON.stringify(state)
    if (text === lastText) return
    lastText = text
    last = state
    handler()?.postMessage(text)
  }

  function frame() {
    frameId = requestAnimationFrame(frame)
    if (!handler()) return
    // E-ink keeps its solid lines (app-nav.css): no glass, the web bar paints
    if (root.hasAttribute('data-eink')) {
      if (shown) setShown(false)
      post(readNativeNavState(null, document, colorToRgb, true))
      return
    }
    const state = readNativeNavState(navEl.value, document, colorToRgb, !shown)
    post(state)
    setVeil(shown && nativeVeil && !!state.veil)
  }

  function setVeil(next: boolean) {
    if (next === root.hasAttribute('data-native-veil')) return
    if (next) root.setAttribute('data-native-veil', '')
    else root.removeAttribute('data-native-veil')
  }

  function setShown(next: boolean) {
    shown = next
    if (next) root.setAttribute('data-native-nav', '')
    else root.removeAttribute('data-native-nav')
    if (!next) {
      nativeVeil = false
      setVeil(false)
    }
  }

  function start() {
    if (frameId || !handler()) return
    frameId = requestAnimationFrame(frame)
  }

  const bridge: NativeNavBridge = {
    attach: start,
    shown(veil) {
      if (!frameId || root.hasAttribute('data-eink')) return
      nativeVeil = veil === true
      setShown(true)
      // The native blur drew with this state: the CSS blur stops in the same frame
      setVeil(nativeVeil && !!last?.veil)
    },
    tap(id) {
      const target = tapTarget(navEl.value, last, id)
      target?.click()
      return !!target
    },
  }

  onMounted(() => {
    win.__kandoNativeNav = bridge
    start()
  })

  onBeforeUnmount(() => {
    if (frameId) cancelAnimationFrame(frameId)
    frameId = 0
    post(readNativeNavState(null, document, colorToRgb, true))
    setShown(false)
    if (win.__kandoNativeNav === bridge) delete win.__kandoNativeNav
  })
}
