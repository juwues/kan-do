// @vitest-environment node
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { root, ledger } from '../helpers/e2eBeforeMergeHook'

// The Linux phase of the pre-merge gate (#1242): after the macOS run passed, the selected specs on `linux.specs` of
// e2e-gate.json run again through `npm run test:e2e:linux`. A checkout with one commit poses as the PR head, a fake gh answers
// for it (its body names the specs), and a fake npm plays both runs: `run test:e2e` passes or fails by FAKE_NPM,
// `run test:e2e:linux` by FAKE_LINUX (pass, fail, unavailable = the runner's exit 69, sleep).
const fakeNpm = [
  '#!/bin/bash',
  'echo "$*" >> "$FAKE_NPM_LOG"',
  'if [ "$2" = test:e2e:linux ]; then',
  '  case $FAKE_LINUX in',
  '    fail) echo "  1 failed"; exit 1 ;;',
  '    unavailable) echo "E2E LINUX UNAVAILABLE: colima is stopped (\\`colima start\\`, then retry, runs it). Nothing ran (#1242)." >&2; exit 69 ;;',
  '    sleep) sleep 60 ;;',
  '    silent69) exit 69 ;;',
  '    docker125) echo "e2e-linux: docker run failed (exit 125)" >&2; exit 125 ;;',
  '  esac',
  '  exit 0',
  'fi',
  'case $FAKE_NPM in fail) exit 1 ;; esac',
  '',
].join('\n')

const setup = (body: string, o: { oldRunner?: boolean } = {}) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'kando-hook-linux-')))
  const git = (...args: string[]) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim()
  git('init', '-q')
  git('remote', 'add', 'origin', 'https://github.com/o/r.git')
  cpSync(join(root, 'scripts'), join(dir, 'scripts'), { recursive: true })
  // a PR branch that predates the dedicated profile has a runner without `--docker-host`
  if (o.oldRunner) writeFileSync(join(dir, 'scripts/e2e-linux.mjs'), '// an old runner whose header only mentions --docker-host\n')
  for (const entry of ['.claude', 'tests', 'package.json', 'node_modules']) symlinkSync(join(root, entry), join(dir, entry))
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', `head ${dir}`)
  const sha = git('rev-parse', 'HEAD')
  const bin = mkdtempSync(join(tmpdir(), 'kando-hook-linux-bin-'))
  writeFileSync(join(bin, 'gh'), [
    '#!/bin/sh',
    'case "$*" in',
    '  *pulls/77/files*) echo scripts/e2e-gate.mjs ;;',
    `  *pulls/77*) echo '{"head":{"sha":"${sha}"},"base":{"ref":"main"},"body":"${body}"}' ;;`,
    '  *) exit 1 ;;',
    'esac',
    '',
  ].join('\n'))
  writeFileSync(join(bin, 'npm'), fakeNpm)
  // docker and colima never reach the real VM: they only log (an empty `docker ps`, so the VM counts as idle)
  // `docker info` answers only with FAKE_VM_UP=1 (the dedicated VM was already running before the Linux phase)
  writeFileSync(join(bin, 'docker'), '#!/bin/sh\necho "docker $*" >> "$FAKE_NPM_LOG"\n[ "$1" = info ] && [ -z "$FAKE_VM_UP" ] && exit 1\nexit 0\n')
  writeFileSync(join(bin, 'colima'), '#!/bin/sh\necho "colima $*" >> "$FAKE_NPM_LOG"\nexit 0\n')
  chmodSync(join(bin, 'docker'), 0o755)
  chmodSync(join(bin, 'colima'), 0o755)
  chmodSync(join(bin, 'gh'), 0o755)
  chmodSync(join(bin, 'npm'), 0o755)
  const npmLog = join(bin, 'npm.log')
  const stampDir = join(dir, '.git', 'kando-e2e-pass')
  const run = (env: Record<string, string> = {}) => spawnSync('bash', [resolve(root, '.claude/hooks/e2e-before-merge.sh')], {
    input: JSON.stringify({ tool_input: { command: 'gh pr merge 77 --merge' } }),
    encoding: 'utf8',
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, CLAUDE_PROJECT_DIR: dir, GH_REPO: 'o/r', E2E_GATE: '', E2E_LINUX_PROFILE: '', FAKE_VM_UP: '', E2E_GATE_RUN_SETTLE_SECONDS: '0', FAKE_NPM_LOG: npmLog, ...env },
  })
  const calls = () => (existsSync(npmLog) ? readFileSync(npmLog, 'utf8').trim().split('\n') : [])
  const vmCalls = () => calls().filter(call => call.startsWith('colima ') || call.startsWith('docker '))
  const linuxCalls = () => calls().filter(call => call.startsWith('run test:e2e:linux'))
  const macCalls = () => calls().filter(call => call.startsWith('run test:e2e '))
  const stamps = () => (existsSync(stampDir) ? readdirSync(stampDir).filter(name => name.startsWith(`${sha}.`)) : [])
  const passStamps = () => stamps().filter(name => !name.endsWith('.progress') && !name.endsWith('.macos'))
  const rows = (hook: string) => readFileSync(ledger, 'utf8').split('\n').filter(row => row.includes(sha)).map(row => row.split('\t')).filter(row => row[1] === hook)
  return { run, vmCalls, linuxCalls, macCalls, stamps, passStamps, rows }
}

