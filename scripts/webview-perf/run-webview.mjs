#!/usr/bin/env node
/**
 * WKWebView side of the frame-timing profile (docs/perf/2026-12-webview-drag-profile.md): one sandboxed `tauri dev`
 * window per board (docs/testing/tauri-dev-sandbox.md: throwaway HOME, identifier `…sandbox-<port>`, no app
 * activation, `focus:false`), loading the production build from `server.mjs` with the in-page harness.
 *
 *   node scripts/webview-perf/run-webview.mjs --sizes 70,300 [--port 3192] [--display builtin|external]
 *        [--webkit no-occlusion,fps-capped] [--quick] [--plan full|raf] [--out <file.json>]
 *        [--drop-rules <regex>]   # deletes the style rules whose selector matches before the drags (labels the run `-drop`, #1160)
 *
 * The window must render to be measured, and an invisible window does not: it is put on screen *behind every other
 * window* (`alwaysOnBottom`, the doc's "Capturing the window" variant), never focused, and `KANDO_PERF_WEBKIT=no-occlusion`
 * (debug-build hook `src-tauri/src/perf_probe.rs`) keeps WebKit from treating the covered window as hidden. Every build
 * switches WebKit's `PreferPageRenderingUpdatesNear60FPSEnabled` off since #1136 (uncapped is the default); `fps-capped`
 * turns it back on for a 60 Hz baseline, `fps-uncapped` sets the default explicitly. `--display builtin` places the window on the
 * built-in (ProMotion) display, `external` on the main display. The run stops only its own processes (by PID, cwd
 * checked) and diffs the real data folders afterwards.
 */
import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { boardStores, envelope } from './board.mjs'
import { dragSummary, plan, rafSummary, restSummary, dropRulesError, warnNoRulesDropped } from './plan.mjs'
import { startServer } from './server.mjs'
const lowPowerMode = () => {
  try {
    return / lowpowermode\s+1/.test(execFileSync('pmset', ['-g'], { encoding: 'utf8' }))
  } catch {
    return null
  }
}

const { values: args } = parseArgs({
  options: {
    sizes: { type: 'string', default: '70,300' }, port: { type: 'string', default: '3192' },
    display: { type: 'string', default: 'builtin' }, webkit: { type: 'string', default: 'no-occlusion' },
    quick: { type: 'boolean', default: false }, only: { type: 'string' }, plan: { type: 'string', default: 'full' }, out: { type: 'string' },
    root: { type: 'string', default: '.output/public' }, timeout: { type: 'string', default: '600' },
    jetzt: { type: 'boolean', default: true }, 'no-jetzt': { type: 'boolean', default: false }, 'drop-rules': { type: 'string' },
  },
})
const PORT = Number(args.port)
if (args['drop-rules'] && dropRulesError(args['drop-rules'])) {
  console.error(dropRulesError(args['drop-rules']))
  process.exit(1)
}
const REPO = process.cwd()
const REAL_HOME = homedir()
const IDENTIFIER = `io.github.jaylouiz.kan-do.sandbox-${PORT}`
// logical coordinates, top-left origin of the main display; the built-in display sits left of the main one here
const PLACES = { builtin: { x: -1400, y: 60 }, external: { x: 300, y: 200 } }

const realFolders = ['io.github.jaylouiz.kan-do', 'com.julius.kan-do'].map(id => join(REAL_HOME, 'Library/Application Support', id))
const fingerprint = () => {
  try {
    return execFileSync('/bin/sh', ['-c', `find ${realFolders.map(f => `'${f}'`).join(' ')} -type f -exec shasum {} \\; 2>/dev/null; true`], { encoding: 'utf8' })
  } catch {
    return ''
  }
}
const frontApp = () => {
  try {
    return execFileSync('lsappinfo', ['front'], { encoding: 'utf8' }).trim()
  } catch {
    return '?'
  }
}

const state = { config: null }
const reports = []
let waiter = null
const server = await startServer({
  root: resolve(args.root), port: PORT, state,
  onReport: (entry) => {
    reports.push(entry)
    console.log(`[report] ${entry.label} ${entry.scenario ?? ''} ${entry.error ?? entry.result?.error ?? ''}`)
    if (entry.scenario === 'done' || entry.error) waiter?.()
  },
})

