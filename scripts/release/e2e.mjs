/**
 * Shared E2E gate helpers (#355): the pre-merge hook (`scripts/e2e-gate.mjs`) and `npm run release`
 * (`scripts/release.mjs`) run the same Playwright command and keep the same pass stamps, so a full run
 * done for a merge also satisfies the release of that exact commit. Pure apart from `findFreePort`.
 */
import { createHash } from 'node:crypto'
import { createServer } from 'node:net'
import { join } from 'node:path'

/** Directory name below the git common dir that holds the pass stamps (shared by all worktrees). */
export const STAMP_DIR = 'kando-e2e-pass'

/** Stamp key of a full-suite run; it satisfies every tier. */
export const FULL_KEY = 'full'

/**
 * Stamp key of a targeted run: the first 12 hex of the SHA-1 of the sorted spec list, so the key does
 * not depend on the order the specs were collected in and a changed list gets a fresh run.
 * @param {string[]} specs basenames without `.spec.ts`
 */
export function stampKey(specs) {
  const sorted = [...new Set(specs)].sort()
  return createHash('sha1').update(sorted.join('\n')).digest('hex').slice(0, 12)
}

/**
 * @param {string} commonDir absolute `git rev-parse --git-common-dir`
 * @param {string} sha
 * @param {string} key `FULL_KEY` or a `stampKey`
 */
export function stampPath(commonDir, sha, key) {
  return join(commonDir, STAMP_DIR, `${sha}.${key}`)
}

/**
 * Stamp files that satisfy a run: a `<sha>.full` stamp covers any tier, a targeted stamp only the same list.
 * @param {string} commonDir
 * @param {string} sha
 * @param {string} key key of the wanted run
 */
export function satisfyingStamps(commonDir, sha, key) {
  const full = stampPath(commonDir, sha, FULL_KEY)
  return key === FULL_KEY ? [full] : [full, stampPath(commonDir, sha, key)]
}

/**
 * Playwright arguments of a gate or release run. `--retries=1` replaces the manual "rerun failed specs
 * once"; two workers when the 1-minute load average exceeds the CPU count (the load flakes of 2026-10-28).
 * @param {{ files?: string[], load?: number, cpus?: number }} [options] spec files; none = the full suite
 */
export function e2eArgs({ files = [], load = 0, cpus = Infinity } = {}) {
  return ['--reporter=line', '--retries=1', ...workerArgs({ load, cpus }), ...files]
}

/**
 * The worker flag of a run: two workers when the 1-minute load average exceeds the CPU count, else Playwright's default.
 * The gate decides it again when its run starts (#1283, `resumeArgs`), after the lock wait and the slot drain.
 * @param {{ load?: number, cpus?: number }} [options]
 */
export function workerArgs({ load = 0, cpus = Infinity } = {}) {
  return load > cpus ? ['--workers=2'] : []
}

/** Strips ANSI colour codes from reporter output. */
export function stripAnsi(text) {
  // eslint-disable-next-line no-control-regex
  return text.replace(/\u001B\[[0-9;]*m/g, '')
}

/**
 * Failing and flaky tests of a Playwright `line` reporter log. A flaky test passed only on retry:
 * the gate prints it and does not block.
 * @returns {{ failed: number, flaky: string[] }}
 */
export function parseSummary(log) {
  const lines = stripAnsi(log).split('\n')
  const failedLine = lines.findLast(line => /^\s*\d+ failed\s*$/.test(line))
  const failed = failedLine ? Number(failedLine.trim().split(' ')[0]) : 0
  const flaky = []
  const header = lines.findLastIndex(line => /^\s*\d+ flaky\s*$/.test(line))
  if (header >= 0) {
    for (const line of lines.slice(header + 1)) {
      if (/^\s*\[/.test(line)) flaky.push(line.trim())
      else if (line.trim() && !/^\s/.test(line)) break
    }
  }
  return { failed, flaky }
}

/** A free TCP port, asked from the OS. */
export function findFreePort() {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.unref()
    server.on('error', reject)
    server.listen(0, () => {
      const { port } = server.address()
      server.close(() => resolve(port))
    })
  })
}

