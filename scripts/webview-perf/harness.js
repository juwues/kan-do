/*
 * In-page frame-timing harness for the webview profile (docs/perf/2026-12-webview-drag-profile.md). Served by
 * `scripts/webview-perf/server.mjs`, which injects it into the app's HTML; the same file runs in WKWebView (sandboxed
 * `tauri dev`) and in Chromium (Playwright), so both engines are measured the same way. Never part of the app bundle.
 *
 * It reads its plan from GET /__perf/config, runs the scenarios on the board and POSTs every result to /__perf/report.
 *
 * Per frame (requestAnimationFrame is wrapped while the harness runs):
 *   start   the first rAF callback of the frame
 *   script  time inside the rAF callbacks themselves (dnd-kit's move handler)
 *   jsEnd   when the last microtask after the frame's callbacks ran (Vue's render flush, dnd-kit's signal effects)
 *   forced  (split mode) time inside layout-reading DOM calls during the JS phase (getBoundingClientRect,
 *           elementFromPoint, offset/client/scroll getters, getComputedStyle): the style recalc, layout and hit
 *           tests that JS forces. Wrapped only in split mode, so the plain runs carry no wrapper cost.
 *   mutate  (split mode) time inside DOM writes (attributes, classes, inline style, node moves); an engine that
 *           invalidates style eagerly pays for that inside the write
 *   other   (split mode) time inside other DOM calls a sort step makes (Web Animations, selector queries, DOM order)
 *   end     a MessageChannel task posted from the frame's first callback: it runs once the rendering update
 *           (style, layout, paint, layer commit) has finished, so end - start is the frame's main-thread time
 * `api`/`apiCalls` (split mode): per DOM API, the time in it and the number of calls in the frame. A style flush is charged to
 * whichever API triggers it, so the time alone misleads (#1135: a patched `getAnimations` cost the same); the count tells them apart.
 * `config.dropRules` (a regex source, `--drop-rules`): before the settle wait every style rule whose selector matches is
 * deleted (`dropRules.mjs`, served as `window.__perfDropRules`) and the env report carries `droppedRules`.
 * Derived: js = jsEnd - start (script + microtasks), render = end - jsEnd (the engine's own style/layout left over,
 * compositing, painting, commit), pure script = js - forced - mutate - other.
 */
