// @vitest-environment node
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { root, ledger } from '../helpers/e2eBeforeMergeHook'

// The gate side of the machine slot (#1240): holding its lock, the hook waits for the runs that `npm run test:e2e`
// (scripts/e2e-run.mjs) registered in <git common dir>/kando-e2e-runs, inside its lock wait. Setup as in the #830 lock tests:
// a one-commit checkout poses as the PR head, a fake gh answers for it, a fake npm logs the slot variable and its arguments.
const sleepers: ReturnType<typeof spawn>[] = []
afterEach(() => {
  for (const child of sleepers.splice(0)) child.kill()
})
/** A live process and its start time, as a registered run. */
const liveRun = () => {
  const child = spawn('sleep', ['60'], { stdio: 'ignore' })
  sleepers.push(child)
  const started = execFileSync('ps', ['-o', 'lstart=', '-p', String(child.pid)], { encoding: 'utf8' }).trim()
  return { child, pid: child.pid!, started }
}

const setup = () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'kando-hook-slot-')))
  const git = (...args: string[]) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim()
  git('init', '-q')
  git('remote', 'add', 'origin', 'https://github.com/o/r.git')
  cpSync(join(root, 'scripts'), join(dir, 'scripts'), { recursive: true })
  for (const entry of ['.claude', 'tests', 'package.json', 'node_modules']) symlinkSync(join(root, entry), join(dir, entry))
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', `head ${dir}`)
  const sha = git('rev-parse', 'HEAD')
  const bin = mkdtempSync(join(tmpdir(), 'kando-hook-slot-bin-'))
  writeFileSync(join(bin, 'gh'), [
    '#!/bin/sh',
    'case "$*" in',
    '  *pulls/77/files*) echo scripts/e2e-gate.mjs ;;',
    `  *pulls/77*) echo '{"head":{"sha":"${sha}"},"base":{"ref":"main"},"body":"Gate change."}' ;;`,
    '  *) exit 1 ;;',
    'esac',
    '',
  ].join('\n'))
  const npmLog = join(bin, 'npm.log')
  writeFileSync(join(bin, 'npm'), '#!/bin/bash\necho "slot=${E2E_SLOT_HOLDER:-none} $*" >> "$FAKE_NPM_LOG"\n')
  chmodSync(join(bin, 'gh'), 0o755)
  chmodSync(join(bin, 'npm'), 0o755)
  const runsDir = join(dir, '.git', 'kando-e2e-runs')
  const lockDir = join(dir, '.git', 'kando-e2e-gate.lock')
  const hookEnv = (env: Record<string, string>) => ({ ...process.env, PATH: `${bin}:${process.env.PATH}`, CLAUDE_PROJECT_DIR: dir, GH_REPO: 'o/r', E2E_GATE: '', E2E_GATE_LOCK_POLL_SECONDS: '0.2', E2E_GATE_RUN_SETTLE_SECONDS: '0', FAKE_NPM_LOG: npmLog, ...env })
  const input = JSON.stringify({ tool_input: { command: 'gh pr merge 77 --merge' } })
  const hookPath = resolve(root, '.claude/hooks/e2e-before-merge.sh')
  const run = (env: Record<string, string> = {}) => spawnSync('bash', [hookPath], { input, encoding: 'utf8', env: hookEnv(env) })
  const runAsync = (env: Record<string, string>, onStderr: (stderr: string) => void) => new Promise<{ status: number | null, stderr: string }>((done) => {
    const child = spawn('bash', [hookPath], { env: hookEnv(env), stdio: ['pipe', 'ignore', 'pipe'] })
    let stderr = ''
    child.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString(); onStderr(stderr) })
    child.on('close', status => done({ status, stderr }))
    child.stdin.end(input)
  })
  const register = (pid: number | string, started: string, worktree = '/wt/other') => {
    mkdirSync(runsDir, { recursive: true })
    writeFileSync(join(runsDir, String(pid)), `${pid}\t${started}\t${worktree}\t${Math.floor(Date.now() / 1000) - 120}\n`)
  }
  const npmCalls = () => (existsSync(npmLog) ? readFileSync(npmLog, 'utf8').trim().split('\n') : [])
  const ledgerRows = () => readFileSync(ledger, 'utf8').split('\n').filter(row => row.includes(sha)).map(row => row.split('\t'))
  const runs = () => (existsSync(runsDir) ? readdirSync(runsDir) : [])
  return { run, runAsync, register, npmCalls, ledgerRows, runs, lockDir }
}

describe('e2e-before-merge hook: machine slot (#1240)', () => {
  it('blocks as busy without running while a registered run is live, and releases its lock', () => {
    const t = setup()
    const other = liveRun()
    t.register(other.pid, other.started)
    const result = t.run({ E2E_GATE_LOCK_WAIT_SECONDS: '0' })
    expect(result.status).toBe(2)
    expect(result.stderr).toContain('GATE BUSY: other E2E runs on this machine have not ended')
    expect(result.stderr).toContain(`pid ${other.pid} in /wt/other, running for 2 min`)
    expect(t.npmCalls()).toEqual([])
    expect(existsSync(t.lockDir)).toBe(false)
    expect(t.runs()).toEqual([String(other.pid)]) // a live run's entry stays
    expect(t.ledgerRows().at(-1)?.[6]).toBe('busy')
  }, 30_000)

  it('holds its lock while it waits, and runs once the registered run ends', async () => {
    const t = setup()
    const other = liveRun()
    t.register(other.pid, other.started)
    let ended = false
    let lockHeld = false
    const result = await t.runAsync({ E2E_GATE_LOCK_WAIT_SECONDS: '10' }, (stderr) => {
      if (ended || !stderr.includes('waiting up to')) return
      ended = true
      lockHeld = existsSync(t.lockDir) // a run that starts now sees the lock and waits (register, then check)
      other.child.kill()
    })
    expect(result.status, result.stderr).toBe(0)
    expect(ended, result.stderr).toBe(true)
    expect(lockHeld).toBe(true)
    expect(result.stderr).toContain('holding the gate lock, waiting up to')
    expect(t.npmCalls()).toHaveLength(1)
    expect(t.runs()).toEqual([]) // the ended run's entry was stale and removed
    expect(existsSync(t.lockDir)).toBe(false)
  }, 30_000)

  it('removes stale entries (a dead pid, a reused pid, an old empty file) and runs', () => {
    const t = setup()
    const reused = liveRun()
    t.register(999999, 'Mon Jan  1 00:00:00 2024')
    t.register(reused.pid, 'Mon Jan  1 00:00:00 2024')
    t.register('555', '')
    writeFileSync(join(t.lockDir, '..', 'kando-e2e-runs', '555'), '')
    execFileSync('touch', ['-t', '202401010000', join(t.lockDir, '..', 'kando-e2e-runs', '555')])
    const result = t.run({ E2E_GATE_LOCK_WAIT_SECONDS: '0' })
    expect(result.status, result.stderr).toBe(0)
    expect(t.runs()).toEqual([])
    expect(t.npmCalls()).toHaveLength(1)
  }, 30_000)

  it('runs its own E2E with the slot marked as the gate\'s, so the run does not wait on the gate lock', () => {
    const t = setup()
    const result = t.run()
    expect(result.status, result.stderr).toBe(0)
    expect(t.npmCalls()[0]).toMatch(/^slot=gate run test:e2e -- /)
  }, 30_000)
})
