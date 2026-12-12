#!/usr/bin/env node
/**
 * Opt-in per-frame box probe for motions that depend on the frames, not on the endpoints (#1160). NOT part of `test:e2e`
 * or the pre-merge gate, and it judges nothing (`motion:film` and `tests/e2e/motion-guard.spec.ts` do): it shows what
 * the boxes did, frame by frame, the way the hand-made probe of #1131 found the board glide's skew.
 *
 *   npm run motion:probe -- --out <dir> [--base http://localhost:3101] [--flow card-to-done|<path to a module>]
 *                           [--selectors "#__nuxt,.task-list"] [--width 1280] [--height 900]
 *
 * Needs a running server (production build: `npm run shots:server -- prod --port <free>`) and the repo's playwright
 * chromium. The sampler (requestAnimationFrame, real time, not seeked: the glide of #1131 skewed inside its own
 * animate loop) starts before the flow's trigger and stops once no script animation runs. Output: `<out>/<flow>-<width>.json`
 * (per frame `t` in ms since the sampler started, per probed element its `[x, y, width, height]`, y in page coordinates)
 * and a table on stdout of the frames in which any box changed: `height@y` per element, plus ` x<n> w<n>` once its x or width differs from its first frame. Exit 0 on a finished run, 1 on
 * a usage error (no `--out`, unknown flow, unreachable base, a selector set that matched nothing at all).
 *
 * Flows: `card-to-done` (the #1131 case: the first Offen card moves to Erledigt through its context menu ("Als erledigt markieren"), i.e.
 * `moveOrSwapToStatus`, which re-lays the board through the glide of `composables/useBoardGlide.ts`). A custom flow is a
 * module whose default export is `async (page, base) => { ... }`; the page is loaded and the sampler runs while it does.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { chromium, type Page } from 'playwright'

type Flow = (page: Page, base: string) => Promise<void>
type Box = [number, number, number, number]
interface Frame { t: number, boxes: Record<string, Box> }

const DEFAULT_SELECTORS = '#__nuxt,.task-list'

const FLOWS: Record<string, { url: string, run: Flow }> = {
  'card-to-done': {
    url: '/tasks?seed=local',
    run: async (page) => {
      await page.locator('#column-open-list .task-wrapper .task').first().dispatchEvent('contextmenu', { ctrlKey: true, button: 0 })
      await page.getByRole('menuitem', { name: 'Als erledigt markieren' }).click()
    },
  },
}

/** Everything the sampler does in the page: kept as one function so Playwright can serialize it. */
const samplerSource = (selectors: string[]) => {
  const state = { frames: [] as Frame[], empty: {} as Record<string, number>, stop: false }
  // an element keeps the id it got when first seen; the number counts elements per selector, never positions, so a box
  // that is removed or re-mounted mid-flow never lands on the id of another one
  const ids = new Map<Element, string>()
  const seen: Record<string, number> = {}
  const idOf = (el: Element, selector: string) => {
    let id = ids.get(el)
    if (!id) {
      const n = (seen[selector] = (seen[selector] ?? -1) + 1)
      const extra = el.getAttribute('data-testid') ?? el.id
      id = `${selector}[${n}]${extra && !selector.includes(extra) ? `(${extra})` : ''}`
      ids.set(el, id)
    }
    return id
  }
  const t0 = performance.now()
  const tick = () => {
    const boxes: Record<string, Box> = {}
    for (const selector of selectors) {
      const found = [...document.querySelectorAll(selector)]
      if (!found.length) state.empty[selector] = (state.empty[selector] ?? 0) + 1
      found.forEach((el) => {
        const r = el.getBoundingClientRect()
        boxes[idOf(el, selector)] = [r.x + scrollX, r.y + scrollY, r.width, r.height]
      })
    }
    state.frames.push({ t: performance.now() - t0, boxes })
    if (!state.stop) requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
  ;(window as unknown as { __probe: unknown }).__probe = state
}

const { values } = parseArgs({
  options: {
    base: { type: 'string', default: 'http://localhost:3101' },
    out: { type: 'string' },
    flow: { type: 'string', default: 'card-to-done' },
    selectors: { type: 'string', default: DEFAULT_SELECTORS },
    width: { type: 'string', default: '1280' },
    height: { type: 'string', default: '900' },
  },
})
const fail = (message: string): never => {
  console.error(`motion:probe: ${message}`)
  process.exit(1)
}
if (!values.out) fail('--out <dir> is required (a scratch directory, never inside the repo)')
const built = Object.hasOwn(FLOWS, values.flow!) ? FLOWS[values.flow!] : undefined
let custom: Flow | null = null
if (!built) {
  try {
    custom = ((await import(pathToFileURL(resolve(values.flow!)).href)) as { default: Flow }).default
  } catch {
    fail(`unknown flow "${values.flow}": a built-in (${Object.keys(FLOWS).join(', ')}) or the path of a module with a default export (page, base) => Promise<void>`)
  }
  if (typeof custom !== 'function') fail(`flow module ${values.flow} has no default export function`)
}
const selectors = values.selectors!.split(',').map(s => s.trim()).filter(Boolean)
const width = Number(values.width)
const height = Number(values.height)
if (![width, height].every(n => Number.isInteger(n) && n > 0)) fail('--width and --height must be positive whole numbers')
const flowName = built ? values.flow! : resolve(values.flow!).split('/').pop()!.replace(/\.[^.]+$/, '')
mkdirSync(values.out!, { recursive: true })

const browser = await chromium.launch()
try {
  const context = await browser.newContext({ viewport: { width, height }, locale: 'de-DE' })
  await context.addInitScript(() => { localStorage.setItem('kando-locale', 'de') })
  const page = await context.newPage()
  try {
    await page.goto(`${values.base}${built?.url ?? '/tasks?seed=local'}`)
  } catch {
    fail(`${values.base} does not answer (start a server: npm run shots:server -- prod --port <free>)`)
  }
  await page.locator('#column-open-list .task-wrapper').first().waitFor() // the seed reloads the page once
  await page.waitForTimeout(500)
  await page.evaluate(samplerSource, selectors)
  await page.waitForTimeout(100)
  await (built ? built.run : custom!)(page, values.base!)
  // The glide is created in the task that renders the change: give it one frame, then wait until no script animation runs
  await page.waitForTimeout(100)
  await page.waitForFunction(() => !document.getAnimations().some(a =>
    !(a instanceof CSSAnimation) && !(a instanceof CSSTransition) && a.playState !== 'finished' && a.effect?.getComputedTiming().iterations !== Infinity))
  await page.waitForTimeout(100)
  const result = await page.evaluate(() => {
    const state = (window as unknown as { __probe: { frames: Frame[], empty: Record<string, number>, stop: boolean } }).__probe
    state.stop = true
    return { frames: state.frames, empty: state.empty }
  })

  const frames = result.frames
  const ids = [...new Set(frames.flatMap(f => Object.keys(f.boxes)))]
  const unmatched = selectors.filter(s => !ids.some(id => id.startsWith(`${s}[`)))
  for (const s of unmatched) console.warn(`motion:probe: selector "${s}" matched nothing in any frame: an empty probe is not "nothing moved"`)
  if (unmatched.length === selectors.length) fail('no selector matched anything, nothing to show')

  const file = `${values.out}/${flowName}-${width}.json`
  writeFileSync(file, JSON.stringify({ flow: values.flow, base: values.base, width, selectors, unmatched, frames }, null, 1))

  // height@y, plus x and width when they differ from the box's first recorded ones (a column that narrows must show)
  const first = Object.fromEntries(ids.map(id => [id, frames.find(f => f.boxes[id])!.boxes[id]!]))
  const cell = (box: Box | undefined, id: string) => {
    if (!box) return '-'
    const f = first[id]!
    return `${box[3].toFixed(0)}@${box[1].toFixed(0)}${Math.round(box[0]) !== Math.round(f[0]) || Math.round(box[2]) !== Math.round(f[2]) ? ` x${box[0].toFixed(0)} w${box[2].toFixed(0)}` : ''}`
  }
  const same = (a: Frame | undefined, b: Frame) => !!a && ids.every(id => cell(a.boxes[id], id) === cell(b.boxes[id], id))
  console.log(`${frames.length} frames over ${frames.at(-1)!.t.toFixed(0)} ms, ${ids.length} boxes; cells read height@y (+ x and w when they moved), "-" = not on the page`)
  console.log(['t(ms)', ...ids].join('\t'))
  let shown = 0
  frames.forEach((frame, i) => {
    if (same(frames[i - 1], frame)) return
    shown++
    console.log([frame.t.toFixed(0), ...ids.map(id => cell(frame.boxes[id], id))].join('\t'))
  })
  console.log(`${shown} of ${frames.length} frames changed a box; full data: ${file}`)
} finally {
  await browser.close()
}
