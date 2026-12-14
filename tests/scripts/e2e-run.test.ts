// @vitest-environment node
/**
 * The machine slot of `npm run test:e2e` (#1240, scripts/e2e-run.mjs): runs register and wait out a gate run (and, bounded,
 * a high load); the gate side (the merge hook's drain wait) is in e2e-before-merge-hook.slot.test.ts. Every test works in a
 * temp dir that stands in for the git common dir, never in the real one.
 */
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  acquire, BUSY_EXIT, deregister, describeHolder, entryStale, gateHolder, LOCK_DIR, liveRuns, procStart, register, RUNS_DIR,
} from '../../scripts/e2e-run.mjs'

const root = resolve(__dirname, '../..')
const temp = () => mkdtempSync(join(tmpdir(), 'kando-e2e-slot-'))
const sleepers: ReturnType<typeof spawn>[] = []
/** A live process with its real start time, as a registered run would be. */
const live = () => {
  const child = spawn('sleep', ['60'], { stdio: 'ignore' })
  sleepers.push(child)
  return { pid: child.pid!, started: procStart(child.pid!) }
}
afterEach(() => {
  for (const child of sleepers.splice(0)) child.kill()
})
const entries = (common: string) => (existsSync(join(common, RUNS_DIR)) ? readdirSync(join(common, RUNS_DIR)).sort() : [])
/** The gate lock, owned by default by a live process (a dead owner reads as a stale lock, which a run passes). */
const holdGate = (common: string, owner?: string) => {
  if (owner === undefined) {
    const gate = live()
    owner = `${gate.pid}\t${gate.started}\t55\tfeedc0ffee1234567\t118\t${Math.floor(Date.now() / 1000) - 600}\n`
  }
  mkdirSync(join(common, LOCK_DIR))
  if (owner !== '') writeFileSync(join(common, LOCK_DIR, 'owner'), owner)
}

describe('registered runs (#1240)', () => {
  it('counts two runs of one worktree, and a repeated deregister is a no-op', () => {
    const common = temp()
    const a = live()
    const b = live()
    register(common, { ...a, worktree: '/wt', epoch: 1 })
    register(common, { ...b, worktree: '/wt', epoch: 1 })
    expect(liveRuns(common).map(run => run.pid).sort()).toEqual([a.pid, b.pid].sort())
    deregister(common, a.pid)
    deregister(common, a.pid)
    expect(liveRuns(common).map(run => run.pid)).toEqual([b.pid])
  })

  it('removes the entry of a dead pid (a run killed with SIGKILL) and of a reused pid', () => {
    const common = temp()
    const reused = live()
    register(common, { pid: 999999, started: 'x', worktree: '/wt', epoch: 1 })
    register(common, { pid: reused.pid, started: 'Mon Jan  1 00:00:00 2024', worktree: '/wt', epoch: 1 })
    expect(liveRuns(common)).toEqual([])
    expect(entries(common)).toEqual([])
  })

  it('counts an empty entry as being written for a minute, then removes it; a temp file is never a run', () => {
    const common = temp()
    mkdirSync(join(common, RUNS_DIR))
    writeFileSync(join(common, RUNS_DIR, '123'), '')
    writeFileSync(join(common, RUNS_DIR, '.123.tmp'), '123\tx\t/wt\t1\n')
    expect(liveRuns(common)).toHaveLength(1)
    const old = new Date(Date.now() - 120_000)
    utimesSync(join(common, RUNS_DIR, '123'), old, old)
    expect(liveRuns(common)).toEqual([])
    expect(entries(common)).toEqual(['.123.tmp'])
  })

  it('reads a start time that ps cannot tell as "the pid is alive"', () => {
    const probe = { alive: () => true, procStart: () => '' }
    expect(entryStale('5\tMon Jan  1 00:00:00 2024\t/wt\t1', 0, probe)).toBe(false)
    expect(entryStale('5\t-\t/wt\t1', 0, probe)).toBe(false)
    expect(entryStale('garbage', 0, probe)).toBe(false)
    expect(entryStale('garbage', 61_000, probe)).toBe(true)
  })

  it('reads the gate lock: none, held without an owner file yet, held', () => {
    const common = temp()
    expect(gateHolder(common)).toBeNull()
    holdGate(common, '')
    expect(gateHolder(common)).toBe('')
    const gate = live()
    writeFileSync(join(common, LOCK_DIR, 'owner'), `${gate.pid}\t${gate.started}\t55\tfeedc0ffee1234567\t118\t0\n`)
    expect(gateHolder(common)).toBe(`${gate.pid}\t${gate.started}\t55\tfeedc0ffee1234567\t118\t0`)
    expect(describeHolder('1\tx\t55\tfeedc0ffee1234567\t118\t600', 1200)).toBe('PR #55, head feedc0ffee12, 118 spec files, running for 10 min')
    expect(describeHolder('')).toBe('a gate run (no owner details yet)')
  })

  // Review of #1248: a hook killed at its timeout leaves its lock behind; the hook takes such a lock over (lock_stale), so a
  // run must not wait on it either, or every run waits 30 min and ends in a false E2E SLOT BUSY.
  it('reads a stale gate lock as free, as the hook does, and leaves it for the hook to take over', () => {
    const owner = live()
    const cases: [string, (common: string) => void, string | null][] = [
      ['dead owner', common => holdGate(common, `999999\t${owner.started}\t55\tfeed\t3\t0\n`), null],
      ['reused pid', common => holdGate(common, `${owner.pid}\tMon Jan  1 00:00:00 2024\t55\tfeed\t3\t0\n`), null],
      ['old lock without owner file', (common) => {
        holdGate(common, '')
        const old = new Date(Date.now() - 120_000)
        utimesSync(join(common, LOCK_DIR), old, old)
      }, null],
      ['live owner', common => holdGate(common, `${owner.pid}\t${owner.started}\t55\tfeed\t3\t0\n`), `${owner.pid}\t${owner.started}\t55\tfeed\t3\t0`],
      ['young lock without owner file', common => holdGate(common, ''), ''],
    ]
    for (const [name, make, expected] of cases) {
      const common = temp()
      make(common)
      expect(gateHolder(common), name).toBe(expected)
      expect(existsSync(join(common, LOCK_DIR)), name).toBe(true) // never removed by a run
    }
  })

  it('runs at once past a lock whose owner died (a hook killed at its timeout)', async () => {
    const common = temp()
    holdGate(common, '999999\tx\t55\tfeed\t3\t0\n')
    expect(await acquire({ common, pid: 4711, started: 'x', worktree: '/wt', waitSeconds: 0, load: () => 1, sleep: async () => {}, log: () => {} })).toEqual({ ok: true })
  })
})