/**
 * Porcelain lines of a tree that the E2E run must not leave behind. The version files may legitimately
 * be dirty already (a re-run accepts a bumped tree), everything else means the run or the tree is not
 * what `HEAD` says.
 * @param {string} porcelain output of `git status --porcelain`
 * @param {string[]} allowed repo-relative paths that may be modified
 */
export function dirtyOutside(porcelain, allowed = []) {
  return porcelain.split('\n').filter(line => line.trim() && !allowed.includes(line.slice(3).trim()))
}

/** The refusal printed when the release E2E step fails; nothing was committed, pushed or uploaded yet. */
export function e2eRefusal({ failed, code }) {
  const detail = failed > 0 ? `${failed} failing` : `no failing count in the output, exit ${code}`
  return `Release refused: the full E2E suite failed (${detail}); nothing was committed, pushed or uploaded`
}

/** One-minute load average above which the release's full E2E suite is not started (load-sensitive specs fail at 50-70 although they pass alone). */
export const RELEASE_LOAD_LIMIT = 30

/** How long the release waits for the load to fall before it refuses (seconds): verify's own load decays within about a minute, outside load does not (#1255). */
export const RELEASE_LOAD_WAIT_SECONDS = 180

/** Seconds between two load readings while the release waits. */
export const RELEASE_LOAD_POLL_SECONDS = 5

/**
 * The refusal when the machine is too busy for the release's full E2E run, or null. `RELEASE_IGNORE_LOAD=1` overrides it.
 * @param {number} load one-minute load average
 * @param {string} [ignore] value of `RELEASE_IGNORE_LOAD`
 * @param {number} [waited] seconds the release already waited for the load to fall
 */
export function loadRefusal(load, ignore, waited = 0) {
  if (ignore === '1' || load <= RELEASE_LOAD_LIMIT) return null
  const after = waited > 0 ? ` after waiting ${Math.round(waited)} s for it to fall` : ''
  return `Release paused: machine load is ${load.toFixed(0)}${after} (limit ${RELEASE_LOAD_LIMIT}); the full E2E suite fails load-sensitive specs at that load. Let running workers or E2E runs finish and rerun, or set RELEASE_IGNORE_LOAD=1; nothing was committed, pushed or uploaded`
}

/**
 * The load check of the release's full E2E run (#1255). It runs right after `npm run verify`, whose own load still sits in the
 * one-minute average, so the first reading alone cannot tell verify's load from a real outside load. Verify's load decays within
 * about a minute, an outside load stays: read again until the load is at or below the limit, refuse only when it is still above
 * it when the window ends. `RELEASE_IGNORE_LOAD=1` skips the check without a reading.
 * @param {object} o
 * @param {() => number} o.load one-minute load average
 * @param {(seconds: number) => Promise<void>} o.sleep
 * @param {string} [o.ignore] value of `RELEASE_IGNORE_LOAD`
 * @param {number} [o.limit]
 * @param {number} [o.windowSeconds] longest wait for the load to fall
 * @param {number} [o.pollSeconds]
 * @param {(line: string) => void} [o.log]
 * @returns {Promise<string | null>} the refusal, or null to go on
 */
export async function awaitQuietLoad({ load, sleep, ignore, limit = RELEASE_LOAD_LIMIT, windowSeconds = RELEASE_LOAD_WAIT_SECONDS, pollSeconds = RELEASE_LOAD_POLL_SECONDS, log = () => {} }) {
  if (ignore === '1') return null
  let now = load()
  if (now <= limit) return null
  log(`Machine load is ${now.toFixed(0)} (limit ${limit}); waiting up to ${windowSeconds} s for it to fall (verify's own load decays; outside load does not).`)
  let waited = 0
  while (now > limit && waited < windowSeconds) {
    const step = Math.min(pollSeconds, windowSeconds - waited)
    await sleep(step)
    waited += step
    now = load()
  }
  return loadRefusal(now, ignore, waited)
}
