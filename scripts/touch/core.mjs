/**
 * Logic of `npm run touch` (#1309): real touch on the iOS simulator (`idb ui`) and on Android (`adb shell input`), with a
 * screenshot as evidence. Pure functions only (parsing, the safety checks, the exact command shapes); `scripts/touch.mjs`
 * runs what they return. Data safety (user, 2026-12-16): on a real device touch reaches Kan-do Dev
 * (`io.github.jaylouiz.kando.dev`) only, never the daily app; iOS touch is simulator-only (idb has none for a device).
 */
import { DAILY_ID, DEV_ID, parseAdbDevices, parseAllowList } from '../devices-deploy/core.mjs'

export { DAILY_ID, DEV_ID, parseAdbDevices, parseAllowList }

export class TouchError extends Error {
  constructor(message) {
    super(message)
    this.name = 'TouchError'
  }
}

export const PLATFORMS = ['ios', 'android']
export const VERBS = ['tap', 'swipe', 'drag', 'hold', 'shot']
/** iOS: seconds a drag presses before it moves (idb drag-and-drop) */
export const DRAG_PRESS_S = '0.7'
/** Default durations (ms): a drag must last long enough for the board's touch sensor, a hold longer than a tap */
export const DEFAULT_MS = { tap: 0, swipe: 300, drag: 1000, hold: 900 }
/** Numbers a verb takes: `x y`, or `x1 y1 x2 y2` */
const NUMBERS = { tap: 2, hold: 2, swipe: 4, drag: 4, shot: 0 }

export const USAGE = `usage: npm run touch -- <ios|android> <verb> … [options]
  tap   <x> <y>                  one tap
  hold  <x> <y> [--ms 900]       press and hold
  swipe <x1> <y1> <x2> <y2> [--ms 300]
  drag  <x1> <y1> <x2> <y2> [--ms 1000]   a card drag: press, then a slow move (iOS: 0.7 s press)
  shot  <file.png>               screenshot (evidence)
  --device <serial|udid>         which device (default: the only one that qualifies)
Coordinates: Android screenshot pixels; iOS points (the screenshot is points x scale; shot prints both).
Android: only an allow-listed device (~/.config/kan-do/devices) or an emulator, and only while Kan-do Dev is in front.
iOS: a booted simulator only.`

/**
 * @param {string[]} argv
 * @returns {{ platform: string, verb: string, numbers: number[], file: string | null, ms: number, device: string | null }}
 */
export function parseArgs(argv) {
  const rest = []
  let device = null
  let ms = null
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--device' || a === '--ms') {
      const value = argv[++i]
      if (value === undefined || value.startsWith('--')) throw new TouchError(`${a} needs a value`)
      if (a === '--device') device = value
      else {
        if (!/^\d+$/.test(value)) throw new TouchError(`--ms needs a whole number of milliseconds, got '${value}'`)
        ms = Number(value)
      }
    } else if (a.startsWith('--')) throw new TouchError(`unknown option '${a}'`)
    else rest.push(a)
  }
  const [platform, verb, ...args] = rest
  for (const word of [...rest, device ?? '']) {
    if (word === DAILY_ID || word.startsWith(`${DAILY_ID}/`) || word.endsWith(`/${DAILY_ID}`)) throw new TouchError(`refused: '${word}' names the daily app ${DAILY_ID}; touch reaches ${DEV_ID} only`)
  }
  if (!PLATFORMS.includes(platform)) throw new TouchError(`platform must be ios or android, got '${platform ?? ''}'`)
  if (!VERBS.includes(verb)) throw new TouchError(`verb must be one of ${VERBS.join(', ')}, got '${verb ?? ''}'`)
  if (verb === 'shot') {
    if (args.length !== 1) throw new TouchError('shot needs one file path')
    if (ms !== null) throw new TouchError('shot takes no --ms')
    return { platform, verb, numbers: [], file: args[0], ms: 0, device }
  }
  if (args.length !== NUMBERS[verb]) throw new TouchError(`${verb} needs ${NUMBERS[verb]} numbers, got ${args.length}`)
  const numbers = args.map(Number)
  if (numbers.some((n, i) => !/^\d+(\.\d+)?$/.test(args[i]) || !Number.isFinite(n))) throw new TouchError(`${verb}: coordinates must be non-negative numbers, got '${args.join(' ')}'`)
  if (ms !== null && verb === 'tap') throw new TouchError('tap takes no --ms (use hold)')
  return { platform, verb, numbers, file: null, ms: ms ?? DEFAULT_MS[verb], device }
}

