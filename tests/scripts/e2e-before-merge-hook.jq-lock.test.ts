// @vitest-environment node
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { root, ledger, bin, project, merge, restMerge } from '../helpers/e2eBeforeMergeHook'

// Split from one file so Vitest runs the parts in parallel (#1127); shared setup: tests/helpers/e2eBeforeMergeHook.ts.

// kd#2: a missing `jq` used to leave the command empty, so the hook saw no merge and let it through unchecked.
describe('e2e-before-merge hook without jq (kd#2)', () => {
  it('with jq, an odd payload shape is blocked like the same shape without jq, and the block message runs no command', () => {
    for (const tool_input of [{ command: [merge()] }, merge()]) {
      const result = spawnSync('bash', [resolve(root, '.claude/hooks/e2e-before-merge.sh')], {
        input: JSON.stringify({ tool_input }),
        encoding: 'utf8',
        env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, ...project('o/r'), GH_REPO: 'o/r' },
      })
      expect(result.status).toBe(2)
      expect(result.stderr).toContain('cannot read the hook input')
      expect(result.stderr).not.toContain('git:')
    }
  })

  // A PATH that holds the tools the hook needs but no jq, resolved from the real PATH.
  const noJqBin = (extra: Record<string, string> = {}) => {
    const dir = mkdtempSync(join(tmpdir(), 'kando-hook-nojq-'))
    for (const tool of ['bash', 'sh', 'cat', 'sed', 'tr', 'grep', 'head', 'dirname', 'mktemp', 'rm', 'awk', 'env', 'git', 'date', 'paste', 'perl']) {
      const found = spawnSync('sh', ['-c', `command -v ${tool}`], { encoding: 'utf8' }).stdout.trim()
      if (found && !(tool in extra)) symlinkSync(found, join(dir, tool))
    }
    for (const [name, body] of Object.entries(extra)) {
      writeFileSync(join(dir, name), body)
      chmodSync(join(dir, name), 0o755)
    }
    return dir
  }
  const run = (path: string, command: string) => spawnSync('/bin/bash', [resolve(root, '.claude/hooks/e2e-before-merge.sh')], {
    input: JSON.stringify({ tool_input: { command } }),
    encoding: 'utf8',
    env: { ...process.env, PATH: path, ...project('o/r'), GH_REPO: 'o/r' },
  })

  it('the test PATH really has no jq', () => {
    expect(spawnSync('sh', ['-c', 'command -v jq'], { env: { PATH: noJqBin() } }).status).not.toBe(0)
  })

  it('blocks a merge with a message that names jq, and lets other commands through', () => {
    const path = noJqBin({ gh: '#!/bin/sh\nexit 1\n' })
    for (const command of [merge(), restMerge(), 'gh -R o/r pr merge 12', 'E2E_GATE=full gh pr merge 12']) {
      const result = run(path, command)
      expect(result.status, command).toBe(2)
      expect(result.stderr, command).toContain('jq is missing')
    }
    for (const command of ['echo hi', 'gh pr view 12', 'git status', "git commit -m 'gh pr merge notes'"]) {
      const result = run(path, command)
      expect(result.status, command).toBe(0)
    }
  })

  it('treats an odd payload shape like unreadable input, and a missing command like no command', () => {
    const path = noJqBin({ gh: '#!/bin/sh\nexit 1\n' })
    const post = (payload: unknown) => spawnSync('/bin/bash', [resolve(root, '.claude/hooks/e2e-before-merge.sh')], {
      input: JSON.stringify(payload),
      encoding: 'utf8',
      env: { ...process.env, PATH: path, ...project('o/r'), GH_REPO: 'o/r' },
    })
    for (const payload of [{ tool_input: { command: [merge()] } }, { tool_input: merge() }]) {
      const result = post(payload)
      expect(result.status, JSON.stringify(payload)).toBe(2)
    }
    for (const payload of [{ tool_input: {} }, { tool_name: 'Bash' }, { tool_input: { command: 'echo hi' } }]) {
      expect(post(payload).status, JSON.stringify(payload)).toBe(0)
    }
  })

  it('blocks a merge too when perl cannot read the input either, and lets unrelated commands through', () => {
    const path = noJqBin({ perl: '#!/bin/sh\nexit 1\n' })
    for (const command of [merge(), restMerge(), '"gh" pr merge 12', "$'\\x67h' pr merge 12"]) {
      const result = run(path, command)
      expect(result.status, command).toBe(2)
      expect(result.stderr, command).toContain('cannot read the hook input')
    }
    for (const command of ['echo hi', 'gh pr view 12', 'git status']) {
      expect(run(path, command).status, command).toBe(0)
    }
  })
})

