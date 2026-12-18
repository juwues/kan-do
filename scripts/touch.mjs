#!/usr/bin/env node
/**
 * `npm run touch` (#1309): real touch on a mobile build for an agent. iOS simulator through `idb ui`, Android through
 * `adb shell input`, plus a screenshot as evidence. Safety checks and command shapes: `scripts/touch/core.mjs`; how-to:
 * docs/features/ios-spike.md "Real touch", docs/features/android-boox-spike.md.
 *
 *   npm run touch -- android drag 224 717 930 1000      a card drag on the Boox (Kan-do Dev in front)
 *   npm run touch -- ios tap 120 300 --device <udid>    a tap on a booted simulator
 *   npm run touch -- android shot /tmp/kd-touch/a.png
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, resolve } from 'node:path'
import {
  androidArgs, assertForeground, iosCommand, INSTALL_HINT, parseAdbDevices, parseAllowList, parseArgs, parseForeground, parseSimulators,
  pickAndroid, pickSimulator, pruneIdbState, TouchError, USAGE,
} from './touch/core.mjs'

const allowPath = resolve(homedir(), '.config', 'kan-do', 'devices')
const idbStatePath = '/tmp/idb/state'

/** Drops idb companions that died (another run's leftovers) before a call, so a stale state file cannot fail it */
function pruneStaleIdbState() {
  if (!existsSync(idbStatePath)) return
  const pruned = pruneIdbState(readFileSync(idbStatePath, 'utf8'), (pid) => {
    try { process.kill(pid, 0); return true } catch (error) { return error.code === 'EPERM' }
  })
  if (pruned !== null) writeFileSync(idbStatePath, pruned)
}

function run(cmd, args, { binary = false } = {}) {
  const r = spawnSync(cmd, args, { encoding: binary ? 'buffer' : 'utf8', maxBuffer: 64 * 1024 * 1024 })
  if (r.error?.code === 'ENOENT') throw new TouchError(`${cmd} not found: ${INSTALL_HINT[cmd] ?? 'install it'}`)
  if (r.status !== 0) throw new TouchError(`${cmd} ${args.join(' ')} failed (${r.status}): ${String(r.stderr ?? '').trim().split('\n').pop()}`)
  return r.stdout
}

function android(opts) {
  const devices = parseAdbDevices(run('adb', ['devices', '-l']))
  const allow = existsSync(allowPath) ? parseAllowList(readFileSync(allowPath, 'utf8')) : null
  const device = pickAndroid(devices, allow, opts.device)
  // The foreground is read right before the input, every call: a stale answer could send a touch into the daily app
  assertForeground(parseForeground(run('adb', ['-s', device.id, 'shell', 'dumpsys', 'window'])))
  const args = ['-s', device.id, ...androidArgs(opts.verb, opts.numbers, opts.ms)]
  if (opts.verb === 'shot') {
    mkdirSync(dirname(resolve(opts.file)), { recursive: true })
    writeFileSync(opts.file, run('adb', args, { binary: true }))
    console.log(`${device.id} (${device.name}): screenshot ${opts.file}`)
  } else {
    run('adb', args)
    console.log(`${device.id} (${device.name}): ${opts.verb} ${opts.numbers.join(' ')}${opts.ms ? ` ${opts.ms} ms` : ''}`)
  }
}

function ios(opts) {
  const allow = existsSync(allowPath) ? parseAllowList(readFileSync(allowPath, 'utf8')) : null
  const sim = pickSimulator(parseSimulators(run('xcrun', ['simctl', 'list', 'devices'])), allow, opts.device)
  if (opts.verb === 'shot') mkdirSync(dirname(resolve(opts.file)), { recursive: true })
  const [cmd, args] = iosCommand(sim.udid, opts.verb, opts.numbers, opts.ms, opts.file)
  if (cmd === 'idb') pruneStaleIdbState()
  run(cmd, args)
  console.log(`${sim.udid} (${sim.name}): ${opts.verb === 'shot' ? `screenshot ${opts.file}` : `${opts.verb} ${opts.numbers.join(' ')}${opts.ms ? ` ${opts.ms} ms` : ''}`}`)
}

try {
  const argv = process.argv.slice(2)
  if (argv.includes('-h') || argv.includes('--help') || !argv.length) {
    console.log(USAGE)
  } else {
    const opts = parseArgs(argv)
    if (opts.platform === 'android') android(opts)
    else ios(opts)
  }
} catch (error) {
  if (!(error instanceof TouchError)) throw error
  console.error(`touch: ${error.message}`)
  process.exit(1)
}
