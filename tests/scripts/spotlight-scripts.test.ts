// @vitest-environment node
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'

// #1311: build output stays out of Spotlight (a `*.noindex` target folder, the proof script) and the profile declares the heavy jobs
// (`wf_heavy_jobs`, the hook agent-workflow#230 reads). External tools are stubbed on PATH.
const root = resolve(__dirname, '../..')
const tmp = mkdtempSync(join(tmpdir(), 'spotlight-'))
afterAll(() => rmSync(tmp, { recursive: true, force: true }))

function stubs(files: Record<string, string>): string {
  const bin = mkdtempSync(join(tmp, 'bin-'))
  for (const [name, body] of Object.entries(files)) {
    writeFileSync(join(bin, name), `#!/bin/bash\n${body}\n`)
    chmodSync(join(bin, name), 0o755)
  }
  return `${bin}:${process.env.PATH}`
}

describe('mobile build env (#1311)', () => {
  // `.metadata_never_index` is not honoured for a folder (scripts/spotlight-check.sh said `indexed`); a `*.noindex` name is
  const target = (script: string, env: Record<string, string> = {}) =>
    execFileSync('bash', ['-c', `. scripts/${script}; printf %s "$CARGO_TARGET_DIR"`], { cwd: root, encoding: 'utf8', env: { ...process.env, CARGO_TARGET_DIR: '', ...env } })

  it('sends cargo output of the iOS and Android builds to src-tauri/target.noindex', () => {
    for (const script of ['ios-env.sh', 'android-env.sh']) expect(target(script)).toBe(`${root}/src-tauri/target.noindex`)
  })

  it('keeps a CARGO_TARGET_DIR the caller set', () => {
    expect(target('ios-env.sh', { CARGO_TARGET_DIR: '/tmp/elsewhere' })).toBe('/tmp/elsewhere')
  })

  it('stays out of lint and typecheck like src-tauri/target (its generated .js files break the parser)', () => {
    for (const file of ['eslint.config.mjs', 'tsconfig.json']) expect(readFileSync(join(root, file), 'utf8'), file).toContain('src-tauri/target.noindex/**')
  })

  it('is ignored by git', () => {
    expect(spawnSync('git', ['check-ignore', '-q', 'src-tauri/target.noindex/x'], { cwd: root }).status).toBe(0)
  })
})

describe('scripts/spotlight-check.sh (#1311)', () => {
  const check = (dir: string, mdfind: string) =>
    spawnSync('bash', ['scripts/spotlight-check.sh', dir, '--wait', '3'], { cwd: root, encoding: 'utf8', env: { ...process.env, PATH: stubs({ mdfind, sleep: 'exit 0' }) } })

  it('says excluded when only the control is indexed', () => {
    const dir = mkdtempSync(join(tmp, 'ex-'))
    const run = check(dir, 'case "$*" in *control*) echo /x/control.txt;; esac')
    expect(run.status).toBe(0)
    expect(run.stdout).toContain('excluded')
  })

  it('says indexed when the sentinel is found', () => {
    const dir = mkdtempSync(join(tmp, 'ix-'))
    const run = check(dir, 'case "$*" in *sentinel*) echo /x/sentinel.txt;; esac')
    expect(run.status).toBe(1)
    expect(run.stdout).toContain('indexed')
  })

  it('says unknown, not excluded, when nothing is indexed in time', () => {
    const dir = mkdtempSync(join(tmp, 'un-'))
    const run = check(dir, 'true')
    expect(run.status).toBe(2)
    expect(run.stdout).toContain('unknown')
  })

  it('removes its files on every path and refuses a missing folder', () => {
    const dir = mkdtempSync(join(tmp, 'cl-'))
    check(dir, 'true')
    expect(readdirSync(dir)).toEqual([])
    expect(existsSync(`${dir}.spotlight-control`)).toBe(false)
    expect(spawnSync('bash', ['scripts/spotlight-check.sh', join(tmp, 'nope')], { cwd: root }).status).toBe(64)
  })
})

describe('wf_heavy_jobs (#1311)', () => {
  const heavy = (files: Record<string, string>) =>
    spawnSync('bash', ['-c', 'source .claude/issue-workflow.sh; wf_heavy_jobs'], { cwd: root, encoding: 'utf8', env: { ...process.env, PATH: stubs(files) } })
  const IDLE = { pgrep: 'exit 1', ps: 'true' }

  it('prints nothing when idle', () => {
    const run = heavy(IDLE)
    expect(run.status).toBe(0)
    expect(run.stdout).toBe('')
  })

  it('prints one line per heavy job: xcodebuild, every booted simulator, a Gradle daemon', () => {
    const run = heavy({
      pgrep: 'case "$2" in xcodebuild) echo 111;; launchd_sim) printf "222\\n333\\n";; esac',
      ps: 'printf " 444 /usr/bin/java -cp x org.gradle.launcher.daemon.bootstrap.GradleDaemon 8.5\\n 555 /bin/zsh -c ls\\n"',
    })
    expect(run.stdout.trim().split('\n')).toEqual(['xcodebuild (111)', 'simulator (launchd_sim 222)', 'simulator (launchd_sim 333)', 'gradle daemon (444)'])
  })

  it('exits 0 and prints nothing when the tools fail', () => {
    const run = heavy({ pgrep: 'exit 2', ps: 'exit 3' })
    expect(run.status).toBe(0)
    expect(run.stdout).toBe('')
  })
})