// The run itself (#830): one gate run per machine (a lock in the git common dir) and the progress a retry resumes from. A
// checkout with one commit poses as the PR head, a fake gh answers for it, and a fake npm plays the Playwright run: it logs its
// arguments, records the first FAKE_PASS spec files as passed in E2E_GATE_PROGRESS (as the reporter would), then passes,
// fails or hangs (FAKE_NPM).
describe('e2e-before-merge hook: gate lock and progress (#830)', () => {
  const fakeNpm = [
    '#!/bin/bash',
    'echo "$*" >> "$FAKE_NPM_LOG"',
    'specs=(); for a in "$@"; do case $a in *.spec.ts) n=${a##*/}; specs+=("${n%.spec.ts}") ;; esac; done',
    'if [ -n "$E2E_GATE_PROGRESS" ]; then',
    '  printf \'{"begin":{%s}}\\n\' "$(for s in "${specs[@]}"; do printf \'"%s":1,\' "$s"; done | sed \'s/,$//\')" >> "$E2E_GATE_PROGRESS"',
    '  i=0; for s in "${specs[@]}"; do',
    '    [ "${FAKE_PASS:-all}" != all ] && [ "$i" -ge "$FAKE_PASS" ] && break',
    '    printf \'{"ok":"%s","id":"%s-1"}\\n\' "$s" "$s" >> "$E2E_GATE_PROGRESS"; i=$((i + 1))',
    '  done',
    'fi',
    'case $FAKE_NPM in sleep) sleep 60 ;; fail) exit 1 ;; esac',
    '',
  ].join('\n')

  /** `base` and `files` shape the PR the gh stub reports (#955: a PR into `next`). */
  const setup = ({ base = 'main', files = 'scripts/e2e-gate.mjs' } = {}) => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'kando-hook-run-')))
    const git = (...args: string[]) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim()
    git('init', '-q')
    git('remote', 'add', 'origin', 'https://github.com/o/r.git')
    cpSync(join(root, 'scripts'), join(dir, 'scripts'), { recursive: true })
    for (const entry of ['.claude', 'tests', 'package.json', 'node_modules']) symlinkSync(join(root, entry), join(dir, entry))
    git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', `head ${dir}`)
    const sha = git('rev-parse', 'HEAD')
    const bin = mkdtempSync(join(tmpdir(), 'kando-hook-run-bin-'))
    writeFileSync(join(bin, 'gh'), [
      '#!/bin/sh',
      'case "$*" in',
      `  *pulls/77/files*) echo ${files} ;;`,
      `  *pulls/77*) echo '{"head":{"sha":"${sha}"},"base":{"ref":"${base}"},"body":"Gate change."}' ;;`,
      '  *) exit 1 ;;',
      'esac',
      '',
    ].join('\n'))
    writeFileSync(join(bin, 'npm'), fakeNpm)
    chmodSync(join(bin, 'gh'), 0o755)
    chmodSync(join(bin, 'npm'), 0o755)
    const npmLog = join(bin, 'npm.log')
    const lockDir = join(dir, '.git', 'kando-e2e-gate.lock')
    const stampDir = join(dir, '.git', 'kando-e2e-pass')
    const hookEnv = (env: Record<string, string>) => ({ ...process.env, PATH: `${bin}:${process.env.PATH}`, CLAUDE_PROJECT_DIR: dir, GH_REPO: 'o/r', E2E_GATE: '', E2E_GATE_LOCK_POLL_SECONDS: '0.2', E2E_GATE_RUN_SETTLE_SECONDS: '0', FAKE_NPM_LOG: npmLog, ...env })
    const input = JSON.stringify({ tool_input: { command: 'gh pr merge 77 --merge' } })
    const hookPath = resolve(root, '.claude/hooks/e2e-before-merge.sh')
    const run = (env: Record<string, string> = {}) => spawnSync('bash', [hookPath], { input, encoding: 'utf8', env: hookEnv(env) })
    /** The hook in the background; `onStderr` sees its stderr as it grows (to act once it reports a state, not after a guessed delay). */
    const runAsync = (env: Record<string, string>, onStderr: (stderr: string) => void) => new Promise<{ status: number | null, stderr: string }>((done) => {
      const child = spawn('bash', [hookPath], { env: hookEnv(env), stdio: ['pipe', 'ignore', 'pipe'] })
      let stderr = ''
      child.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString(); onStderr(stderr) })
      child.on('close', status => done({ status, stderr }))
      child.stdin.end(input)
    })
    const npmCalls = () => (existsSync(npmLog) ? readFileSync(npmLog, 'utf8').trim().split('\n') : [])
    const specsOf = (call = '') => call.split(' ').filter(arg => arg.endsWith('.spec.ts'))
    const ledgerRows = () => readFileSync(ledger, 'utf8').split('\n').filter(row => row.includes(sha)).map(row => row.split('\t'))
    return { dir, sha, run, runAsync, npmCalls, specsOf, lockDir, stampDir, ledgerRows }
  }
  /** A live process that holds the lock, as another gate's hook would. */
  const holdLock = (lockDir: string, owner?: (pid: number, started: string) => string) => {
    const child = spawn('sleep', ['60'], { stdio: 'ignore' })
    const pid = child.pid!
    const started = execFileSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8' }).trim()
    mkdirSync(lockDir)
    writeFileSync(join(lockDir, 'owner'), owner ? owner(pid, started) : `${pid}\t${started}\t55\tfeedc0ffee1234567\t118\t${Math.floor(Date.now() / 1000) - 600}\n`)
    return child
  }

  it('runs the sprint tier for a PR into next and the targeted tier for the same PR into main (#955)', () => {
    const sprint = setup({ base: 'next', files: 'store/tasks.ts' })
    const intoNext = sprint.run()
    expect(intoNext.status, intoNext.stderr).toBe(0)
    expect(intoNext.stderr).toContain('tier=sprint')
    const sprintSpecs = sprint.specsOf(sprint.npmCalls()[0]).map(file => file.replace(/^.*\//, ''))
    expect(sprintSpecs).toEqual(expect.arrayContaining(['smoke.spec.ts', 'drag-and-drop.spec.ts']))
    expect(sprintSpecs.length).toBeGreaterThan(5)
    expect(sprint.ledgerRows().at(-1)?.slice(3, 5)).toEqual(['sprint', String(sprintSpecs.length)])
    const classic = setup({ base: 'main', files: 'store/tasks.ts' })
    const intoMain = classic.run()
    expect(intoMain.status, intoMain.stderr).toBe(0)
    expect(intoMain.stderr).toContain('tier=targeted')
    expect(classic.specsOf(classic.npmCalls()[0]).length).toBeGreaterThan(5)
  })

  it('keeps the hook timeout in step with .claude/settings.json', () => {
    const settings = JSON.parse(readFileSync(join(root, '.claude/settings.json'), 'utf8')) as { hooks: Record<string, { hooks: { command: string, timeout?: number }[] }[]> }
    const entry = Object.values(settings.hooks).flat().flatMap(group => group.hooks).find(h => h.command.includes('e2e-before-merge.sh'))
    const hookText = readFileSync(join(root, '.claude/hooks/e2e-before-merge.sh'), 'utf8')
    expect(entry?.timeout).toBe(Number(/^HOOK_TIMEOUT=(\d+)$/m.exec(hookText)?.[1]))
  })

  // #1283: a full run on 2 workers (load-halved) takes about 25 min and outgrew 1500 s; every phase at its default must fit
  // under the hook timeout, or the hook time left cuts the Linux phase (and a killed hook would not block at all).
  it('fits the lock wait, the macOS run on 2 workers and the Linux phase under the hook timeout at their defaults', () => {
    const hookText = readFileSync(join(root, '.claude/hooks/e2e-before-merge.sh'), 'utf8')
    const num = (re: RegExp) => Number(re.exec(hookText)?.[1])
    const timeout = num(/^HOOK_TIMEOUT=(\d+)$/m)
    const margin = num(/^HOOK_MARGIN=(\d+)$/m)
    const settle = num(/^RUN_SETTLE=\$\{E2E_GATE_RUN_SETTLE_SECONDS:-(\d+)\}/m)
    const lockWait = num(/E2E_GATE_LOCK_WAIT_SECONDS:-(\d+)\}/)
    const budget = num(/E2E_GATE_BUDGET_SECONDS:-(\d+)\}/)
    const linux = num(/E2E_GATE_LINUX_BUDGET_SECONDS:-(\d+)\}/)
    expect([timeout, margin, settle, lockWait, budget, linux].every(Number.isFinite)).toBe(true)
    // the slowest full run measured: 2 workers, 24.6 min (1478 s) on 2026-12-12 with 2132 tests; 2154 tests did not fit 1500 s
    expect(budget).toBeGreaterThanOrEqual(2400)
    expect(lockWait + settle + budget + linux + margin).toBeLessThanOrEqual(timeout)
    // an `npm run test:e2e` (and the Linux runner) waiting on the slot outlasts the longest a gate can hold the lock
    const slotWait = Number(/^export const SLOT_WAIT_SECONDS = (\d+)$/m.exec(readFileSync(join(root, 'scripts/e2e-run.mjs'), 'utf8'))?.[1])
    expect(slotWait).toBeGreaterThanOrEqual(timeout)
    for (const script of ['scripts/e2e-run.mjs', 'scripts/e2e-linux.mjs']) {
      expect(readFileSync(join(root, script), 'utf8'), script).toContain("envSeconds('E2E_SLOT_WAIT_SECONDS', SLOT_WAIT_SECONDS)")
    }
    // an override of the settle time is clamped, so it cannot eat the run's budget
    expect(hookText).toMatch(/^\[ "\$RUN_SETTLE" -gt 300 \] && RUN_SETTLE=300/m)
  })

  it('picks the workers when the run starts and says which (#1283)', () => {
    const t = setup()
    // a load that does not fall ends the settle wait after two polls (10 s), then the run starts on 2 workers
    const loaded = t.run({ E2E_GATE_RUN_LOAD: '9999', E2E_GATE_RUN_SETTLE_SECONDS: '60' })
    expect(loaded.status, loaded.stderr).toBe(0)
    expect(t.npmCalls()[0]).toContain('--workers=2')
    expect(loaded.stderr).toMatch(/running \d+ spec files, workers: 2 \(load 9999\.0 > \d+ cpus\), after 10 s for the load to settle, E2E_GATE_RUN_LOAD, budget \d+ s\./)
    const quiet = setup()
    const result = quiet.run({ E2E_GATE_RUN_LOAD: '0' })
    expect(result.status, result.stderr).toBe(0)
    expect(quiet.npmCalls()[0]).not.toContain('--workers')
    expect(result.stderr).toMatch(/workers: default \(load 0\.0 <= \d+ cpus\)/)
  }, 30_000)

  it('runs with the progress reporter, stamps the head, removes its progress and releases the lock', () => {
    const t = setup()
    const result = t.run()
    expect(result.status, result.stderr).toBe(0)
    expect(t.npmCalls()).toHaveLength(1)
    expect(t.npmCalls()[0]).toContain(`--reporter=line,${join(root, 'scripts/e2e-gate-reporter.mjs')}`)
    expect(existsSync(t.lockDir)).toBe(false)
    const stamps = readdirSync(t.stampDir)
    expect(stamps.filter(name => name.startsWith(`${t.sha}.`) && !name.endsWith('.progress'))).toHaveLength(1)
    expect(stamps.filter(name => name.endsWith('.progress'))).toEqual([])
    expect(t.ledgerRows().at(-1)?.[6]).toBe('pass')
  }, 30_000)

  it('blocks as busy without running while another gate run holds the lock', () => {
    const t = setup()
    const holder = holdLock(t.lockDir)
    try {
      const result = t.run({ E2E_GATE_LOCK_WAIT_SECONDS: '0' })
      expect(result.status).toBe(2)
      expect(result.stderr).toContain('GATE BUSY')
      expect(result.stderr).toContain('PR #55, head feedc0ffee12, 118 spec files, running for 10 min')
      expect(t.npmCalls()).toEqual([])
      expect(existsSync(join(t.lockDir, 'owner'))).toBe(true) // the holder's lock stays
      expect(t.ledgerRows().at(-1)?.[6]).toBe('busy')
    } finally {
      holder.kill()
    }
  }, 30_000)

  it('waits for the running gate and runs once its lock is released', async () => {
    const t = setup()
    const holder = holdLock(t.lockDir)
    try {
      // the holder ends once the hook says it waits: a fixed delay raced the hook under machine load (#928). Once only: the
      // lock that exists after that is the hook's own and must stay until the hook releases it.
      let released = false
      // a wait well below the test's timeout: a missed release ends in GATE BUSY and fails on the assertions, not on a timeout
      const result = await t.runAsync({ E2E_GATE_LOCK_WAIT_SECONDS: '10' }, (stderr) => {
        if (released || !stderr.includes('waiting up to')) return
        released = true
        rmSync(t.lockDir, { recursive: true, force: true })
      })
      expect(result.status, result.stderr).toBe(0)
      expect(released, result.stderr).toBe(true)
      expect(existsSync(t.lockDir), `the hook released its own lock\n${result.stderr}`).toBe(false)
      expect(result.stderr).toContain('waiting up to 10 s for the running E2E gate (PR #55')
      expect(t.npmCalls()).toHaveLength(1)
    } finally {
      holder.kill()
    }
  }, 30_000)

  it('takes over a lock whose owner is gone, also one whose PID now belongs to another process', () => {
    for (const owner of [
      (_pid: number, started: string) => `999999\t${started}\t55\tfeed\t3\t0\n`, // no such process
      (pid: number) => `${pid}\tMon Jan  1 00:00:00 2024\t55\tfeed\t3\t0\n`, // a live PID, but not the process that took the lock
    ]) {
      const t = setup()
      const holder = holdLock(t.lockDir, owner)
      try {
        const result = t.run({ E2E_GATE_LOCK_WAIT_SECONDS: '0' })
        expect(result.status, result.stderr).toBe(0)
        expect(result.stderr).toContain('took over a stale E2E gate lock')
        expect(existsSync(t.lockDir)).toBe(false)
      } finally {
        holder.kill()
      }
    }
  }, 30_000)

  it('after a failure releases the lock and keeps progress; the retry runs only the rest', () => {
    const t = setup()
    const failed = t.run({ FAKE_NPM: 'fail', FAKE_PASS: '2' })
    expect(failed.status).toBe(2)
    expect(existsSync(t.lockDir)).toBe(false)
    const all = t.specsOf(t.npmCalls()[0])
    expect(all.length).toBeGreaterThan(3)
    expect(failed.stderr).toContain(`Progress is kept: 2 of ${all.length} spec files have passed`)
    const retry = t.run()
    expect(retry.status, retry.stderr).toBe(0)
    expect(retry.stderr).toContain(`resuming: 2 of ${all.length} spec files already passed`)
    expect(t.specsOf(t.npmCalls()[1])).toEqual(all.slice(2))
    expect(readdirSync(t.stampDir).filter(name => name.endsWith('.progress'))).toEqual([])
  }, 30_000)

  it('after a timeout keeps what passed before the kill; a retry that has nothing left passes without a run', () => {
    const t = setup()
    // 4 s, not 1: under load the fake run did not even start inside 1 s (0 of 13 kept, push of #1127); it hangs for 60 s anyway
    const timedOut = t.run({ FAKE_NPM: 'sleep', FAKE_PASS: '3', E2E_GATE_BUDGET_SECONDS: '4' })
    expect(timedOut.status).toBe(2)
    expect(timedOut.stderr).toContain('E2E TIMEOUT')
    const all = t.specsOf(t.npmCalls()[0])
    expect(timedOut.stderr).toContain(`Progress is kept: 3 of ${all.length} spec files`)
    expect(t.ledgerRows().at(-1)?.[6]).toBe('timeout')
    expect(existsSync(t.lockDir)).toBe(false)

    const failedRest = t.run({ FAKE_NPM: 'fail' }) // every remaining spec passes, the run still exits 1
    expect(failedRest.status).toBe(2)
    expect(t.specsOf(t.npmCalls()[1])).toEqual(all.slice(3))
    const done = t.run()
    expect(done.status, done.stderr).toBe(0)
    expect(done.stderr).toContain(`all ${all.length} spec files already passed`)
    expect(t.npmCalls()).toHaveLength(2)
  }, 30_000)
})
