/** The scenario plan and the summary both runners share (docs/perf/2026-12-webview-drag-profile.md). */

/**
 * @param {{ label: string, quick?: boolean, only?: string, dropRules?: string }} options
 * `dropRules`: a regex source (`--drop-rules`, #1160) the harness deletes matching style rules by, before the scenarios; the runner puts `-drop` into `label`.
 */
export function plan({ label, quick = false, only, dropRules }) {
  const config = buildScenarios({ label, quick, only })
  return dropRules ? { ...config, dropRules } : config
}

/** @param {{ label: string, quick?: boolean, only?: string }} options */
function buildScenarios({ label, quick = false, only }) {
  if (only === 'rest') {
    // a fresh board nobody has touched, the window in the background (overlay lit, as all day), then 20 s of rest
    return { label, settleMs: 4000, scenarios: [{ name: 'raf', id: 'raf', seconds: 3, pauseMs: 12000 }, { name: 'blur', id: 'blur', pauseMs: 3000 }, { name: 'rest', id: 'rest', seconds: 20, pauseMs: 0 }] }
  }
  if (only === 'split') {
    const scenarios = [{ name: 'raf', id: 'raf', seconds: 3 }]
    for (let i = 0; i < 2; i++) {
      scenarios.push({ name: 'drag', id: `cross-split-${i}`, kind: 'cross', steps: 90, split: true })
      scenarios.push({ name: 'drag', id: `reorder-split-${i}`, kind: 'reorder', steps: 60, split: true })
    }
    return { label, settleMs: 4000, scenarios }
  }
  const reps = quick ? 1 : 3
  const scenarios = [{ name: 'raf', id: 'raf', seconds: 4 }]
  for (let i = 0; i < reps; i++) scenarios.push({ name: 'drag', id: `cross-${i}`, kind: 'cross', steps: 90 })
  for (let i = 0; i < reps; i++) scenarios.push({ name: 'drag', id: `reorder-${i}`, kind: 'reorder', steps: 60 })
  for (let i = 0; i < (quick ? 1 : 2); i++) {
    scenarios.push({ name: 'drag', id: `cross-split-${i}`, kind: 'cross', steps: 90, split: true })
    scenarios.push({ name: 'drag', id: `reorder-split-${i}`, kind: 'reorder', steps: 60, split: true })
  }
  // the focus overlay lights after its return delay; the resting board is measured past it
  scenarios.at(-1).pauseMs = 12000
  scenarios.push({ name: 'rest', id: 'rest', seconds: 10 })
  return { label, settleMs: 4000, scenarios }
}

const sorted = xs => [...xs].sort((a, b) => a - b)
const q = (xs, p) => (xs.length ? sorted(xs)[Math.min(xs.length - 1, Math.floor(p * xs.length))] : 0)
const r1 = x => Math.round(x * 10) / 10
const r2 = x => Math.round(x * 100) / 100

/** rAF cadence of an idle loop. */
export function rafSummary(stamps) {
  const intervals = stamps.slice(1).map((t, i) => t - stamps[i])
  const median = q(intervals, 0.5)
  return { frames: stamps.length, hz: r1(1000 / median), medianIntervalMs: r2(median), p95IntervalMs: r2(q(intervals, 0.95)), meanHz: r1((stamps.length - 1) * 1000 / (stamps.at(-1) - stamps[0])) }
}

/** The five costliest DOM APIs of `fs` as `name ms ×calls`, both per frame; `apiCalls` is missing in older reports (no `×`). */
export function topApi(fs) {
  const ms = {}
  const calls = {}
  for (const f of fs) {
    for (const [name, value] of Object.entries(f.api ?? {})) ms[name] = (ms[name] ?? 0) + value
    for (const [name, value] of Object.entries(f.apiCalls ?? {})) calls[name] = (calls[name] ?? 0) + value
  }
  return Object.entries(ms).sort((a, b) => b[1] - a[1]).slice(0, 5)
    .map(([name, total]) => `${name} ${r1(total / fs.length)}${name in calls ? ` ×${r1(calls[name] / fs.length)}` : ''}`).join(', ')
}