/** The package in front, from `adb shell dumpsys window` (`mCurrentFocus=Window{… u0 <package>/<activity>}`), else null */
export function parseForeground(dumpsysWindow) {
  const line = String(dumpsysWindow ?? '').split('\n').find(l => l.includes('mCurrentFocus='))
  if (!line) return null
  const match = line.match(/\s([A-Za-z0-9_.]+)\/[A-Za-z0-9_.$]+\}?\s*$/) ?? line.match(/\s([A-Za-z0-9_.]+)\/\S+\}/)
  return match ? match[1] : null
}

/** An emulator's serial is `emulator-<port>`; everything else is a real device */
export const isEmulator = serial => /^emulator-\d+$/.test(serial)

/**
 * Which Android device to use: `--device`, else the only ready one. Real devices must be on the allow-list.
 * @param {{ id: string, ready: boolean, name: string }[]} devices `parseAdbDevices` rows
 * @param {Set<string> | null} allow `parseAllowList` (null: no allow-list file)
 * @param {string | null} [wanted] `--device`
 * @returns {{ id: string, ready: boolean, name: string }}
 */
export function pickAndroid(devices, allow, wanted = null) {
  const ready = devices.filter(d => d.ready)
  const known = list => list.map(d => `${d.id} (${d.name})`).join(', ') || 'none'
  let pool = ready
  if (wanted) {
    pool = ready.filter(d => d.id === wanted)
    if (!pool.length) throw new TouchError(`device '${wanted}' is not connected and ready; ready: ${known(ready)}`)
  }
  const usable = pool.filter(d => isEmulator(d.id) || (allow && allow.has(d.id)))
  if (!usable.length) {
    const why = !pool.length ? 'no Android device is connected and ready' : allow ? `none of ${known(pool)} is on the allow-list` : 'the allow-list ~/.config/kan-do/devices does not exist'
    throw new TouchError(`${why} (a real device needs an entry in ~/.config/kan-do/devices; an emulator needs none)`)
  }
  if (usable.length > 1) throw new TouchError(`several devices qualify: ${known(usable)}; pass --device <serial>`)
  return /** @type {{ id: string, ready: boolean, name: string }} */ (usable[0])
}

/**
 * The foreground check, run immediately before every input: only Kan-do Dev may be in front. The daily app, the launcher
 * and a lock screen all refuse, naming what is in front.
 */
export function assertForeground(foreground) {
  if (foreground === DEV_ID) return
  const what = foreground === DAILY_ID ? `the daily app ${DAILY_ID}` : foreground ? `'${foreground}'` : 'nothing known'
  throw new TouchError(`refused: ${what} is in front, not ${DEV_ID}; nothing was sent (open Kan-do Dev first: npm run devices:deploy -- --launch)`)
}

/** The adb arguments (after `-s <serial>`) of one verb. `shot` is `exec-out screencap -p`, its stdout is the PNG. */
export function androidArgs(verb, numbers, ms) {
  const n = numbers.map(v => String(Math.round(v)))
  switch (verb) {
    case 'tap': return ['shell', 'input', 'tap', ...n]
    case 'hold': return ['shell', 'input', 'swipe', n[0], n[1], n[0], n[1], String(ms)]
    case 'swipe': return ['shell', 'input', 'swipe', ...n, String(ms)]
    case 'drag': return ['shell', 'input', 'draganddrop', ...n, String(ms)]
    case 'shot': return ['exec-out', 'screencap', '-p']
    default: throw new TouchError(`no Android command for '${verb}'`)
  }
}

/**
 * Simulators from `xcrun simctl list devices`: `    <name> (<udid>) (<state>)` rows
 * @returns {{ name: string, udid: string, state: string }[]}
 */