describe('acquire (#1240)', () => {
  /** A fake clock that advances by each sleep, and a sleep that can act on the n-th call. */
  const fakeTime = (onSleep: (call: number) => void = () => {}) => {
    let now = 0
    let calls = 0
    return {
      clock: () => now,
      sleep: async (seconds: number) => {
        calls++
        onSleep(calls)
        now += seconds
      },
      calls: () => calls,
    }
  }
  const base = (common: string) => ({ common, pid: 4711, started: 'x', worktree: '/wt', pollSeconds: 5, log: () => {} })

  it('takes a free slot at once and stays registered', async () => {
    const common = temp()
    const time = fakeTime()
    expect(await acquire({ ...base(common), load: () => 1, ...time })).toEqual({ ok: true })
    expect(entries(common)).toEqual(['4711'])
    expect(time.calls()).toBe(0)
  })

  it('sees a gate lock taken before its check: waits unregistered, runs once the gate is done', async () => {
    const common = temp()
    holdGate(common)
    const seen: string[][] = []
    const time = fakeTime((call) => {
      seen.push(entries(common))
      if (call === 2) execFileSync('rm', ['-rf', join(common, LOCK_DIR)])
    })
    const logs: string[] = []
    expect(await acquire({ ...base(common), load: () => 1, ...time, log: line => logs.push(line) })).toEqual({ ok: true })
    expect(seen).toEqual([[], []]) // never registered while the gate held the lock
    expect(entries(common)).toEqual(['4711'])
    expect(logs).toHaveLength(1)
    expect(logs[0]).toContain('waiting up to 1800 s for the pre-merge gate\'s E2E run (PR #55, head feedc0ffee12')
  })

  it('gives up with E2E SLOT BUSY after its wait, unregistered', async () => {
    const common = temp()
    holdGate(common)
    const result = await acquire({ ...base(common), waitSeconds: 12, load: () => 1, ...fakeTime() })
    expect(result.ok).toBe(false)
    expect(!result.ok && result.message).toContain('E2E SLOT BUSY')
    expect(!result.ok && result.message).toContain('PR #55')
    expect(entries(common)).toEqual([])
  })

  it('waits out a high load while registered, then runs', async () => {
    const common = temp()
    const loads = [45, 40, 12]
    const seen: string[][] = []
    const time = fakeTime(() => seen.push(entries(common)))
    expect(await acquire({ ...base(common), load: () => loads.shift()!, ...time })).toEqual({ ok: true })
    expect(seen).toEqual([['4711'], ['4711']])
  })

  it('starts with a warning when the load stays high past its wait', async () => {
    const common = temp()
    const result = await acquire({ ...base(common), loadWaitSeconds: 10, load: () => 80, ...fakeTime() })
    expect(result).toEqual({ ok: true, warning: expect.stringContaining('machine load is 80 (limit 30) after 10 s') })
    expect(entries(common)).toEqual(['4711'])
  })

  it('yields to a gate that takes its lock during the load wait', async () => {
    const common = temp()
    const seen: string[][] = []
    const time = fakeTime((call) => {
      seen.push(entries(common))
      if (call === 1) holdGate(common)
      if (call === 3) execFileSync('rm', ['-rf', join(common, LOCK_DIR)])
    })
    const loads = [45, 10]
    expect(await acquire({ ...base(common), load: () => loads.shift() ?? 10, ...time })).toEqual({ ok: true })
    // registered while waiting for the load; unregistered while the gate held the lock
    expect(seen).toEqual([['4711'], [], []])
    expect(entries(common)).toEqual(['4711'])
  })
})

