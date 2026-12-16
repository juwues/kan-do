// @vitest-environment node
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

// #1308: after a merge that touches the native-mobile list, wf_after_merge starts the device deploy of main (detached)
// and prints one report line; it never fails the after-merge step.
const root = resolve(__dirname, '../..')
const tmp = mkdtempSync(join(tmpdir(), 'devices-after-merge-'))
const repo = join(tmp, 'repo')
const bin = join(tmp, 'bin')
const npmCalls = join(tmp, 'npm-calls')
let before = ''
afterAll(() => rmSync(tmp, { recursive: true, force: true }))

const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim()

beforeAll(() => {
  mkdirSync(join(repo, 'src-tauri/gen/apple'), { recursive: true })
  mkdirSync(bin)
  git('init', '-q', '-b', 'main')
  git('config', 'user.email', 't@example.com')
  git('config', 'user.name', 't')
  writeFileSync(join(repo, 'README.md'), 'x\n')
  git('add', '.')
  git('commit', '-qm', 'one')
  before = git('rev-parse', 'HEAD')
  writeFileSync(join(repo, 'src-tauri/gen/apple/project.yml'), 'y\n')
  git('add', '.')
  git('commit', '-qm', 'two')
  // npm stub: records its arguments, answers like `npm run devices:deploy` (or fails when NPM_FAIL is set)
  writeFileSync(join(bin, 'npm'), `#!/bin/bash\necho "$*" >> "${npmCalls}"\nif [ -n "$NPM_FAIL" ]; then echo "node: not found" >&2; exit 1; fi\necho "Kan-do Dev deploy started in the background (main); a notification follows. Log: /tmp/x.log"\n`)
  chmodSync(join(bin, 'npm'), 0o755)
})

/** Sources the real profile in the temp repo, optionally with a stub list function, and runs the after-merge step. */
function afterMerge({ list, from = before, env = {} }: { list?: 'touched' | 'untouched', from?: string, env?: Record<string, string> } = {}) {
  rmSync(npmCalls, { force: true })
  const stub = list === undefined ? 'unset -f wf_native_mobile_touched' : `wf_native_mobile_touched() { ${list === 'touched' ? 'printf "%s\\n" "$1" | grep -q "^src-tauri/gen/apple/"' : 'return 1'}; }`
  const out = execFileSync('bash', ['-c', `source "${root}/.claude/issue-workflow.sh"; ${stub}; wf_devices_after_merge "${from}"; echo "exit=$?"`], {
    cwd: repo, encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, ...env },
  })
  const calls = existsSync(npmCalls) ? readFileSync(npmCalls, 'utf8') : ''
  return { out: out.trim(), calls: calls.trim() }
}

describe('wf_devices_after_merge (#1308)', () => {
  it('starts the deploy of main when the merged diff touches the native-mobile list, and names its log', () => {
    const { out, calls } = afterMerge({ list: 'touched' })
    expect(calls).toBe('run --silent devices:deploy')
    expect(out).toBe(`devices: deploy of main ${git('rev-parse', '--short', 'HEAD')} started (/tmp/x.log)\nexit=0`)
  })

  it('does nothing for a merge outside the list', () => {
    expect(afterMerge({ list: 'untouched' })).toEqual({ out: 'devices: no native-mobile change\nexit=0', calls: '' })
  })

  it('skips without the native-mobile list (#1310 not merged yet)', () => {
    expect(afterMerge()).toEqual({ out: 'devices: skipped (no native-mobile list yet, #1310)\nexit=0', calls: '' })
  })

  it('never fails the after-merge step: a deploy that does not start and an unknown base are one line each', () => {
    expect(afterMerge({ list: 'touched', env: { NPM_FAIL: '1' } }).out).toBe('devices: deploy did not start: node: not found\nexit=0')
    expect(afterMerge({ list: 'touched', from: 'f'.repeat(40) })).toEqual({ out: `devices: skipped (no diff from ${'f'.repeat(40)})\nexit=0`, calls: '' })
  })

  it('wf_after_merge calls it after the fast-forward, before the cleanup', () => {
    const profile = readFileSync(join(root, '.claude/issue-workflow.sh'), 'utf8')
    const body = profile.slice(profile.indexOf('wf_after_merge() {'), profile.indexOf('\n}\n', profile.indexOf('wf_after_merge() {')))
    expect(body.indexOf('git merge -q --ff-only origin/main')).toBeLessThan(body.indexOf('wf_devices_after_merge "$before"'))
    expect(body.indexOf('wf_devices_after_merge "$before"')).toBeLessThan(body.indexOf('.claude/hooks/cleanup-merged.sh'))
  })
})