const before = fingerprint()
const results = {}
for (const size of args.sizes.split(',').map(Number)) {
  const label = `webkit-${size}-${args.display}-${args.webkit || 'default'}${args['no-jetzt'] ? '-nojetzt' : ''}${args['drop-rules'] ? '-drop' : ''}`
  const sandbox = realpathSync(mkdtempSync(join(tmpdir(), 'kando-perf-')))
  const folder = join(sandbox, 'Library/Application Support', IDENTIFIER)
  if (!folder.startsWith(realpathSync(tmpdir()))) throw new Error(`refusing ${folder}`)
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'kan-do-data.json'), JSON.stringify(envelope(boardStores(size, { jetzt: !args['no-jetzt'] }))))
  writeFileSync(join(folder, 'data-location.json'), JSON.stringify({ folder, deviceId: 'perf-device' }))
  const conf = JSON.parse(readFileSync(join(REPO, 'src-tauri/tauri.conf.json'), 'utf8'))
  const place = PLACES[args.display]
  const windows = conf.app.windows.map(w => ({ ...w, visible: true, alwaysOnBottom: true, focus: false, center: false, x: place.x, y: place.y }))
  writeFileSync(join(sandbox, 'window.json'), JSON.stringify({ app: { windows } }))

  state.config = args.plan === 'raf'
    ? { label, settleMs: 3000, scenarios: [{ name: 'raf', id: 'raf', seconds: 5 }, { name: 'rest', id: 'rest', seconds: 10, pauseMs: 0 }], ...(args['drop-rules'] ? { dropRules: args['drop-rules'] } : {}) }
    : plan({ label, quick: args.quick, only: args.only, dropRules: args['drop-rules'] })
  if (args['no-jetzt']) state.config.scenarios = state.config.scenarios.filter(s => s.name !== 'drag')
  const frontBefore = frontApp()
  const lowPowerBefore = lowPowerMode()
  const env = {
    ...process.env, HOME: sandbox, CARGO_HOME: join(REAL_HOME, '.cargo'), RUSTUP_HOME: join(REAL_HOME, '.rustup'),
    KANDO_SANDBOX_BACKGROUND: '1', KANDO_PERF_WEBKIT: args.webkit,
  }
  const child = spawn(join(REAL_HOME, '.cargo/bin/cargo'), [
    'tauri', 'dev', '--no-dev-server-wait', '--no-watch',
    '--config', JSON.stringify({ identifier: IDENTIFIER, build: { devUrl: `http://127.0.0.1:${PORT}`, beforeDevCommand: '' } }),
    '--config', join(sandbox, 'window.json'),
  ], { cwd: join(REPO, 'src-tauri'), env, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  child.stdout.on('data', d => (output += d))
  child.stderr.on('data', d => (output += d))
  const done = new Promise(resolve => (waiter = resolve))
  const timeout = new Promise(resolve => setTimeout(() => resolve('timeout'), Number(args.timeout) * 1000))
  const outcome = await Promise.race([done, timeout])
  const frontAfter = frontApp()
  const frontPid = (() => {
    try {
      return execFileSync('lsappinfo', ['info', '-only', 'pid', frontAfter.replace(/:$/, '')], { encoding: 'utf8' }).replace(/\D+/g, ' ').trim()
    } catch {
      return '?'
    }
  })()
  // stop only our own app process: a child of our cargo whose cwd is this worktree's src-tauri
  const appPids = (() => {
    try {
      return execFileSync('pgrep', ['-P', String(child.pid)], { encoding: 'utf8' }).trim().split('\n').filter(Boolean)
    } catch {
      return []
    }
  })()
  for (const pid of appPids) {
    const cwd = execFileSync('/bin/sh', ['-c', `lsof -a -p ${pid} -d cwd -Fn | grep '^n' | cut -c2-`], { encoding: 'utf8' }).trim()
    if (cwd === join(REPO, 'src-tauri')) process.kill(Number(pid), 'SIGTERM')
    else console.log(`not killing ${pid}: cwd ${cwd}`)
  }
  child.kill('SIGTERM')
  await new Promise(resolve => setTimeout(resolve, 1500))
  const log = (() => {
    try {
      return readFileSync(join(sandbox, 'Library/Logs', IDENTIFIER, 'kan-do.log'), 'utf8')
    } catch {
      return ''
    }
  })()
  const mine = reports.filter(entry => entry.label === label)
  results[label] = {
    outcome: outcome === 'timeout' ? 'timeout' : 'done', lowPowerMode: [lowPowerBefore, lowPowerMode()], frontBefore, frontAfter, frontPid, ourAppWasFront: appPids.includes(frontPid), appPids,
    probeLog: log.split('\n').filter(line => line.includes('perf_probe')),
    ...(mine.length ? summarize(mine) : {}),
  }
  if (outcome === 'timeout') results[label].tail = output.slice(-3000)
  console.log(`\n${label}`)
  console.log(JSON.stringify(results[label], null, 1))
  warnNoRulesDropped(results[label].env, args['drop-rules'])
}
server.close()
const after = fingerprint()
const untouched = before === after
console.log(`real data folders untouched: ${untouched}`)
if (args.out) writeFileSync(args.out, JSON.stringify({ untouched, results, reports }, null, 1))
process.exit(0)

function summarize(entries) {
  const get = id => entries.find(entry => entry.scenario === id)?.result
  const raf = get('raf') ? rafSummary(get('raf').stamps) : null
  const nominal = raf ? 1000 / raf.hz : 1000 / 60
  const runs = prefix => entries.filter(entry => entry.scenario?.startsWith(prefix) && entry.result?.frames).map(entry => entry.result)
  const drags = runs('cross-').length
    ? {
        cross: dragSummary(runs('cross-').filter(run => !run.split), nominal),
        reorder: dragSummary(runs('reorder-').filter(run => !run.split), nominal),
        crossSplit: dragSummary(runs('cross-split'), nominal),
        reorderSplit: dragSummary(runs('reorder-split'), nominal),
        checks: runs('').map(run => ({ split: run.split, dragging: run.dragging, list: run.placeholderList, after: run.countsAfter, reordered: run.reordered, drop: run.drop })),
      }
    : {}
  return {
    env: get('env'), raf, ...drags,
    rest: get('rest') ? restSummary(get('rest')) : null,
    errors: entries.filter(entry => entry.result?.error || entry.error).map(entry => entry.result?.error ?? entry.error),
  }
}
