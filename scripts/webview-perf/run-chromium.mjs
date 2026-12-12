#!/usr/bin/env node
/**
 * Chromium side of the webview frame-timing profile (docs/perf/2026-12-webview-drag-profile.md): the same production
 * build, board and in-page harness as the WKWebView run, in the repo's Playwright Chromium (headless, so no window).
 *
 *   node scripts/webview-perf/run-chromium.mjs --sizes 70,300 [--port 3191] [--dpr 2] [--quick] [--trace] [--out <file.json>]
 *        [--drop-rules <regex>]   # deletes the style rules whose selector matches before the drags (labels the run `-drop`, #1160)
 *
 * Needs `npm run generate` first (serves `.output/public`). `--trace` adds one traced cross-column drag per board
 * (Chromium's own split of the frame into script, style, layout, paint; WKWebView has no such trace for an agent).
 */
import { writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { execFileSync as run } from 'node:child_process'
import { chromium } from 'playwright'
import { boardStores, localStorageEntries } from './board.mjs'
import { dragSummary, plan, rafSummary, restSummary, dropRulesError, warnNoRulesDropped } from './plan.mjs'
import { startServer } from './server.mjs'
const lowPowerMode = () => {
  try {
    return / lowpowermode\s+1/.test(run('pmset', ['-g'], { encoding: 'utf8' }))
  } catch {
    return null
  }
}

const { values: args } = parseArgs({
  options: {
    sizes: { type: 'string', default: '70,300' }, 'no-jetzt': { type: 'boolean', default: false }, port: { type: 'string', default: '3191' }, dpr: { type: 'string', default: '2' },
    quick: { type: 'boolean', default: false }, only: { type: 'string' }, trace: { type: 'boolean', default: false }, out: { type: 'string' },
    root: { type: 'string', default: '.output/public' }, 'drop-rules': { type: 'string' },
  },
})
const PORT = Number(args.port)
if (args['drop-rules'] && dropRulesError(args['drop-rules'])) {
  console.error(dropRulesError(args['drop-rules']))
  process.exit(1)
}
const state = { config: null }
let waiter = null
const reports = []
const server = await startServer({
  root: resolve(args.root), port: PORT, state,
  onReport: (entry) => {
    reports.push(entry)
    if (entry.scenario === 'done' || entry.error) waiter?.()
  },
})
const browser = await chromium.launch()
const results = {}

for (const size of args.sizes.split(',').map(Number)) {
  const label = `chromium-${size}${args['no-jetzt'] ? '-nojetzt' : ''}${args['drop-rules'] ? '-drop' : ''}`
  const context = await browser.newContext({ viewport: { width: 1200, height: 800 }, deviceScaleFactor: Number(args.dpr), locale: 'de-DE' })
  await context.addInitScript((entries) => {
    if (sessionStorage.getItem('perf-seeded')) return
    for (const [key, value] of Object.entries(entries)) localStorage.setItem(key, value)
    sessionStorage.setItem('perf-seeded', '1')
  }, localStorageEntries(boardStores(size, { jetzt: !args['no-jetzt'] })))
  const page = await context.newPage()
  page.on('pageerror', error => console.log(`[pageerror] ${error.message}`))
  state.config = plan({ label, quick: args.quick, only: args.only, dropRules: args['drop-rules'] })
  const done = new Promise(resolve => (waiter = resolve))
  await page.goto(`http://127.0.0.1:${PORT}/tasks`)
  await done
  const mine = reports.filter(entry => entry.label === label)
  results[label] = { lowPowerMode: lowPowerMode(), ...summarize(mine) }
  console.log(`\n${label}`)
  console.log(JSON.stringify(results[label], null, 1))
  warnNoRulesDropped(results[label].env, args['drop-rules'])

  if (args.only === 'rest') results[`${label}-cdp`] = await cdpRest(context, page)
  if (args.trace) {
    const cdp = await context.newCDPSession(page)
    const events = []
    cdp.on('Tracing.dataCollected', event => events.push(...event.value))
    await cdp.send('Tracing.start', { transferMode: 'ReportEvents', traceConfig: { includedCategories: ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'disabled-by-default-devtools.timeline.frame', 'blink.user_timing'] } })
    state.config = { label: `${label}-trace`, settleMs: 3000, scenarios: [{ name: 'drag', id: 'cross-trace', kind: 'cross', steps: 90 }] }
    const traced = new Promise(resolve => (waiter = resolve))
    await page.reload()
    await traced
    const complete = new Promise(resolve => cdp.once('Tracing.tracingComplete', resolve))
    await cdp.send('Tracing.end')
    await complete
    results[`${label}-trace`] = traceBreakdown(events, reports.find(entry => entry.label === `${label}-trace` && entry.scenario === 'cross-trace')?.result)
    console.log(JSON.stringify(results[`${label}-trace`], null, 1))
  }
  await context.close()
}
await browser.close()
server.close()
if (args.out) writeFileSync(args.out, JSON.stringify({ results, reports }, null, 1))