describe('e2e-before-merge hook: the Linux phase (#1242)', () => {
  it('runs the selected list specs in Linux after the macOS run passed, without starting colima or pulling, then stamps', () => {
    const t = setup('E2E-specs: scrollbar-gutter')
    const result = t.run()
    expect(result.status, result.stderr).toBe(0)
    expect(t.macCalls()).toHaveLength(1)
    expect(t.linuxCalls()).toHaveLength(1)
    const linux = t.linuxCalls()[0] ?? ''
    // the dedicated colima VM may be started and the image pulled by the runner itself (#1281)
    expect(linux).not.toContain('--no-pull')
    expect(linux).not.toContain('--no-start')
    expect(linux.split(' ').filter(arg => arg.endsWith('.spec.ts'))).toEqual(['tests/e2e/scrollbar-gutter.spec.ts'])
    expect(result.stderr).toContain('Linux phase (#1242): 1 spec files')
    expect(t.passStamps()).toHaveLength(1)
    expect(t.stamps().filter(name => name.endsWith('.macos'))).toEqual([])
    expect(t.rows('e2e-linux').at(-1)?.slice(4, 5)).toEqual(['1'])
    expect(t.rows('e2e-linux').at(-1)?.[6]).toBe('pass')
  }, 30_000)

  it("keeps --no-start and --no-pull for a PR branch whose runner predates the dedicated profile: it would start the owner's default VM", () => {
    const t = setup('E2E-specs: scrollbar-gutter', { oldRunner: true })
    const result = t.run()
    expect(result.status, result.stderr).toBe(0)
    expect(t.linuxCalls()).toHaveLength(1)
    expect(t.linuxCalls()[0]).toContain('--no-pull --no-start')
    expect(t.vmCalls()).toEqual([])
  }, 30_000)

  it('runs no Linux phase when no selected spec is on the list', () => {
    const t = setup('Gate change.')
    const result = t.run()
    expect(result.status, result.stderr).toBe(0)
    expect(t.macCalls()).toHaveLength(1)
    expect(t.linuxCalls()).toEqual([])
    expect(t.passStamps()).toHaveLength(1)
  }, 30_000)

  it('runs no Linux phase when the macOS run fails', () => {
    const t = setup('E2E-specs: scrollbar-gutter')
    const result = t.run({ FAKE_NPM: 'fail' })
    expect(result.status).toBe(2)
    expect(t.linuxCalls()).toEqual([])
    expect(t.passStamps()).toEqual([])
  }, 30_000)

  it('blocks on a Linux failure, keeps the macOS pass, and a retry runs only the Linux phase', () => {
    const t = setup('E2E-specs: scrollbar-gutter')
    const failed = t.run({ FAKE_LINUX: 'fail' })
    expect(failed.status).toBe(2)
    expect(failed.stderr).toContain('E2E failed in Linux Chromium only (the macOS run passed)')
    expect(t.passStamps()).toEqual([])
    expect(t.stamps().filter(name => name.endsWith('.macos'))).toHaveLength(1)
    expect(t.rows('e2e-linux').at(-1)?.[6]).toBe('fail')
    const retry = t.run()
    expect(retry.status, retry.stderr).toBe(0)
    expect(retry.stderr).toContain('the macOS run already passed')
    expect(t.macCalls()).toHaveLength(1)
    expect(t.linuxCalls()).toHaveLength(2)
    expect(t.passStamps()).toHaveLength(1)
    expect(t.stamps().filter(name => name.endsWith('.macos'))).toEqual([])
    // a third call finds the stamp and runs nothing
    expect(t.run().status).toBe(0)
    expect(t.linuxCalls()).toHaveLength(2)
  }, 60_000)

  it('skips the Linux phase with a notice when the runtime is unavailable, and the merge goes on', () => {
    const t = setup('E2E-specs: scrollbar-gutter')
    const result = t.run({ FAKE_LINUX: 'unavailable' })
    expect(result.status, result.stderr).toBe(0)
    expect(result.stderr).toContain('Linux phase skipped: colima is stopped')
    expect(t.passStamps()).toHaveLength(1)
    expect(t.rows('e2e-linux').at(-1)?.[6]).toBe('skipped')
  }, 30_000)

  it('gives the skip notice a reason even when the runner printed none', () => {
    const t = setup('E2E-specs: scrollbar-gutter')
    const result = t.run({ FAKE_LINUX: 'silent69' })
    expect(result.status, result.stderr).toBe(0)
    expect(result.stderr).toMatch(/Linux phase skipped: no container runtime \(log /)
  }, 30_000)

  it("blocks on docker's own error (125): a failure after the preflight, never a skip (#1282 review)", () => {
    const t = setup('E2E-specs: scrollbar-gutter')
    const result = t.run({ FAKE_LINUX: 'docker125' })
    expect(result.status).toBe(2)
    expect(result.stderr).toContain('E2E failed in Linux Chromium only')
    expect(t.passStamps()).toEqual([])
    expect(t.rows('e2e-linux').at(-1)?.[6]).toBe('fail')
  }, 30_000)

  it('leaves a dedicated VM that was already running when the Linux phase timed out', () => {
    const t = setup('E2E-specs: scrollbar-gutter')
    const result = t.run({ FAKE_LINUX: 'sleep', E2E_GATE_LINUX_BUDGET_SECONDS: '1', FAKE_VM_UP: '1' })
    expect(result.status).toBe(2)
    expect(t.vmCalls().filter(call => call.startsWith('colima'))).toEqual([])
  }, 30_000)

  it('blocks when the Linux phase outruns its own budget, and keeps the macOS pass', () => {
    const t = setup('E2E-specs: scrollbar-gutter')
    const result = t.run({ FAKE_LINUX: 'sleep', E2E_GATE_LINUX_BUDGET_SECONDS: '1' })
    expect(result.status).toBe(2)
    expect(result.stderr).toContain('E2E LINUX TIMEOUT')
    // the runner was killed before its own cleanup could run: the hook removes the container and stops the idle dedicated VM
    expect(t.vmCalls()).toEqual(expect.arrayContaining([expect.stringMatching(/^docker rm -f kando-e2e-linux-\d+$/), 'colima stop --profile kando-e2e']))
    expect(t.vmCalls()).not.toContain('colima stop')
    expect(t.passStamps()).toEqual([])
    expect(t.stamps().filter(name => name.endsWith('.macos'))).toHaveLength(1)
    expect(t.rows('e2e-linux').at(-1)?.[6]).toBe('timeout')
  }, 30_000)
})
