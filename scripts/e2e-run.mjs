#!/usr/bin/env node
/**
 * `npm run test:e2e`: the Playwright E2E run behind a machine-wide slot (#1240).
 *
 * Several workers, a release run and the pre-merge gate on one machine slowed each other into timeouts (load 25-150) that
 * pass alone. The slot is shared by ordinary runs and exclusive for the gate:
 * - A run registers in `<git common dir>/kando-e2e-runs/<pid>` (pid, process start time, worktree, start epoch), THEN looks
 *   at the gate lock `<git common dir>/kando-e2e-gate.lock` (.claude/hooks/e2e-before-merge.sh, #830). Held: it deregisters,
 *   waits (up to E2E_SLOT_WAIT_SECONDS, default `SLOT_WAIT_SECONDS`, 3600 s, the gate hook's timeout, #1283) and tries
 *   again; still held: `E2E SLOT BUSY`, exit 75, Playwright never started. The wait outlasts a background job's default
 *   30 min: a caller that may wait gives its job a longer timeout, or it ends without the BUSY message.
 * - The gate takes its lock, THEN waits for the registered runs to end. Register-then-check against lock-then-check: one
 *   side always sees the other, so a run and a gate run never overlap.
 * - With the gate free, a run waits while the one-minute load is above E2E_SLOT_LOAD_LIMIT (default 30, the release's
 *   limit) for at most E2E_SLOT_LOAD_WAIT_SECONDS (default 300), then starts with a warning. It yields to a gate that
 *   takes its lock meanwhile (deregisters and waits for it), so the gate keeps priority.
 * - An entry whose pid is gone or now belongs to another process (other start time) is stale and removed; an empty one
 *   counts as live for a minute (written right now), like the gate lock's owner file.
 * - No slot: in CI (`CI` set, one machine per job), for the gate's own run (`E2E_SLOT_HOLDER=gate`, set by the hook), and
 *   outside a git checkout.
 * Arguments pass through to `playwright test -c tests/e2e/playwright.config.ts`; the exit code is Playwright's.
 */
import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { loadavg } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { RELEASE_LOAD_LIMIT } from './release/e2e.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
export const RUNS_DIR = 'kando-e2e-runs'
/** The default slot wait: the gate hook's timeout (#1283), the longest a gate run holds its lock. */
export const SLOT_WAIT_SECONDS = 3600
export const LOCK_DIR = 'kando-e2e-gate.lock'
/** Exit code of a run that gave up waiting for the gate (EX_TEMPFAIL: try again later). */
export const BUSY_EXIT = 75
/** An empty or unreadable entry younger than this is being written; older, its writer died. */
const EMPTY_GRACE_MS = 60_000

/** The start time `ps` reports for a pid (`lstart`), or '' when it cannot tell (no such process). */
export function procStart(pid) {
  try {
    return execFileSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return ''
  }
}

/** Whether a pid is a live process. */
export function alive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return /** @type {NodeJS.ErrnoException} */ (error).code === 'EPERM'
  }
}

/** The git common dir of `cwd` (shared by every worktree), or null outside a checkout. */
export function commonDir(cwd = process.cwd()) {
  try {
    return execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || null
  } catch {
    return null
  }
}

/**
 * Registers a run: `<common>/kando-e2e-runs/<pid>` with `pid\tstarted\tworktree\tepoch`, written whole (temp file, then rename).
 * @param {string} common
 * @param {{ pid: number, started: string, worktree: string, epoch: number }} run
 */
export function register(common, { pid, started, worktree, epoch }) {
  const dir = join(common, RUNS_DIR)
  mkdirSync(dir, { recursive: true })
  const tmp = join(dir, `.${pid}.tmp`)
  writeFileSync(tmp, `${pid}\t${started || '-'}\t${worktree}\t${epoch}\n`)
  renameSync(tmp, join(dir, String(pid)))
}

/** Removes a run's entry; a repeated call is a no-op. */
export function deregister(common, pid) {
  rmSync(join(common, RUNS_DIR, String(pid)), { force: true })
}

/**
 * Whether an entry is stale: its pid is gone, or its start time differs from the live process's (a reused pid); an empty
 * entry only once it is older than a minute. A start time that `ps` cannot tell falls back to "is the pid alive".
 * @param {string} line the entry's first line
 * @param {number} ageMs
 * @param {{ alive: (pid: number) => boolean, procStart: (pid: number) => string }} probe
 */
