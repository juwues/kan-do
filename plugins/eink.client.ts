/**
 * @module eink
 * @description Switches the e-ink display mode on or off before the first render (utils/eink.ts, DESIGN.md "E-ink mode").
 * `enforce: 'pre'` so no later plugin reads a motion query before the override is in place. The app is a client-only SPA,
 * so setting `html[data-eink]` here is before the first paint of any app UI.
 */
import { isOverlayWindow } from '~/lib/overlayWindow'
import { EINK_QUERY_PARAM, applyEink, readStoredEink, resolveEink, writeStoredEink } from '~/utils/eink'
import { isAndroidApp } from '~/utils/mobileApp'

export default defineNuxtPlugin({
  name: 'eink',
  enforce: 'pre',
  setup() {
    if (isOverlayWindow()) return // the floating Now window is a fixed pill with no settings of its own
    const { enabled, persist } = resolveEink({
      queryParam: new URL(window.location.href).searchParams.get(EINK_QUERY_PARAM),
      stored: readStoredEink(),
      android: isAndroidApp(),
    })
    applyEink(enabled)
    if (persist) writeStoredEink(enabled)
  },
})
