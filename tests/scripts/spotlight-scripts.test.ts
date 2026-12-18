// @vitest-environment node
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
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

  // the scripts print the logical path of the checkout (`cd … && pwd`): `/tmp/…` where `root` is `/private/tmp/…`; compare real paths
  const real = (path: string) => {
    expect(isAbsolute(path), path).toBe(true) // a relative path would resolve against the test's cwd and pass
    return join(realpathSync(dirname(path)), basename(path))
  }

  it('sends cargo output of the iOS and Android builds to src-tauri/target.noindex', () => {
    for (const script of ['ios-env.sh', 'android-env.sh']) expect(real(target(script))).toBe(`${realpathSync(root)}/src-tauri/target.noindex`)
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

// each case spawns a bash script: under an xcodebuild's load the default 15 s was missed once
describe('scripts/spotlight-check.sh (#1311)', { timeout: 60_000 }, () => {
  const check = (dir: string, mdfind: string, ps?: string) =>
    spawnSync('bash', ['scripts/spotlight-check.sh', dir, '--wait', '3'], { cwd: root, encoding: 'utf8', env: { ...process.env, PATH: stubs({ mdfind, sleep: 'exit 0', ...(ps ? { ps } : {}) }) } })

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

  // #1345: the busy hint reads `ps -A`; an early `awk` exit sent `ps` a SIGPIPE and `pipefail` ended the script with 141 instead of 2. The stub prints
  // the match first and enough after it (~400 KB) to fill the pipe, as a real process list on a loaded machine does
  const BUSY_PS = 'echo "99.5 mds_stores"; head -c 400000 /dev/zero | tr "\\0" x | fold -w 80'

  it('says unknown with the busy hint when mds_stores is busy and ps prints a lot after it (#1345)', () => {
    const dir = mkdtempSync(join(tmp, 'bz-'))
    const run = check(dir, 'true', BUSY_PS)
    expect(run.status).toBe(2)
    expect(run.stdout).toContain('unknown')
    expect(run.stdout).toContain('mds_stores runs at 99.5% CPU, rerun when it is idle')
  })

  it('says unknown without the hint when mds_stores is idle (#1345)', () => {
    const dir = mkdtempSync(join(tmp, 'id-'))
    const run = check(dir, 'true', 'echo "3.0 mds_stores"; echo "99.0 other"')
    expect(run.status).toBe(2)
    expect(run.stdout).toContain('unknown')
    expect(run.stdout).not.toContain('mds_stores runs at')
  })

  it('still says unknown when ps itself fails (#1345)', () => {
    const dir = mkdtempSync(join(tmp, 'pf-'))
    const run = check(dir, 'true', 'exit 1')
    expect(run.status).toBe(2)
    expect(run.stdout).toContain('unknown')
    expect(run.stdout).not.toContain('mds_stores runs at')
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

describe('scripts/target-noindex.sh (#1315)', () => {
  // a temp `src-tauri` folder; TARGET_NOINDEX_ANY_OS skips the macOS and CI guard so the cases run on Linux too
  const run = (dir: string, env: Record<string, string> = {}) =>
    spawnSync('bash', ['scripts/target-noindex.sh', dir], { cwd: root, encoding: 'utf8', env: { ...process.env, TARGET_NOINDEX_ANY_OS: '1', CI: '', ...env } })
  const fresh = () => mkdtempSync(join(tmp, 'tauri-'))
  const linkTarget = (dir: string) => readlinkSync(join(dir, 'target'))

  it('creates target.noindex and the link when there is no target', () => {
    const dir = fresh()
    expect(run(dir).status).toBe(0)
    expect(linkTarget(dir)).toBe('target.noindex')
    expect(lstatSync(join(dir, 'target.noindex')).isDirectory()).toBe(true)
  })

  it('renames a real target to target.noindex and keeps its contents', () => {
    const dir = fresh()
    mkdirSync(join(dir, 'target/debug'), { recursive: true })
    writeFileSync(join(dir, 'target/debug/artefact'), 'cache')
    expect(run(dir).status).toBe(0)
    expect(linkTarget(dir)).toBe('target.noindex')
    expect(readFileSync(join(dir, 'target/debug/artefact'), 'utf8')).toBe('cache') // through the link
    expect(readFileSync(join(dir, 'target.noindex/debug/artefact'), 'utf8')).toBe('cache')
  })

  it('is idempotent and writes through the link into target.noindex', () => {
    const dir = fresh()
    run(dir)
    const second = run(dir)
    expect(second.status).toBe(0)
    expect(second.stderr).toBe('')
    writeFileSync(join(dir, 'target/out'), 'x')
    expect(existsSync(join(dir, 'target.noindex/out'))).toBe(true)
    expect(linkTarget(dir)).toBe('target.noindex')
  })

  it('recreates a missing target.noindex behind an existing link', () => {
    const dir = fresh()
    symlinkSync('target.noindex', join(dir, 'target'))
    expect(run(dir).status).toBe(0)
    expect(lstatSync(join(dir, 'target.noindex')).isDirectory()).toBe(true)
  })

  it('replaces an empty real target', () => {
    const dir = fresh()
    mkdirSync(join(dir, 'target'))
    mkdirSync(join(dir, 'target.noindex'))
    writeFileSync(join(dir, 'target.noindex/keep'), 'x')
    expect(run(dir).status).toBe(0)
    expect(linkTarget(dir)).toBe('target.noindex')
    expect(existsSync(join(dir, 'target.noindex/keep'))).toBe(true)
  })

  it('warns and changes nothing when both folders hold files', () => {
    const dir = fresh()
    mkdirSync(join(dir, 'target'))
    mkdirSync(join(dir, 'target.noindex'))
    writeFileSync(join(dir, 'target/a'), 'old')
    writeFileSync(join(dir, 'target.noindex/b'), 'new')
    const r = run(dir)
    expect(r.status).toBe(0)
    expect(r.stderr).toContain('npm run target:noindex')
    expect(lstatSync(join(dir, 'target')).isSymbolicLink()).toBe(false)
    expect(existsSync(join(dir, 'target/a'))).toBe(true)
    expect(existsSync(join(dir, 'target.noindex/b'))).toBe(true)
  })

  it('leaves a link to another folder and a plain file named target alone, exit 0', () => {
    const elsewhere = fresh()
    const dir = fresh()
    symlinkSync(elsewhere, join(dir, 'target'))
    const r = run(dir)
    expect(r.status).toBe(0)
    expect(r.stderr).toContain('left as is')
    expect(linkTarget(dir)).toBe(elsewhere)
    const file = fresh()
    writeFileSync(join(file, 'target'), 'x')
    const r2 = run(file)
    expect(r2.status).toBe(0)
    expect(r2.stderr).toContain('not a folder')
    expect(lstatSync(join(file, 'target')).isFile()).toBe(true)
  })

  it('does nothing in CI', () => {
    const dir = fresh()
    const r = run(dir, { TARGET_NOINDEX_ANY_OS: '', CI: 'true' })
    expect(r.status).toBe(0)
    expect(existsSync(join(dir, 'target'))).toBe(false)
  })

  it('exits 0 for a missing folder', () => {
    expect(run(join(tmp, 'missing')).status).toBe(0)
  })

  it('is wired into postinstall and npm run target:noindex', () => {
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).scripts
    expect(pkg.postinstall).toContain('scripts/target-noindex.sh')
    expect(pkg['target:noindex']).toContain('scripts/target-noindex.sh')
  })

  it('gitignores the symlink (a trailing-slash pattern only matches a folder)', () => {
    const repo = mkdtempSync(join(tmp, 'repo-'))
    spawnSync('git', ['init', '-q', repo])
    mkdirSync(join(repo, 'src-tauri'))
    writeFileSync(join(repo, 'src-tauri/.gitignore'), readFileSync(join(root, 'src-tauri/.gitignore')))
    symlinkSync('target.noindex', join(repo, 'src-tauri/target'))
    expect(spawnSync('git', ['check-ignore', '-q', 'src-tauri/target'], { cwd: repo, env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' } }).status).toBe(0)
  })
})