export function entryStale(line, ageMs, probe) {
  const [pidText, started] = line.split('\t')
  const pid = Number(pidText)
  if (!line.trim() || !Number.isInteger(pid) || pid <= 0) return ageMs > EMPTY_GRACE_MS
  if (!probe.alive(pid)) return true
  if (!started || started === '-') return false
  const now = probe.procStart(pid)
  return now !== '' && now !== started
}

/**
 * The live registered runs, stale entries removed on the way.
 * @param {string} common
 * @param {{ alive: (pid: number) => boolean, procStart: (pid: number) => string, now?: () => number }} [probe]
 * @returns {{ pid: number, worktree: string, epoch: number, line: string }[]}
 */
export function liveRuns(common, probe = { alive, procStart }) {
  const dir = join(common, RUNS_DIR)
  let names
  try {
    names = readdirSync(dir)
  } catch {
    return []
  }
  const now = (probe.now ?? Date.now)()
  const live = []
  for (const name of names) {
    if (name.startsWith('.')) continue // a temp file of a register in progress
    const file = join(dir, name)
    let line
    let ageMs
    try {
      line = readFileSync(file, 'utf8').split('\n')[0] ?? ''
      ageMs = now - statSync(file).mtimeMs
    } catch {
      continue // removed meanwhile
    }
    if (entryStale(line, ageMs, probe)) {
      rmSync(file, { force: true })
      continue
    }
    const [pid, , worktree = '', epoch = '0'] = line.split('\t')
    live.push({ pid: Number(pid), worktree, epoch: Number(epoch), line })
  }
  return live
}

/**
 * The gate lock's owner line when a live gate holds the lock ('' for a lock without an owner file yet), else null. A stale
 * lock (its owner pid gone or reused, or no owner file after a minute: a hook killed at its timeout) reads as free, as the
 * hook's own `lock_stale` judges it; the run never removes it, the next gate takes it over (review of #1248).
 * @param {string} common
 * @param {{ alive: (pid: number) => boolean, procStart: (pid: number) => string, now?: () => number }} [probe]
 */
export function gateHolder(common, probe = { alive, procStart }) {
  const lock = join(common, LOCK_DIR)
  let ageMs
  try {
    ageMs = (probe.now ?? Date.now)() - statSync(lock).mtimeMs
  } catch {
    return null
  }
  let line = ''
  try {
    line = readFileSync(join(lock, 'owner'), 'utf8').split('\n')[0] ?? ''
  } catch { /* made, owner not written yet */ }
  return entryStale(line, ageMs, probe) ? null : line
}

/** The holder line in words, as the hook prints it: `PR #55, head feedc0ffee12, 118 spec files, running for 10 min`. */
export function describeHolder(line, nowSeconds = Math.floor(Date.now() / 1000)) {
  const f = line.split('\t')
  if (f.length < 6) return 'a gate run (no owner details yet)'
  const epoch = Number(f[5])
  const minutes = Number.isFinite(epoch) && epoch > 0 ? Math.floor((nowSeconds - epoch) / 60) : 0
  return `PR #${f[2]}, head ${f[3].slice(0, 12)}, ${f[4]} spec files, running for ${minutes} min`
}

/**
 * Takes the shared slot: waits out a gate run, then (bounded) a high load. Leaves the run registered when it returns ok.
 * @param {object} o
 * @param {string} o.common git common dir
 * @param {number} o.pid
 * @param {string} o.started the run's process start time
 * @param {string} o.worktree
 * @param {number} [o.waitSeconds] longest wait for the gate
 * @param {number} [o.loadLimit]
 * @param {number} [o.loadWaitSeconds] longest wait for the load
 * @param {number} [o.pollSeconds]
 * @param {() => number} [o.load] one-minute load average
 * @param {() => number} [o.clock] seconds, monotonic enough
 * @param {(seconds: number) => Promise<void>} [o.sleep]
 * @param {(line: string) => void} [o.log]
 * @returns {Promise<{ ok: true, warning?: string } | { ok: false, message: string }>}
 */
