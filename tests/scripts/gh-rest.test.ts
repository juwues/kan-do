// @vitest-environment node
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { bucket, parse, pick, UsageError } from '../../scripts/cloud/gh-rest.mjs'

// The cloud `gh` (scripts/cloud/gh-rest.mjs) runs against a stub gh that logs each `gh api` call and answers from a table.
const SCRIPT = resolve(import.meta.dirname, '../../scripts/cloud/gh-rest.mjs')
const dirs: string[] = []
afterEach(() => dirs.splice(0).forEach(dir => rmSync(dir, { recursive: true, force: true })))

const label = (name: string) => ({ name, color: 'ededed', description: null })
const pull = { number: 5, state: 'open', merged_at: null, title: 'PR', body: null, html_url: 'u', labels: [], head: { sha: 'abc', ref: 'feat/x', repo: { full_name: 'o/r' } }, base: { ref: 'main', sha: 'def', repo: { full_name: 'o/r' } } }

/** Runs the wrapper in a throwaway repo; `answers` maps the API path to its JSON, `gate` is the exit code of a stub E2E gate. */
function gh(args: string[], answers: Record<string, unknown> = {}, gate?: number) {
  const dir = mkdtempSync(join(tmpdir(), 'gh-rest-'))
  dirs.push(dir)
  mkdirSync(join(dir, 'bin'))
  writeFileSync(join(dir, 'answers.json'), JSON.stringify(answers))
  writeFileSync(join(dir, 'bin/gh'), `#!${process.execPath}
const fs = require('node:fs')
const args = process.argv.slice(2)
const input = args.includes('--input') ? fs.readFileSync(0, 'utf8') : ''
fs.appendFileSync(${JSON.stringify(join(dir, 'calls'))}, JSON.stringify([...args, input].filter(Boolean)) + '\\n')
const path = args.find(a => a.startsWith('repos/'))
process.stdout.write(JSON.stringify(JSON.parse(fs.readFileSync(${JSON.stringify(join(dir, 'answers.json'))}, 'utf8'))[path] ?? {}))
`)
  chmodSync(join(dir, 'bin/gh'), 0o755)
  spawnSync('git', ['init', '-q', dir])
  if (gate !== undefined) {
    mkdirSync(join(dir, '.claude/hooks'), { recursive: true })
    writeFileSync(join(dir, '.claude/hooks/e2e-before-merge.sh'), `cat > gate-input\nexit ${gate}\n`)
  }
  const env: Record<string, string | undefined> = { ...process.env, PATH: `${join(dir, 'bin')}:${process.env.PATH}`, GH_REPO: 'o/r' }
  const result = spawnSync(process.execPath, [SCRIPT, ...args], { cwd: dir, env, encoding: 'utf8' })
  let calls: string[][] = []
  try {
    calls = readFileSync(join(dir, 'calls'), 'utf8').trim().split('\n').map(line => JSON.parse(line))
  } catch { /* no call was made */ }
  return { ...result, calls, dir }
}

describe('gh over REST for cloud sessions', () => {
  it('reads options in every spelling and leaves other commands to the real gh', () => {
    expect(parse(['issue', 'edit', '7', '-R', 'o/r', '--add-label=a,b', '--add-label', 'c'])).toEqual({
      command: 'issue edit', opts: { '--repo': 'o/r', '--add-label': ['a', 'b', 'c'] }, args: ['7'],
    })
    expect(parse(['pr', '-R', 'o/r', 'view', '5', '-q', '.state'])).toMatchObject({ command: 'pr view', opts: { '--repo': 'o/r', '--jq': '.state' } })
    expect(parse(['issue', 'close', '7', '-c', 'done'])).toMatchObject({ opts: { '--comment': 'done' } })
    expect(parse(['api', 'repos/o/r'])).toBeNull()
    expect(parse(['release', 'view'])).toBeNull()
  })

  it('refuses what it does not know instead of dropping it', () => {
    expect(() => parse(['issue', 'comment', '7', '--attach', 'x.png'])).toThrow(UsageError)
    expect(() => pick({}, ['reviewDecision'], {})).toThrow(/reviewDecision/)
    expect(gh(['issue', 'list', '--mention', 'x'])).toMatchObject({ status: 64, calls: [] })
  })

  it('answers in the shape of gh --json, without pull requests among the issues', () => {
    const issue = { number: 7, state: 'open', title: 'I', labels: [label('ready')], html_url: 'u' }
    const result = gh(['issue', 'list', '--label', 'ready', '--json', 'number,state,labels', '--jq', '.[] | "\\(.number) \\(.state) \\(.labels[0].name)"'], {
      'repos/o/r/issues?state=open&labels=ready&per_page=100&page=1': [issue, { ...issue, number: 8, pull_request: {} }],
    })
    expect(result.stdout).toBe('7 OPEN ready\n')
  })

  it('edits text and labels, and removes only a label that is set', () => {
    const { status, calls } = gh(['issue', 'edit', '7', '--body', 'new', '--add-label', 'ready', '--remove-label', 'needs-spec,gone'], { 'repos/o/r/issues/7': { labels: [label('needs-spec')] } })
    expect(status).toBe(0)
    expect(calls).toEqual([
      ['api', '-X', 'PATCH', 'repos/o/r/issues/7', '--input', '-', '{"body":"new"}'],
      ['api', '-X', 'POST', 'repos/o/r/issues/7/labels', '--input', '-', '{"labels":["ready"]}'],
      ['api', 'repos/o/r/issues/7'],
      ['api', '-X', 'DELETE', 'repos/o/r/issues/7/labels/needs-spec'],
    ])
  })

  it('reports checks with the exit codes of gh', () => {
    const checks = (conclusion: string | null) => gh(['pr', 'checks', '5', '--json', 'name,bucket'], {
      'repos/o/r/pulls/5': pull,
      'repos/o/r/commits/abc/check-runs?per_page=100&page=1': { check_runs: [{ name: 'quality', status: 'in_progress', conclusion }] },
      'repos/o/r/commits/abc/status?per_page=100': { statuses: [] },
    })
    expect(checks('success')).toMatchObject({ status: 0, stdout: '[{"name":"quality","bucket":"pass"}]\n' })
    expect(checks('failure').status).toBe(1)
    expect(checks(null).status).toBe(8)
    expect(['timed_out', 'action_required', 'skipped'].map(bucket)).toEqual(['fail', 'fail', 'skipping'])
  })

  it('merges only after the E2E gate passed, and only the head the gate saw', () => {
    const answers = { 'repos/o/r/pulls/5': pull }
    const refused = gh(['pr', 'merge', '5', '--merge'], answers, 2)
    expect(refused.status).toBe(2)
    expect(refused.calls.some(call => call.includes('PUT'))).toBe(false)

    const merged = gh(['pr', 'merge', '5', '--merge'], answers, 0)
    expect(merged.status).toBe(0)
    expect(JSON.parse(readFileSync(join(merged.dir, 'gate-input'), 'utf8')).tool_input.command).toBe('gh pr merge 5 --merge -R o/r')
    expect(merged.calls.at(-1)).toEqual(['api', '-X', 'PUT', 'repos/o/r/pulls/5/merge', '--input', '-', '{"merge_method":"merge","sha":"abc"}'])
  })
})