;(() => {
  if (window.__perfHarness) return
  window.__perfHarness = true
  const now = () => performance.now()
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
  const post = (path, body) => fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const log = message => post('/__perf/log', { message: String(message) }).catch(() => {})
  window.addEventListener('error', event => log(`error: ${event.message}`))

  // ---- rAF wrapper ---------------------------------------------------------------------------------------------------
  const nativeRaf = window.requestAnimationFrame.bind(window)
  let frame = null // the frame being measured
  let recorder = null // { split, frames: [] } while a scenario records

  function frameStart(ts) {
    frame = { ts, start: now(), cbs: [], script: 0, jsEnd: 0, forced: 0, forcedCalls: 0, mutate: 0, other: 0, api: {}, apiCalls: {}, end: 0 }
    const current = frame
    const channel = new MessageChannel()
    channel.port1.onmessage = () => {
      current.end = now()
      if (recorder) recorder.frames.push(current)
    }
    channel.port2.postMessage(0)
  }

  window.requestAnimationFrame = callback => nativeRaf((ts) => {
    if (!frame || frame.ts !== ts) frameStart(ts)
    const current = frame
    const t0 = now()
    try {
      callback(ts)
    } finally {
      const t1 = now()
      current.script += t1 - t0
      if (current.cbs.length < 6) current.cbs.push(`${callback.name || 'anon'}:${(t1 - t0).toFixed(2)}@${(t0 - current.start).toFixed(1)}`)
      // queued after the callback's own microtasks: the last one to run marks the end of the frame's JS phase
      queueMicrotask(() => (current.jsEnd = now()))
    }
  })

  // split mode: time inside DOM reads that force style, layout or a hit test (`forced`), and inside DOM writes
  // (`mutate`: an engine that invalidates style eagerly pays for it inside the write), per API in `api`
  let inside = false
  const timed = (fn, label, kind = 'forced') => function (...args) {
    if (!recorder?.split || inside || !frame || frame.end) return fn.apply(this, args)
    inside = true
    const t0 = now()
    try {
      return fn.apply(this, args)
    } finally {
      const ms = now() - t0
      frame[kind] += ms
      if (kind === 'forced') frame.forcedCalls++
      frame.api[label] = (frame.api[label] ?? 0) + ms
      frame.apiCalls[label] = (frame.apiCalls[label] ?? 0) + 1
      inside = false
    }
  }
  for (const [proto, name] of [[Element.prototype, 'getBoundingClientRect'], [Element.prototype, 'getClientRects'], [Document.prototype, 'elementFromPoint'], [Document.prototype, 'elementsFromPoint']]) {
    proto[name] = timed(proto[name], name)
  }
  window.getComputedStyle = timed(window.getComputedStyle, 'getComputedStyle')
  for (const [proto, names] of [[HTMLElement.prototype, ['offsetWidth', 'offsetHeight', 'offsetTop', 'offsetLeft', 'offsetParent']], [Element.prototype, ['clientWidth', 'clientHeight', 'scrollTop', 'scrollLeft', 'scrollWidth', 'scrollHeight']]]) {
    for (const name of names) {
      const descriptor = Object.getOwnPropertyDescriptor(proto, name)
      if (descriptor?.get) Object.defineProperty(proto, name, { ...descriptor, get: timed(descriptor.get, name) })
    }
  }
  // further DOM calls a sort step may make: Web Animations (getAnimations can flush style), selector queries, DOM order
  for (const [proto, names] of [
    [Element.prototype, ['animate', 'getAnimations', 'matches', 'closest', 'querySelector', 'querySelectorAll']],
    [Document.prototype, ['getAnimations', 'querySelector', 'querySelectorAll']],
    [Node.prototype, ['compareDocumentPosition', 'contains']],
  ]) {
    for (const name of names) if (typeof proto[name] === 'function') proto[name] = timed(proto[name], `${proto === Document.prototype ? 'document.' : ''}${name}`, 'other')
  }
  const writes = [
    [Element.prototype, ['setAttribute', 'removeAttribute', 'toggleAttribute', 'before', 'after', 'append', 'prepend', 'remove', 'replaceWith', 'moveBefore']],
    [Node.prototype, ['insertBefore', 'appendChild', 'removeChild', 'replaceChild']],
    [DOMTokenList.prototype, ['add', 'remove', 'toggle', 'replace']],
    [CSSStyleDeclaration.prototype, ['setProperty', 'removeProperty']],
  ]
  for (const [proto, names] of writes) {
    for (const name of names) if (typeof proto[name] === 'function') proto[name] = timed(proto[name], `${proto === DOMTokenList.prototype ? 'classList.' : ''}${name}`, 'mutate')
  }
  for (const [proto, name] of [[Element.prototype, 'className'], [Node.prototype, 'textContent'], [Node.prototype, 'nodeValue'], [CharacterData.prototype, 'data']]) {
    const descriptor = Object.getOwnPropertyDescriptor(proto, name)
    if (descriptor?.set) Object.defineProperty(proto, name, { ...descriptor, set: timed(descriptor.set, `${name}=`, 'mutate') })
  }

  // ---- pointer -------------------------------------------------------------------------------------------------------
  const pointer = (type, x, y, target = document.body) => {
    const down = type === 'pointerdown'
    const up = type === 'pointerup'
    target.dispatchEvent(new PointerEvent(type, {
      bubbles: true, cancelable: true, composed: true, pointerId: 1, pointerType: 'mouse', isPrimary: true,
      clientX: x, clientY: y, screenX: x, screenY: y, button: down || up ? 0 : -1, buttons: up ? 0 : 1, view: window,
    }))
  }
  const center = (el) => {
    const r = el.getBoundingClientRect()
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, height: r.height, top: r.top }
  }
  const afterFrame = () => new Promise((resolve) => {
    window.requestAnimationFrame(() => {
      const channel = new MessageChannel()
      channel.port1.onmessage = () => resolve()
      channel.port2.postMessage(0)
    })
  })

  /** Moves the pointer along `path` (one point per frame, dispatched between frames like real input). */
  async function drive(path, split) {
    recorder = { split, frames: [], dispatch: [] }
    for (const [x, y] of path) {
      await afterFrame()
      const t0 = now()
      pointer('pointermove', x, y)
      recorder.dispatch.push(now() - t0)
    }
    await afterFrame()
    const recorded = recorder
    recorder = null
    return recorded
  }

  const cards = selector => [...document.querySelectorAll(`${selector} .task-wrapper`)]
  const line = (a, b, steps) => Array.from({ length: steps }, (_, i) => [a.x + (b.x - a.x) * (i + 1) / steps, a.y + (b.y - a.y) * (i + 1) / steps])

  async function drag(kind, split, steps) {
    // every drag starts from the top of an unscrolled board, away from the edge auto-scroll zones
    for (const el of [document.scrollingElement, ...document.querySelectorAll('.board-container, .board, [id$="-list"], .task-list')]) {
      if (el && el.scrollTop) el.scrollTop = 0
    }
    await sleep(300)
    const open = cards('#column-open-list')
    const source = open[0]
    if (!source) throw new Error('no Offen card')
    const from = center(source)
    let to
    if (kind === 'cross') {
      const list = document.querySelector('#column-waiting-list').getBoundingClientRect()
      to = { x: list.left + list.width / 2, y: list.top + 70 }
    } else {
      const fits = open.filter(card => center(card).y < innerHeight - 140)
      const target = fits[Math.min(3, fits.length - 1)]
      to = { x: from.x, y: center(target).y + 8 }
    }
    const countsBefore = { open: open.length, waiting: cards('#column-waiting-list').length }
    const firstId = source.querySelector('[data-task-id]')?.getAttribute('data-task-id') ?? source.textContent.slice(0, 40)
    pointer('pointerdown', from.x, from.y, document.elementFromPoint(from.x, from.y) ?? source)
    // a few small moves first: past dnd-kit's 5 px activation distance, then a held moment (real hands pause too)
    const start = await drive([[from.x + 3, from.y + 3], [from.x + 8, from.y + 8], [from.x + 12, from.y + 12]], false)
    const dragging = !!document.querySelector('.board.dragging')
    performance.mark('perf:move-start')
    const moved = await drive(line({ x: from.x + 12, y: from.y + 12 }, to, steps), split)
    performance.mark('perf:move-end')
    const held = await drive(Array.from({ length: 10 }, () => [to.x, to.y]), false)
    const placeholderList = document.querySelector('.kando-dnd-dragged')?.closest('[id$="-list"]')?.id ?? null
    const overlays = [...document.querySelectorAll('[role="dialog"], [data-slot="viewport"] li')].length
    const t0 = now()
    pointer('pointerup', to.x, to.y)
    const upMs = now() - t0
    // the drop: the set-down motion and the store write (record frames until the board is calm)
    recorder = { split: false, frames: [] }
    await sleep(700)
    const drop = recorder
    recorder = null
    await sleep(800)
    const countsAfter = { open: cards('#column-open-list').length, waiting: cards('#column-waiting-list').length }
    const firstAfter = cards('#column-open-list')[0]
    const firstIdAfter = firstAfter?.querySelector('[data-task-id]')?.getAttribute('data-task-id') ?? firstAfter?.textContent.slice(0, 40)
    return {
      split, dragging, placeholderList, overlays, from, to, countsBefore, countsAfter, reordered: firstIdAfter !== firstId, upMs,
      activation: summary(start.frames), held: summary(held.frames),
      frames: moved.frames.map(pick), dispatch: moved.dispatch, drop: summary(drop.frames),
    }
  }
  const pick = f => ({ cbs: f.end - f.start > 12 ? f.cbs : undefined, ts: f.ts, busy: f.end - f.start, js: (f.jsEnd || f.start) - f.start, script: f.script, forced: f.forced, forcedCalls: f.forcedCalls, mutate: f.mutate, other: f.other, api: f.api, apiCalls: f.apiCalls })
  const summary = (frames) => {
    const busy = frames.map(f => f.end - f.start).sort((a, b) => a - b)
    return { n: frames.length, median: busy[Math.floor(busy.length / 2)] ?? 0, max: busy.at(-1) ?? 0 }
  }

  // ---- scenarios -----------------------------------------------------------------------------------------------------
  async function rafIdle(seconds) {
    const stamps = []
    const end = now() + seconds * 1000
    while (now() < end) stamps.push(await new Promise(resolve => nativeRaf(resolve)))
    return { stamps }
  }

  /** A resting board: no rAF of ours. A MessageChannel ping-pong sees every other main-thread task as a gap. */
  async function rest(seconds) {
    const gaps = []
    let mutations = 0
    const observer = new MutationObserver(records => { mutations += records.length })
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true })
    const animations = []
    const perSecond = []
    const sampler = setInterval(() => animations.push(document.getAnimations().filter(a => a.playState === 'running').length), 1000)
    await new Promise((resolve) => {
      const channel = new MessageChannel()
      const stop = now() + seconds * 1000
      let last = now()
      let iterations = 0
      let second = Math.floor(now() / 1000)
      channel.port1.onmessage = () => {
        const t = now()
        // WebKit coarsens performance.now() to 1 ms, so gaps alone cannot see sub-ms work: the loop's iteration count
        // per second (against a board at rest without that work) is the resolution-free measure
        if (Math.floor(t / 1000) !== second) {
          perSecond.push(iterations)
          second = Math.floor(t / 1000)
        }
        const gap = t - last
        if (gap > 0.5) gaps.push([Math.round(last * 100) / 100, Math.round(gap * 100) / 100])
        last = t
        iterations++
        if (t < stop) channel.port2.postMessage(0)
        else resolve(iterations)
      }
      channel.port2.postMessage(0)
    })
    clearInterval(sampler)
    observer.disconnect()
    const counts = perSecond.slice(1).map((n, i) => n - perSecond[i])
    const overlayLit = !!document.querySelector('[data-focus-lit]')
    return { seconds, overlayLit, gaps: gaps.filter(([, gap]) => gap > 1.5), iterationsPerS: counts, mutations, animations }
  }

  async function ready() {
    for (let i = 0; i < 600; i++) {
      if (document.querySelector('#column-open-list .task-wrapper')) return true
      await sleep(100)
    }
    return false
  }

  async function main() {
    let config
    try {
      config = await (await fetch('/__perf/config')).json()
    } catch {
      return
    }
    if (!config?.scenarios?.length) return
    if (!(await ready())) return post('/__perf/report', { label: config.label, error: 'board did not render', url: location.href, html: document.body.innerText.slice(0, 400) })
    // `--drop-rules` (#1160): delete the style rules whose selector matches, before the settle wait and the drags
    let dropped
    if (config.dropRules) {
      try {
        dropped = window.__perfDropRules(document, config.dropRules)
      } catch (error) {
        return post('/__perf/report', { label: config.label, error: `--drop-rules ${config.dropRules}: ${error}` })
      }
    }
    await sleep(config.settleMs ?? 4000)
    const env = {
      ...(dropped ? { droppedRules: dropped } : {}),
      ua: navigator.userAgent, dpr: devicePixelRatio, viewport: [innerWidth, innerHeight], nodes: document.querySelectorAll('*').length,
      cards: document.querySelectorAll('.task-wrapper').length, visibility: document.visibilityState, hasFocus: document.hasFocus(),
      entryTypes: typeof PerformanceObserver !== 'undefined' ? PerformanceObserver.supportedEntryTypes : [],
      tauri: !!window.__TAURI_INTERNALS__,
    }
    await post('/__perf/report', { label: config.label, scenario: 'env', result: env })
    for (const scenario of config.scenarios) {
      let result
      try {
        if (scenario.name === 'raf') result = await rafIdle(scenario.seconds ?? 4)
        else if (scenario.name === 'rest') result = await rest(scenario.seconds ?? 10)
        else if (scenario.name === 'blur') {
          // the app in the background (the all-day state): useFocusOverlay lights the overlay on window blur
          window.dispatchEvent(new Event('blur'))
          await sleep(1000)
          result = { overlayLit: !!document.querySelector('[data-focus-lit]') }
        }
        else if (scenario.name === 'drag') result = await drag(scenario.kind, !!scenario.split, scenario.steps ?? 90)
        else result = { error: `unknown scenario ${scenario.name}` }
      } catch (error) {
        result = { error: String(error?.stack ?? error) }
      }
      await post('/__perf/report', { label: config.label, scenario: scenario.id ?? scenario.name, result })
      await sleep(scenario.pauseMs ?? 1500)
    }
    await post('/__perf/report', { label: config.label, scenario: 'done', result: {} })
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', main)
  else main()
})()
