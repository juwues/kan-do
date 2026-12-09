// @vitest-environment node
import { spawn, spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { hookRepo, LIGHT_CHECKS } from '../helpers/hookRepo'

// #955: the Stop hook (.claude/hooks/verify.sh) runs the light sprint tier on a branch that targets `next` and the full
// checks on every other branch. The real hook runs in a throwaway repo with stubbed npm/npx.
// #1127: the static checks run beside the unit tests, so the order of their calls is not fixed; the rendered scan comes last.

const cleanups: (() => void)[] = []
afterEach(() => cleanups.splice(0).forEach(cleanup => cleanup()))

function repoFor(options: Parameters<typeof hookRepo>[0]) {
  const repo = hookRepo(options)
  cleanups.push(repo.cleanup)
  return repo
}

const ledgerRow = (repo: ReturnType<typeof hookRepo>) =>
  readFileSync(join(repo.repo, '.git/agent-ledgers/checks.tsv'), 'utf8').trim().split('\n').map(line => line.split('\t')).at(-1)!

function runVerify(options: Parameters<typeof hookRepo>[0], stub: Record<string, string> = {}) {
  const repo = repoFor(options)
  const result = spawnSync('bash', [join(repo.root, '.claude/hooks/verify.sh')], { env: { ...repo.env, ...stub, CLAUDE_PROJECT_DIR: repo.repo }, input: '{"session_id":"verify-hook-test"}', encoding: 'utf8' })
  return { status: result.status, stderr: result.stderr, calls: repo.calls(), row: ledgerRow(repo), repo }
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/** The checks ran, the static ones and the unit tests in any order, then `last` in this order */
function expectChecks(calls: string[], unit: string[], last: string[]) {
  const head = calls.slice(0, calls.length - last.length)
  expect([...head].sort()).toEqual([...LIGHT_CHECKS, ...unit].sort())
  expect(head.filter(call => unit.includes(call))).toEqual(unit)
  expect(calls.slice(head.length)).toEqual(last)
}

// #973: the sprint tier adds the config and ratchet tests (`--changed` does not select them, PR #964 went red in CI) and
// the rendered design scan of the branch's own change (#968 surfaced only in hardening).
const SPRINT_UNIT = ['npx vitest run --changed origin/next --passWithNoTests', 'npx vitest run tests/config tests/scripts/e2e-gate.test.ts']

describe('verify.sh tiers (#955, #962, #973)', () => {
  it('main-based branch: every check and the rendered design scan', () => {
    const { status, calls, row } = runVerify({ sprint: false })
    expect(status).toBe(0)
    expectChecks(calls, ['npx vitest run'], ['design-scan'])
    expect(row.slice(1, 4)).toEqual(['verify', 'feat/1-x', '-'])
    expect(row[6]).toBe('pass')
  })

  // #962: the fast testing mode is gone; a checkout that still holds `fast` in the retired file runs the full set
  it('main-based branch with a retired `fast` mode file: still every check', () => {
    const { calls, row } = runVerify({ sprint: false, modeFile: 'fast' })
    expectChecks(calls, ['npx vitest run'], ['design-scan'])
    expect(row[3]).toBe('-')
  })

  // review of PR #960: once origin/next is gone, a branch configured for next is checked in full, not skipped
  it('branch configured for next after origin/next is gone: every check as on main', () => {
    const repo = repoFor({ sprint: true })
    repo.git('config', 'branch.feat/1-x.gh-merge-base', 'next')
    repo.git('update-ref', '-d', 'refs/remotes/origin/next')
    const result = spawnSync('bash', [join(repo.root, '.claude/hooks/verify.sh')], { env: { ...repo.env, CLAUDE_PROJECT_DIR: repo.repo }, input: '{"session_id":"verify-hook-test"}', encoding: 'utf8' })
    expect(result.status).toBe(0)
    expectChecks(repo.calls(), ['npx vitest run'], ['design-scan'])
  })

  it.each([undefined, 'fast'])('next-based branch (mode file %s): the light set against origin/next, tests/config and the rendered scan', (modeFile) => {
    const { status, calls, row } = runVerify({ sprint: true, modeFile })
    expect(status).toBe(0)
    // the config tests start once the changed-file tests ended, as before
    expectChecks(calls, SPRINT_UNIT, ['design-scan'])
    expect(row.slice(1, 4)).toEqual(['verify', 'feat/1-x', 'sprint'])
  })
})

describe('verify.sh runs its checks side by side (#1127)', () => {
  it('a pass logs every step\'s seconds in the ledger row', () => {
    const { status, row } = runVerify({ sprint: false })
    expect(status).toBe(0)
    expect(row[4]).toMatch(/^lint=\d+,typecheck=\d+,design-detect=\d+,unit-tests=\d+,scan=\d+$/)
    expect(row[6]).toBe('pass')
  })

  it('the unit tests start while lint still runs, and the hook waits for lint', () => {
    const { status, calls } = runVerify({ sprint: false }, { STUB_SLOW: 'npm run lint:ci' })
    expect(status).toBe(0)
    expect(calls.indexOf('npx vitest run')).toBeLessThan(calls.indexOf('end npm run lint:ci'))
    expect(calls.at(-1)).toBe('design-scan')
  })

  // review of PR #1128: `nuxt typecheck` rewrites `.nuxt/eslint.config.mjs`, which ESLint loads
  it('typecheck starts only after lint ended, and design:detect after typecheck', () => {
    const { status, calls } = runVerify({ sprint: false }, { STUB_SLOW: 'npm run lint:ci|npm run typecheck', STUB_SLOW_SECONDS: '1' })
    expect(status).toBe(0)
    expect(calls.indexOf('npm run typecheck')).toBeGreaterThan(calls.indexOf('end npm run lint:ci'))
    expect(calls.indexOf('npm run design:detect')).toBeGreaterThan(calls.indexOf('end npm run typecheck'))
  })

  it('lint and the unit tests both failing: one block names both in order, shows both outputs, logs the first', () => {
    const { status, stderr, calls, row } = runVerify({ sprint: false }, { STUB_FAIL: 'npx vitest run|npm run lint:ci' })
    expect(status).toBe(2)
    expect(stderr).toContain('Verification failed at: lint unit-tests')
    expect(stderr).toContain('stub failure: npm run lint:ci')
    expect(stderr).toContain('stub failure: npx vitest run')
    expect(stderr).not.toContain('--- typecheck')
    expect(row[6]).toBe('fail:lint')
    expect(row[4]).toMatch(/^lint=\d+,typecheck=\d+,design-detect=\d+,unit-tests=\d+$/)
    // a failed check stops before the rendered scan
    expect(calls).not.toContain('design-scan')
  })

  it('a step that fails before a slow one ends: the hook waits for the slow one and leaves nothing running', () => {
    const { status, calls, row, repo } = runVerify({ sprint: false }, { STUB_FAIL: 'npm run lint:ci', STUB_SLOW: 'npm run typecheck' })
    expect(status).toBe(2)
    expect(row[6]).toBe('fail:lint')
    expect(calls).toContain('end npm run typecheck')
    expect(repo.slowPids().filter(alive)).toEqual([])
  })

  it('a hook killed at its timeout stops the checks it started', async () => {
    const repo = repoFor({ sprint: false })
    const child = spawn('bash', [join(repo.root, '.claude/hooks/verify.sh')], { env: { ...repo.env, STUB_SLOW: 'npx vitest run', STUB_SLOW_SECONDS: '30', CLAUDE_PROJECT_DIR: repo.repo } })
    child.stdin.end('{"session_id":"verify-hook-test"}')
    await expect.poll(() => repo.slowPids().length, { timeout: 10_000 }).toBe(2)
    const exited = new Promise(resolve => child.on('exit', resolve))
    child.kill('SIGTERM')
    await exited
    await expect.poll(() => repo.slowPids().filter(alive), { timeout: 5000 }).toEqual([])
    expect(repo.calls()).not.toContain('end npx vitest run')
  })

  // review of PR #1128: a chain killed during its first step must not start the next one
  it.each([
    [false, 'npm run lint:ci', 'npm run typecheck'],
    [true, 'npx vitest run --changed origin/next --passWithNoTests', 'npx vitest run tests/config tests/scripts/e2e-gate.test.ts'],
  ])('a hook killed during a step (sprint %s) starts no later step of that chain', async (sprint, slow, next) => {
    const repo = repoFor({ sprint })
    const child = spawn('bash', [join(repo.root, '.claude/hooks/verify.sh')], { env: { ...repo.env, STUB_SLOW: slow, STUB_SLOW_SECONDS: '30', CLAUDE_PROJECT_DIR: repo.repo } })
    child.stdin.end('{"session_id":"verify-hook-test"}')
    await expect.poll(() => repo.slowPids().length, { timeout: 10_000 }).toBe(2)
    const exited = new Promise(resolve => child.on('exit', resolve))
    child.kill('SIGTERM')
    await exited
    await expect.poll(() => repo.slowPids().filter(alive), { timeout: 5000 }).toEqual([])
    await new Promise(resolve => setTimeout(resolve, 1000))
    expect(repo.calls()).not.toContain(next)
  })
})
