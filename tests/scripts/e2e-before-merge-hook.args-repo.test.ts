// @vitest-environment node
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { root, lookedUpIn, hook, argRunner } from '../helpers/e2eBeforeMergeHook'

// Split from one file so Vitest runs the parts in parallel (#1127); shared setup: tests/helpers/e2eBeforeMergeHook.ts.
// The repository a merge names, and GH_REPO set or dropped in the same shell.

describe('e2e-before-merge hook arguments', () => {
  const run = argRunner()
  const { argBin, argLog } = run

  // The gate is for this repository's PRs (kd#205): a merge that names another repository passes untouched, with no lookup. The
  // checkout poses as o/r. Anything that reads as o/r stays gated in every spelling, and what is no repository fails closed.
  it.each([
    'gh pr merge 13 -R x/y',
    'gh pr merge 13 --repo x/y',
    'gh pr merge 13 --repo=x/y --squash',
    'gh -R x/y pr merge 13',
    'gh -Rx/y pr merge 13',
    'gh pr merge 13 --repo github.com/x/y',
    'gh pr merge https://github.com/x/y/pull/13',
    'gh pr merge "https://github.com/x/y/pull/13" --merge',
    'gh pr merge https://github.com/x/y/pull/13 -R o/r', // the URL wins over -R
    'gh pr merge https://github.com/x/y/pull/13/files',
    'gh api -X PUT repos/x/y/pulls/13/merge',
    'gh api -X PUT repos/x/y/pulls/13/merge -f merge_method=merge',
    'gh api --method PUT https://api.github.com/repos/x/y/pulls/13/merge',
    'GH_REPO=x/y gh pr merge 13',
    'export GH_REPO=x/y; gh pr merge 13',
    'cd z && gh pr merge 13 -R x/y',
    'gh pr merge 13 -R o/other', // same owner, other repository
    'gh pr merge 13 -R other/r',
  ])('lets %s pass: it merges in another repository, nothing is looked up', (command) => {
    const { status, calls } = run(command, undefined, 'o/r')
    expect(status).toBe(0)
    expect(calls).toBe('')
  })

  it('says why it passes a merge in another repository', () => {
    const result = hook('gh pr merge 13 -R x/y')
    expect(result.status).toBe(0)
    expect(result.stderr).toContain('names the repository x/y, not this one (o/r)')
  })

  it('lets the inherited GH_REPO of another repository pass, and gates origin again when it is dropped', () => {
    expect(run('gh pr merge 13', 'x/y', 'o/r')).toEqual({ status: 0, calls: '' })
    expect(run('unset GH_REPO; gh pr merge 13', 'x/y', 'o/r').calls).toContain('repos/o/r/pulls/13')
  })

  it.each([
    ['gh pr merge 13', 'repos/o/r/pulls/13'],
    ['gh pr merge 13 -R o/r', 'repos/o/r/pulls/13'],
    ['gh pr merge 13 -R O/R', 'repos/O/R/pulls/13'], // GitHub names do not care about case
    ['gh pr merge 13 --repo=o/R', 'repos/o/R/pulls/13'],
    ['gh pr merge 13 -R github.com/o/r', 'repos/o/r/pulls/13'],
    ['gh pr merge https://github.com/o/r/pull/13', 'repos/o/r/pulls/13'],
    ['gh pr merge "https://github.com/O/r/pull/13"', 'repos/O/r/pulls/13'],
    ['gh pr merge https://github.com/o/r/pull/13 -R x/y', 'repos/o/r/pulls/13'], // the URL wins over -R
    ['GH_REPO=x/y gh pr merge https://github.com/o/r/pull/13', 'repos/o/r/pulls/13'],
    ['gh api -X PUT repos/o/r/pulls/13/merge', 'repos/o/r/pulls/13'],
    ['gh api -X PUT /repos/o/r/pulls/13/merge', 'repos/o/r/pulls/13'],
    ['gh api -X PUT https://api.github.com/repos/o/r/pulls/13/merge', 'repos/o/r/pulls/13'],
    ['gh api -X PUT repos/{owner}/{repo}/pulls/13/merge', 'repos/o/r/pulls/13'],
    ['GH_REPO=o/r gh pr merge 13', 'repos/o/r/pulls/13'],
    ['GH_REPO=x/y gh pr merge 13 -R o/r', 'repos/o/r/pulls/13'],
  ])('keeps gating %s (a merge in this repository)', (command, lookup) => {
    const { status, calls } = run(command, undefined, 'o/r')
    expect(status).toBe(2)
    expect(calls).toContain(lookup)
  })

  // What does not read as [HOST/]OWNER/REPO is no other repository: it is gated like before (and then fails at the lookup, or is refused).
  it.each([
    'gh pr merge 13 -R foo',
    'gh pr merge 13 -R a/b/c/d',
    'gh pr merge 13 -R ../x',
    'gh pr merge 13 -R x/..',
    'gh pr merge https://github.com/pull/13',
    'GH_REPO=foo gh pr merge 13',
  ])('does not let %s pass: it names no repository', (command) => {
    const { status } = run(command, undefined, 'o/r')
    expect(status).toBe(2)
  })

  it.each([
    'gh pr merge 13 -R $R',
    'gh pr merge 13 -R "$(git remote)"',
    'gh pr merge https://github.com/$R/pull/13',
    'GH_REPO=$R gh pr merge 13',
  ])('refuses %s: the repository is no literal', (command) => {
    const { status, calls } = run(command, undefined, 'o/r')
    expect(status).toBe(2)
    expect(calls).toBe('')
  })

  it('gates every merge when the checkout has no origin to compare with', () => {
    const bare = realpathSync(mkdtempSync(join(tmpdir(), 'kando-hook-noorigin-')))
    execFileSync('git', ['init', '-q', bare])
    writeFileSync(argLog, '')
    const { GH_REPO: _inherited, ...inherited } = process.env
    const result = spawnSync('bash', [resolve(root, '.claude/hooks/e2e-before-merge.sh')], {
      input: JSON.stringify({ tool_input: { command: 'gh pr merge 13 -R x/y' } }),
      encoding: 'utf8',
      env: { ...inherited, PATH: `${argBin}:${process.env.PATH}`, CLAUDE_PROJECT_DIR: bare },
    })
    expect(result.status).toBe(2)
    expect(readFileSync(argLog, 'utf8')).toContain('repos/x/y/pulls/13')
  })

  it('says a subshell can be the reason when GH_REPO was changed inside one', () => {
    const result = hook('(export GH_REPO=x/y; gh pr merge 12)')
    expect(result.status).toBe(2)
    expect(result.stderr).toContain('inside a subshell')
  })

  it.each(['declare', 'typeset', 'local', 'readonly'])('%s GH_REPO=... changes a GH_REPO the hook inherited (it stays exported)', (kw) => {
    const { status, calls } = run(`${kw} GH_REPO=x/y; gh pr merge 34`, 'a/b', 'x/y')
    expect(status).toBe(2)
    expect(calls).toContain('repos/x/y/pulls/34')
  })

  it.each(['unset GH_REPO', 'export -n GH_REPO', 'declare +x GH_REPO'])('%s drops a GH_REPO the hook inherited, so a later plain declare sets nothing', (drop) => {
    const { status, calls } = run(`${drop}; declare GH_REPO=x/y; gh pr merge 34`, 'a/b')
    expect(status).toBe(2)
    expect(calls).not.toContain('repos/x/y/')
  })

  it.each(['(unset GH_REPO)', '(export -n GH_REPO)', '(declare +x GH_REPO)'])('%s in a subshell does not drop a GH_REPO the hook inherited', (drop) => {
    const { status, calls } = run(`${drop}; declare GH_REPO=x/y; gh pr merge 34`, 'a/b', 'x/y')
    expect(status).toBe(2)
    expect(calls).toContain('repos/x/y/pulls/34')
  })

  // The hook inherited GH_REPO=a/b; a drop in the same shell means gh runs without it and merges in origin (#622).
  it.each([
    'unset GH_REPO; gh pr merge 34',
    'export -n GH_REPO; gh pr merge 34',
    'declare +x GH_REPO; gh pr merge 34',
    'GH_REPO= gh pr merge 34',
    'unset GH_REPO\ngh pr merge 34',
    'export GH_REPO=x/y; unset GH_REPO; gh pr merge 34',
  ])('%s looks the PR up in origin, not in the GH_REPO the hook inherited', (command) => {
    const { status, calls } = run(command, 'a/b')
    expect(status).toBe(2)
    expect(calls).toContain('pulls/34')
    expect(calls).not.toMatch(/repos\/(?:a\/b|x\/y)\//)
  })

  it.each([
    ['unset GH_REPO; export GH_REPO=x/y; gh pr merge 34', 'repos/x/y/pulls/34'],
    ['unset GH_REPO; GH_REPO=x/y gh pr merge 34', 'repos/x/y/pulls/34'],
    ['unset GH_REPO; gh pr merge 34 -R x/y', 'repos/x/y/pulls/34'],
    ['unset FOO; gh pr merge 34', 'repos/a/b/pulls/34'],
    ['gh pr merge 34', 'repos/a/b/pulls/34'],
  ])('%s keeps the repository %s', (command, lookup) => {
    const { status, calls } = run(command, 'a/b', lookedUpIn(command, lookup))
    expect(status).toBe(2)
    expect(calls).toContain(lookup)
  })

  it.each(['(unset GH_REPO; gh pr merge 34)', '(unset GH_REPO); gh pr merge 34', '(export -n GH_REPO; gh pr merge 34)'])('refuses %s: a drop in a subshell cannot be scoped while the hook inherited GH_REPO', (command) => {
    const result = { ...run(command, 'a/b') }
    expect(result.status).toBe(2)
    expect(result.calls).toBe('')
  })

  it('names a subshell when it refuses an unscoped drop', () => {
    const result = hook('(unset GH_REPO; gh pr merge 12)')
    expect(result.status).toBe(2)
    expect(result.stderr).toContain('inside a subshell')
  })

  it('a drop in a subshell changes nothing when the hook inherited no GH_REPO', () => {
    const { status, calls } = run('(unset GH_REPO; gh pr merge 34)')
    expect(status).toBe(2)
    expect(calls).toContain('pulls/34')
  })

  it('a plain declare of GH_REPO sets nothing when the hook inherited none', () => {
    const { status, calls } = run('declare GH_REPO=x/y; gh pr merge 34')
    expect(status).toBe(2)
    expect(calls).not.toMatch(/repos\/x\/y\//)
  })
})