/** One or more drags' move phases (`frames` of each), against the display's frame interval `nominal`. */
export function dragSummary(runs, nominal) {
  if (!runs.length) return null
  const frames = runs.flatMap(run => run.frames)
  const intervals = runs.flatMap(run => run.frames.slice(1).map((f, i) => f.ts - run.frames[i].ts))
  const duration = runs.reduce((sum, run) => sum + (run.frames.at(-1).ts - run.frames[0].ts), 0)
  const busy = frames.map(f => f.busy)
  const split = runs.every(run => run.split) ? frames : []
  const mean = xs => r2(xs.reduce((sum, x) => sum + x, 0) / xs.length)
  /** busy = pure script + forced (style/layout/hit tests JS asks for) + render (the engine's update after JS) */
  const parts = fs => ({
    n: fs.length,
    busyMeanMs: mean(fs.map(f => f.busy)),
    scriptMeanMs: mean(fs.map(f => f.js - f.forced - (f.mutate ?? 0) - (f.other ?? 0))),
    forcedMeanMs: mean(fs.map(f => f.forced)),
    mutateMeanMs: mean(fs.map(f => f.mutate ?? 0)),
    otherDomMeanMs: mean(fs.map(f => f.other ?? 0)),
    renderMeanMs: mean(fs.map(f => f.busy - f.js)),
    forcedCallsMean: mean(fs.map(f => f.forcedCalls)),
    // the DOM APIs that took the time: mean ms per frame, and ×mean calls per frame (#1160). A style flush is charged to
    // whichever API triggers it, so a high time at a low count points at a flush, a high count at the API itself.
    topApi: topApi(fs),
  })
  return {
    drags: runs.length,
    frames: frames.length,
    fps: r1((intervals.length * 1000) / duration),
    longFrames: intervals.filter(i => i > nominal * 1.5).length,
    longFramePct: r1((100 * intervals.filter(i => i > nominal * 1.5).length) / intervals.length),
    worstIntervalMs: r1(Math.max(...intervals)),
    busyMedianMs: r2(q(busy, 0.5)),
    busyMeanMs: r2(busy.reduce((sum, b) => sum + b, 0) / busy.length),
    busyP95Ms: r2(q(busy, 0.95)),
    busyMaxMs: r1(Math.max(...busy)),
    overBudget: busy.filter(b => b > nominal).length,
    dispatchMedianMs: r2(q(runs.flatMap(run => run.dispatch ?? []), 0.5)),
    ...(split.length
      ? {
          // means, not medians: performance.now() is coarsened (0.1 ms Chromium, 1 ms WebKit); a mean still adds up
          all: parts(split),
          steady: parts(split.filter(f => f.busy <= 1.5 * nominal)),
          spikes: split.some(f => f.busy > 1.5 * nominal) ? parts(split.filter(f => f.busy > 1.5 * nominal)) : null,
        }
      : {}),
  }
}

/** A resting board: gaps of the ping-pong probe are other main-thread work. */
export function restSummary(result) {
  const busy = result.gaps.reduce((sum, [, gap]) => sum + gap, 0)
  const blocks = result.gaps.filter(([, gap]) => gap > 1.5)
  const iterations = result.iterationsPerS ?? []
  return {
    probeIterationsPerS: Math.round(q(iterations, 0.5)),
    busyMsPerS: r1(busy / result.seconds),
    blocksOver1_5msPerS: r1(blocks.length / result.seconds),
    longestGapMs: r1(Math.max(0, ...result.gaps.map(([, gap]) => gap))),
    overlayLit: result.overlayLit,
    mutationsPerS: r1(result.mutations / result.seconds),
    runningAnimations: result.animations,
  }
}

/** `--drop-rules`: a regex that matched no rule makes a baseline run look like a finding, so say so loudly (#1160). */
export function warnNoRulesDropped(env, source) {
  if (!source) return
  const dropped = env?.droppedRules
  if (!dropped) console.warn(`!! --drop-rules ${source}: the env report has no droppedRules (the harness did not run the drop)`)
  else if (dropped.count === 0) console.warn(`!! --drop-rules ${source} matched NO style rule (skipped sheets: ${dropped.skippedSheets}): this run is a baseline, not a finding`)
  else console.log(`--drop-rules ${source}: dropped ${dropped.count} rule(s), e.g. ${dropped.samples.slice(0, 3).join(' | ')}`)
}

/** `--drop-rules`: the message for a regex that does not compile (the runner ends at once, not after a page that never reports), else null. */
export function dropRulesError(source) {
  try {
    new RegExp(source)
    return null
  } catch (error) {
    return `--drop-rules ${source}: ${error.message}`
  }
}