/** A resting board through Chromium's own counters (as `perf:audit` does): no probe loop in the page while measuring. */
async function cdpRest(context, page, seconds = 10) {
  const cdp = await context.newCDPSession(page)
  await cdp.send('Performance.enable')
  const metrics = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m => [m.name, m.value]))
  const events = []
  cdp.on('Tracing.dataCollected', event => events.push(...event.value))
  const before = await metrics()
  await cdp.send('Tracing.start', { transferMode: 'ReportEvents', traceConfig: { includedCategories: ['devtools.timeline', 'disabled-by-default-devtools.timeline.frame'] } })
  await page.waitForTimeout(seconds * 1000)
  const complete = new Promise(resolve => cdp.once('Tracing.tracingComplete', resolve))
  await cdp.send('Tracing.end')
  await complete
  const after = await metrics()
  const count = name => events.filter(event => event.name === name).length
  const per = x => Math.round((x / seconds) * 10) / 10
  return {
    overlayLit: await page.locator('[data-focus-lit]').count() > 0,
    mainThreadFramesPerS: per(count('BeginMainThreadFrame')),
    layoutsPerS: per(after.LayoutCount - before.LayoutCount),
    styleRecalcsPerS: per(after.RecalcStyleCount - before.RecalcStyleCount),
    frameCallbacksPerS: per(count('FireAnimationFrame')),
    mainThreadMsPerS: per((after.TaskDuration - before.TaskDuration) * 1000),
  }
}

function summarize(entries) {
  const get = id => entries.find(entry => entry.scenario === id)?.result
  const raf = rafSummary(get('raf').stamps)
  const nominal = 1000 / raf.hz
  const runs = prefix => entries.filter(entry => entry.scenario.startsWith(prefix) && entry.result?.frames).map(entry => entry.result)
  const check = prefix => runs(prefix).map(run => ({ dragging: run.dragging, before: run.countsBefore, after: run.countsAfter, reordered: run.reordered, drop: run.drop }))
  return {
    env: get('env'), raf,
    cross: dragSummary(runs('cross-').filter(run => !run.split), nominal),
    reorder: dragSummary(runs('reorder-').filter(run => !run.split), nominal),
    crossSplit: dragSummary(runs('cross-split'), nominal),
    reorderSplit: dragSummary(runs('reorder-split'), nominal),
    checks: { cross: check('cross-'), reorder: check('reorder-') },
    rest: get('rest') ? restSummary(get('rest')) : null,
    errors: entries.filter(entry => entry.result?.error || entry.error).map(entry => entry.result?.error ?? entry.error),
  }
}

/** Main-thread time by Chromium trace event during the drag's move phase (between the harness's user-timing marks). */
function traceBreakdown(events, result) {
  if (!result?.frames?.length) return { error: 'no traced drag' }
  const mark = name => events.find(event => event.name === name && event.cat?.includes('user_timing'))
  const start = mark('perf:move-start')
  const end = mark('perf:move-end')
  if (!start || !end) return { error: 'no user-timing marks in the trace' }
  const thread = events.find(event => event.name === 'thread_name' && event.args?.name === 'CrRendererMain' && event.pid === start.pid)
  const slices = events.filter(event => event.ph === 'X' && event.pid === start.pid && event.tid === thread?.tid && event.ts >= start.ts && event.ts <= end.ts)
  const names = { UpdateLayoutTree: 'style', Layout: 'layout', PrePaint: 'prepaint', Paint: 'paint', Layerize: 'layerize', Commit: 'commit', FireAnimationFrame: 'rafCallbacks', EventDispatch: 'events', RunMicrotasks: 'microtasks', HitTest: 'hitTest' }
  const totals = {}
  for (const event of slices) {
    const key = names[event.name]
    if (key) totals[key] = (totals[key] ?? 0) + (event.dur ?? 0) / 1000
  }
  // top-level tasks: the main thread's busy time in the window
  const busy = slices.filter(event => event.name === 'RunTask' || event.name === 'ThreadControllerImpl::RunTask').reduce((sum, event) => sum + (event.dur ?? 0) / 1000, 0)
  const recalcs = slices.filter(event => event.name === 'UpdateLayoutTree')
  const frames = slices.filter(event => event.name === 'BeginMainThreadFrame' || event.name === 'BeginFrame').length
  const n = result.frames.length
  const r2 = x => Math.round(x * 100) / 100
  return {
    harnessFrames: n, mainThreadFrames: frames, windowMs: r2((end.ts - start.ts) / 1000), busyMsPerFrame: r2(busy / n),
    msPerFrame: Object.fromEntries(Object.entries(totals).map(([key, ms]) => [key, r2(ms / n)])),
    restyledElementsPerFrame: r2(recalcs.reduce((sum, event) => sum + (event.args?.elementCount ?? 0), 0) / n),
    // the costliest single recalcs and layouts in the move phase (the column-boundary frames)
    topStyle: recalcs.sort((a, b) => b.dur - a.dur).slice(0, 4).map(event => `${r2(event.dur / 1000)} ms / ${event.args?.elementCount ?? '?'} el`),
    topLayout: slices.filter(event => event.name === 'Layout').sort((a, b) => b.dur - a.dur).slice(0, 4).map(event => `${r2(event.dur / 1000)} ms / ${event.args?.beginData?.dirtyObjects ?? '?'} of ${event.args?.beginData?.totalObjects ?? '?'} obj`),
    topPaint: slices.filter(event => event.name === 'Paint').sort((a, b) => b.dur - a.dur).slice(0, 3).map(event => `${r2(event.dur / 1000)} ms`),
    layoutObjectsPerFrame: r2(slices.filter(event => event.name === 'Layout').reduce((sum, event) => sum + (event.args?.beginData?.dirtyObjects ?? 0), 0) / n),
  }
}