describe('npm run test:e2e wrapper (#1240)', () => {
  const script = join(root, 'scripts/e2e-run.mjs')
  /** A stand-in for Playwright's CLI: prints its arguments and the slot's entries, then exits with FAKE_EXIT. */
  const fakeCli = () => {
    const dir = temp()
    const cli = join(dir, 'cli.mjs')
    writeFileSync(cli, [
      "import { existsSync, readdirSync } from 'node:fs'",
      "import { join } from 'node:path'",
      "const runs = join(process.env.KANDO_E2E_SLOT_DIR, 'kando-e2e-runs')",
      "console.log(JSON.stringify({ args: process.argv.slice(2), entries: existsSync(runs) ? readdirSync(runs) : [], holder: process.env.E2E_SLOT_HOLDER ?? '' }))",
      "process.exit(Number(process.env.FAKE_EXIT ?? 0))",
    ].join('\n'))
    return cli
  }
  const run = (common: string, env: Record<string, string> = {}) => spawnSync(process.execPath, [script, 'tests/e2e/smoke.spec.ts', '--reporter=line'], {
    encoding: 'utf8',
    env: { ...process.env, CI: '', E2E_SLOT_HOLDER: '', KANDO_E2E_SLOT_DIR: common, KANDO_E2E_RUN_CLI: fakeCli(), E2E_SLOT_LOAD_LIMIT: '100000', ...env },
  })

  it('runs Playwright registered, with the arguments passed through, then deregisters and keeps the exit code', () => {
    const common = temp()
    const result = run(common, { FAKE_EXIT: '3' })
    expect(result.status, result.stderr).toBe(3)
    const out = JSON.parse(result.stdout.trim()) as { args: string[], entries: string[] }
    expect(out.args).toEqual(['test', '-c', join(root, 'tests/e2e/playwright.config.ts'), 'tests/e2e/smoke.spec.ts', '--reporter=line'])
    expect(out.entries).toHaveLength(1)
    expect(entries(common)).toEqual([])
  })

  it('refuses with E2E SLOT BUSY and exit 75 while the gate holds the lock, without starting Playwright', () => {
    const common = temp()
    holdGate(common)
    const result = run(common, { E2E_SLOT_WAIT_SECONDS: '0' })
    expect(result.status).toBe(BUSY_EXIT)
    expect(result.stderr).toContain('E2E SLOT BUSY')
    expect(result.stdout).toBe('')
    expect(entries(common)).toEqual([])
  })

  it('takes no slot for the gate\'s own run and in CI', () => {
    for (const env of [{ E2E_SLOT_HOLDER: 'gate' }, { CI: '1' }] as Record<string, string>[]) {
      const common = temp()
      holdGate(common) // the gate's own lock: its run must not wait on it
      const result = run(common, { ...env, E2E_SLOT_WAIT_SECONDS: '0' })
      expect(result.status, JSON.stringify(env)).toBe(0)
      expect((JSON.parse(result.stdout.trim()) as { entries: string[] }).entries).toEqual([])
    }
  })

  it('forwards SIGTERM to Playwright and deregisters', async () => {
    const common = temp()
    const dir = temp()
    const cli = join(dir, 'cli.mjs')
    // the handler first, then the line the test waits for: printed first, a SIGTERM could land before the handler existed
    writeFileSync(cli, "process.on('SIGTERM', () => { console.log('got SIGTERM'); process.exit(143) }); setTimeout(() => {}, 60000); console.log('started')\n")
    const child = spawn(process.execPath, [script], { env: { ...process.env, CI: '', E2E_SLOT_HOLDER: '', KANDO_E2E_SLOT_DIR: common, KANDO_E2E_RUN_CLI: cli, E2E_SLOT_LOAD_LIMIT: '100000' } })
    let out = ''
    const done = new Promise<number | null>(resolve => child.on('close', resolve))
    await new Promise<void>((started) => {
      child.stdout.on('data', (chunk: Buffer) => {
        out += chunk.toString()
        if (out.includes('started')) started()
      })
    })
    expect(entries(common)).toHaveLength(1)
    child.kill('SIGTERM')
    expect(await done).toBe(143)
    expect(out).toContain('got SIGTERM')
    expect(entries(common)).toEqual([])
  }, 20_000)

  it('package.json routes test:e2e through the wrapper', () => {
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { scripts: Record<string, string> }
    expect(pkg.scripts['test:e2e']).toBe('node scripts/e2e-run.mjs')
  })
})