export async function acquire(o) {
  const {
    common, pid, started, worktree, waitSeconds = SLOT_WAIT_SECONDS, loadLimit = RELEASE_LOAD_LIMIT, loadWaitSeconds = 300, pollSeconds = 5,
    load = () => loadavg()[0], clock = () => performance.now() / 1000, sleep = s => new Promise(done => setTimeout(done, s * 1000)), log = line => console.error(line),
  } = o
  let gateWaited = 0
  let loadWaited = 0
  let toldGate = false
  let toldLoad = false
  for (;;) {
    register(common, { pid, started, worktree, epoch: Math.floor(Date.now() / 1000) })
    const holder = gateHolder(common)
    if (holder !== null) {
      deregister(common, pid)
      if (gateWaited >= waitSeconds) {
        return { ok: false, message: `E2E SLOT BUSY: the pre-merge gate's E2E run holds the machine slot (${describeHolder(holder)}; lock ${join(common, LOCK_DIR)}). Waited ${Math.round(gateWaited)} s; Playwright was not started, nothing failed. Run again when the gate is done (#1240).` }
      }
      if (!toldGate) log(`e2e-run: waiting up to ${waitSeconds} s for the pre-merge gate's E2E run (${describeHolder(holder)}); runs never overlap a gate run (#1240).`)
      toldGate = true
      const before = clock()
      await sleep(pollSeconds)
      gateWaited += clock() - before
      continue
    }
    const now = load()
    if (now <= loadLimit) return { ok: true }
    if (loadWaited >= loadWaitSeconds) {
      return { ok: true, warning: `e2e-run: machine load is ${now.toFixed(0)} (limit ${loadLimit}) after ${Math.round(loadWaited)} s of waiting; starting anyway, so a failure under this load may pass alone (#1240).` }
    }
    if (!toldLoad) log(`e2e-run: machine load is ${now.toFixed(0)} (limit ${loadLimit}); waiting up to ${loadWaitSeconds} s for it to fall (#1240).`)
    toldLoad = true
    const before = clock()
    await sleep(pollSeconds)
    loadWaited += clock() - before
    // stays registered while it waits for the load; the next round sees a gate that took its lock meanwhile and yields
  }
}

/** A non-negative number from the environment, else the default. */
const envSeconds = (name, fallback) => {
  const value = Number(process.env[name])
  return process.env[name] !== undefined && process.env[name] !== '' && Number.isFinite(value) && value >= 0 ? value : fallback
}

async function main() {
  const args = process.argv.slice(2)
  // Test seams: KANDO_E2E_SLOT_DIR stands in for the git common dir, KANDO_E2E_RUN_CLI for Playwright's CLI (tests must not
  // touch the real slot or start Playwright).
  const cli = process.env.KANDO_E2E_RUN_CLI || join(ROOT, 'node_modules/@playwright/test/cli.js')
  const common = process.env.CI || process.env.E2E_SLOT_HOLDER === 'gate' ? null : process.env.KANDO_E2E_SLOT_DIR || commonDir(ROOT)
  const pid = process.pid
  if (common) {
    const slot = await acquire({
      common, pid, started: procStart(pid), worktree: ROOT,
      waitSeconds: envSeconds('E2E_SLOT_WAIT_SECONDS', SLOT_WAIT_SECONDS),
      loadLimit: envSeconds('E2E_SLOT_LOAD_LIMIT', RELEASE_LOAD_LIMIT),
      loadWaitSeconds: envSeconds('E2E_SLOT_LOAD_WAIT_SECONDS', 300),
      pollSeconds: envSeconds('E2E_SLOT_POLL_SECONDS', 5) || 5,
    })
    if (!slot.ok) {
      console.error(slot.message)
      process.exit(BUSY_EXIT)
    }
    if (slot.warning) console.error(slot.warning)
    process.on('exit', () => deregister(common, pid))
  }
  const child = spawn(process.execPath, [cli, 'test', '-c', join(ROOT, 'tests/e2e/playwright.config.ts'), ...args], { stdio: 'inherit' })
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.on(signal, () => {
      if (child.exitCode === null) child.kill(signal)
    })
  }
  child.on('exit', (code, signal) => {
    if (common) deregister(common, pid)
    process.exit(code ?? (signal ? 128 + ({ SIGINT: 2, SIGTERM: 15, SIGHUP: 1, SIGKILL: 9 }[signal] ?? 1) : 1))
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main()