export function parseSimulators(text) {
  const out = []
  for (const line of String(text ?? '').split('\n')) {
    const m = line.match(/^\s+(.+?) \(([0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12})\) \(([A-Za-z ]+)\)\s*$/)
    if (m) out.push({ name: String(m[1]), udid: String(m[2]), state: String(m[3]) })
  }
  return out
}

/**
 * Which simulator to touch: `--device`, else the only booted one (an iPhone first when both an iPhone and an iPad are
 * booted). A physical device (an allow-listed UDID or any id that is not a simulator) is refused: idb has no touch for it.
 * @param {{ name: string, udid: string, state: string }[]} simulators
 * @param {Set<string> | null} allow
 * @param {string | null} [wanted] `--device`
 * @returns {{ name: string, udid: string, state: string }}
 */
export function pickSimulator(simulators, allow, wanted = null) {
  const booted = simulators.filter(s => s.state === 'Booted')
  const known = list => list.map(s => `${s.udid} (${s.name})`).join(', ') || 'none'
  if (wanted) {
    const sim = simulators.find(s => s.udid.toLowerCase() === wanted.toLowerCase())
    if (!sim) throw new TouchError(allow?.has(wanted) ? `refused: ${wanted} is a physical device; iOS touch is simulator-only (idb has none for a device)` : `'${wanted}' is not a simulator; booted: ${known(booted)}`)
    if (sim.state !== 'Booted') throw new TouchError(`simulator ${sim.name} is ${sim.state}, not booted (xcrun simctl boot ${sim.udid}; the wrapper never boots one)`)
    return sim
  }
  if (!booted.length) throw new TouchError('no booted simulator (xcrun simctl boot <udid>; the wrapper never boots one)')
  const phones = booted.filter(s => /^iPhone/.test(s.name))
  const pool = booted.length > 1 && phones.length === 1 ? phones : booted
  if (pool.length > 1) throw new TouchError(`several simulators are booted: ${known(pool)}; pass --device <udid>`)
  return /** @type {{ name: string, udid: string, state: string }} */ (pool[0])
}

/**
 * The command of one verb on a simulator: `[cmd, args]`. idb takes seconds for `--duration`.
 * @param {string | null} [file] the screenshot path (`shot`)
 * @returns {[string, string[]]}
 */
export function iosCommand(udid, verb, numbers, ms, file = null) {
  const n = numbers.map(v => String(v))
  const secs = String(ms / 1000)
  switch (verb) {
    case 'tap': return ['idb', ['ui', 'tap', '--udid', udid, ...n]]
    case 'hold': return ['idb', ['ui', 'tap', '--udid', udid, '--duration', secs, ...n]]
    case 'swipe': return ['idb', ['ui', 'swipe', '--udid', udid, '--duration', secs, ...n]]
    // A card drag presses first (the board's touch sensor starts it after a hold; a bare swipe scrolls the page instead)
    case 'drag': return ['idb', ['ui', 'drag-and-drop', '--udid', udid, '--press-duration', DRAG_PRESS_S, '--duration', secs, '--release-duration', '0.1', ...n]]
    case 'shot': return ['xcrun', ['simctl', 'io', udid, 'screenshot', file]]
    default: throw new TouchError(`no iOS command for '${verb}'`)
  }
}

/**
 * The idb client's state file (`/tmp/idb/state`, a JSON list of companions) without the entries whose process is gone: a dead
 * entry from another run makes every `idb ui` call fail (#1362). Null when nothing needs to change.
 * @param {string} text
 * @param {(pid: number) => boolean} alive
 * @returns {string | null}
 */
export function pruneIdbState(text, alive) {
  let entries
  try { entries = JSON.parse(text) } catch { return null }
  if (!Array.isArray(entries)) return null
  const live = entries.filter(e => !(Number.isInteger(e?.pid) && !alive(e.pid)))
  return live.length === entries.length ? null : JSON.stringify(live)
}

/** Where a missing tool is installed from, for the message */
export const INSTALL_HINT = {
  adb: 'brew install --cask android-platform-tools (or scripts/android-env.sh puts the SDK on PATH)',
  idb: 'idb-companion: brew install facebook/fb/idb-companion (tap trusted by the user); the idb client: see docs/features/ios-spike.md "Real touch"',
  xcrun: 'install Xcode',
}
