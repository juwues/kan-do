// @vitest-environment node
import { execFileSync, spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { root, ledger, bin, restBin, project, lookedUpIn, merge, restMerge, hook, argRunner } from '../helpers/e2eBeforeMergeHook'

// Split from one file so Vitest runs the parts in parallel (#1127); shared setup: tests/helpers/e2eBeforeMergeHook.ts.
// Wrappers that may strip GH_REPO, -R values, and the REST-only lookup.

describe('e2e-before-merge hook arguments', () => {
  const run = argRunner()

  // The hook inherited GH_REPO=a/b and a wrapper may run gh without it: gh merges in origin, the hook cannot tell which (#637).
  const strippers = ['env -i', 'env -u GH_REPO', 'env -u FOO', 'env --un GH_REPO', 'env --un=GH_REPO', 'env -i FOO=1', 'sudo', 'sudo -u x', 'exec -c', 'nice -n 5 env -i',
    '/usr/bin/env -i', '/usr/bin/sudo', '/usr/bin/nice -n 5 /usr/bin/env -i', 'doas', 'doas -u x', '/usr/bin/doas']
  it.each(strippers)('refuses `%s gh pr merge` while the hook inherited GH_REPO, with no lookup', (wrapper) => {
    for (const command of [`${wrapper} gh pr merge 34`, `${wrapper} ${restMerge().replace('repos/o/r', 'repos/{owner}/{repo}').replace('pulls/12', 'pulls/34')}`, `FOO=1 ${wrapper} gh pr merge 34`]) {
      const result = hook(command)
      expect(result.status, command).toBe(2)
      expect(result.stderr, command).toContain('may strip GH_REPO')
    }
    const { status, calls } = run(`${wrapper} gh pr merge 34`, 'a/b')
    expect(status).toBe(2)
    expect(calls).toBe('')
  })

  it.each(['env -S "gh pr merge 34"', 'env --split gh pr merge 34'])('refuses %s while the hook inherited GH_REPO', (command) => {
    const { status, calls } = run(command, 'a/b')
    expect(status).toBe(2)
    expect(calls).toBe('')
  })

  it.each(['GH_REPO=x/y env -u GH_REPO', 'GH_REPO=x/y env -i', 'GH_REPO=x/y sudo', 'GH_REPO=x/y exec -c', 'GH_REPO=x/y /usr/bin/sudo', 'GH_REPO=x/y doas'])('refuses `%s gh pr merge`: the inline value may be stripped, with or without an inherited GH_REPO', (prefix) => {
    for (const inherited of [undefined, 'a/b']) {
      const { status, calls } = run(`${prefix} gh pr merge 34`, inherited)
      expect(status).toBe(2)
      expect(calls).toBe('')
    }
  })

  it.each(strippers)('`%s gh pr merge` is a normal lookup when the hook inherited no GH_REPO', (wrapper) => {
    const { status, calls } = run(`${wrapper} gh pr merge 34`)
    expect(status).toBe(2)
    expect(calls).toContain('pulls/34')
  })

  it.each([
    // the repository is named by the command itself, or the drop is certain
    ['env -i gh pr merge 34 -R x/y', 'repos/x/y/pulls/34'],
    ['sudo gh -R x/y pr merge 34', 'repos/x/y/pulls/34'],
    ['/usr/bin/sudo gh -R x/y pr merge 34', 'repos/x/y/pulls/34'],
    ['doas gh -R x/y pr merge 34', 'repos/x/y/pulls/34'],
    ['env -i GH_REPO=x/y gh pr merge 34', 'repos/x/y/pulls/34'],
    ['env -u GH_REPO GH_REPO=x/y gh pr merge 34', 'repos/x/y/pulls/34'],
    ['GH_REPO=a/b env -i GH_REPO=x/y gh pr merge 34', 'repos/x/y/pulls/34'],
    ['env -i gh api -X PUT repos/x/y/pulls/34/merge', 'repos/x/y/pulls/34'],
    ['sudo gh api -X PUT repos/x/y/pulls/34/merge', 'repos/x/y/pulls/34'],
    // a certain drop in front: origin, as for #622
    ['unset GH_REPO; env -i gh pr merge 34', 'pulls/34'],
    ['export -n GH_REPO; sudo gh pr merge 34', 'pulls/34'],
    ['GH_REPO= env -u GH_REPO gh pr merge 34', 'pulls/34'],
    // wrappers that keep the environment
    ['nice -n 5 gh pr merge 34', 'repos/a/b/pulls/34'],
    ['timeout 60 gh pr merge 34', 'repos/a/b/pulls/34'],
    ['/usr/bin/timeout 60 gh pr merge 34', 'repos/a/b/pulls/34'],
    ['/usr/bin/nice -n 5 gh pr merge 34', 'repos/a/b/pulls/34'],
    ['env -C dir gh pr merge 34', 'repos/a/b/pulls/34'],
    ['env -- gh pr merge 34', 'repos/a/b/pulls/34'],
    ['env FOO=1 gh pr merge 34', 'repos/a/b/pulls/34'],
    ['GH_REPO=x/y env FOO=1 gh pr merge 34', 'repos/x/y/pulls/34'],
  ])('%s with an inherited GH_REPO=a/b looks up %s', (command, lookup) => {
    const { status, calls } = run(command, 'a/b', lookedUpIn(command, lookup))
    expect(status).toBe(2)
    expect(calls).toContain(lookup)
    if (!lookup.startsWith('repos/a/b')) expect(calls).not.toContain('repos/a/b/')
  })

  it('names a wrapper, not a subshell, when env -u may have stripped GH_REPO', () => {
    const result = hook('export GH_REPO=x/y; env -u GH_REPO gh pr merge 12')
    expect(result.status).toBe(2)
    expect(result.stderr).toContain('wrapper')
    expect(result.stderr).not.toContain('subshell')
  })

  it.each(['gh pr merge 12 -R $R', 'GH_REPO=$R gh pr merge 12', 'export GH_REPO=$R; gh pr merge 12'])('does not name a subshell for the plain variable in %s', (command) => {
    const result = hook(command)
    expect(result.status).toBe(2)
    expect(result.stderr).toContain('not a literal repository')
    expect(result.stderr).not.toContain('subshell')
  })

  it.each(['$R', '"$(git remote)"', '`git remote`'])('blocks a merge whose -R value %s is no literal repo, with no lookup', (repo) => {
    const result = run(`gh pr merge 12 -R ${repo}`)
    expect(result.status).toBe(2)
    expect(result.calls).toBe('')
  })

  it.each([
    'GH_REPO=$R gh pr merge 12',
    'GH_REPO="$(git remote)" gh pr merge 12',
    'export GH_REPO=$R; gh pr merge 12',
    'GH_REPO="$(git remote)"; gh pr merge 12',
    'export GH_REPO=`git remote`; gh pr merge 12',
    // a change inside a subshell or substitution may or may not reach the merge: refused, not guessed (code review)
    'echo $(export GH_REPO=c/d); gh pr merge 12',
    '(export GH_REPO=x/y; gh pr merge 12)',
    'export GH_REPO=a/b; (unset GH_REPO); gh pr merge 12',
    'export GH_REPO=a/b; (GH_REPO=c/d; true); gh pr merge 12',
    'export GH_REPO=a/b; env - gh pr merge 12',
    'export GH_REPO=a/b; env -C dir - gh pr merge 12',
    // GNU env takes unambiguous prefixes of its long options; -0u is -0 plus -u
    'export GH_REPO=a/b; env --ignore-env gh pr merge 12',
    'export GH_REPO=a/b; env --un=GH_REPO gh pr merge 12',
    'export GH_REPO=a/b; env --unset GH_REPO gh pr merge 12',
    'export GH_REPO=a/b; env --split gh pr merge 12',
    'export GH_REPO=a/b; env -0u GH_REPO gh pr merge 12',
    'export GH_REPO=a/b; env -C dir -u GH_REPO gh pr merge 12',
    // appending to a value the gate does not know, and wrappers that may strip GH_REPO from the environment
    'export GH_REPO=a/b; GH_REPO+=z; gh pr merge 12',
    'export GH_REPO=a/b; env -u GH_REPO gh pr merge 12',
    'export GH_REPO=a/b; env -i gh pr merge 12',
    'export GH_REPO=a/b; sudo gh pr merge 12',
    'export GH_REPO=a/b; exec -c gh pr merge 12',
    'GH_REPO=`git remote` gh pr merge 12',
    'gh api -X PUT repos/$O/r/pulls/12/merge',
    'gh api -X PUT repos/o/$(echo r)/pulls/12/merge',
    'gh api -X PUT repos/o/{repo}/pulls/12/merge',
  ])('blocks a merge whose repository is no literal one (%s), with no lookup', (command) => {
    const result = run(command)
    expect(result.status).toBe(2)
    expect(result.calls).toBe('')
  })

  it.each([
    'xargs gh pr merge',
    'echo 5 | xargs gh pr merge',
    'echo 5 | xargs -n1 gh pr merge --squash',
    'echo 5 | xargs -I{} gh pr merge {}',
    'echo 5 | xargs -P 2 -n 1 -- gh pr merge',
    'echo 5 | xargs --max-a 1 gh pr merge',
    'echo 5 | xargs --max-p 2 gh pr merge',
    `echo 5 | xargs ${restMerge().replace('pulls/12', 'pulls/{}')}`,
  ])('blocks %j: the PR comes from stdin, with no lookup', (command) => {
    const result = run(command)
    expect(result.status).toBe(2)
    expect(result.calls).toBe('')
  })

  it.each([
    'repos/o/r/pulls/$(echo 5 | cat)/merge',
    'repos/o/r/pulls/$(echo 5; echo 6)/merge',
    'repos/o/r/pulls/$(a && b)/merge',
    'repos/o/r/pulls/$(a $(b | c))/merge',
    'repos/o/r/pulls/`a | b`/merge',
    'repos/$(a | b)/r/pulls/5/merge',
  ])('blocks a REST merge path with a separator inside a substitution (%s), with no lookup', (path) => {
    const result = run(`gh api -X PUT ${path}`)
    expect(result.status).toBe(2)
    expect(result.calls).toBe('')
  })

  it('looks up the PR named in a REST merge path', () => {
    const { status, calls } = run(restMerge().replace('pulls/12', 'pulls/34'), undefined, 'o/r')
    expect(status).toBe(2)
    expect(calls).toContain('pulls/34')
  })

  it('ignores a redirection and a numbered comment when picking the PR', () => {
    expect(run(`${merge('', 'gh')} --squash > /tmp/out`.replace(' 12 ', ' 34 ')).calls).toContain('pulls/34')
    expect(run(`${merge()} 2>&1 # don't`).calls).toContain('pulls/12')
  })

  it('blocks two merge commands in one call without picking one', () => {
    const result = run(`${merge()} && ${merge()}`)
    expect(result.status).toBe(2)
    expect(result.calls).toBe('')
  })

  it('makes no gh call for a command named only in a quoted string or heredoc', () => {
    expect(run(`git commit -m "x\n${merge()} stays"`)).toEqual({ status: 0, calls: '' })
    expect(run(`cat <<EOF\n${merge()}\nEOF`)).toEqual({ status: 0, calls: '' })
    expect(run(`git commit -m "x\n${restMerge()}"`)).toEqual({ status: 0, calls: '' })
  })

  it('writes its gate row to KANDO_CHECKS_LEDGER, not to the real checks.tsv (kd#10)', () => {
    const own = join(mkdtempSync(join(tmpdir(), 'kando-hook-ledger-own-')), 'rows.tsv')
    const { GH_REPO: _inherited, ...inherited } = process.env
    const spawn = (env: Record<string, string>) => spawnSync('bash', [resolve(root, '.claude/hooks/e2e-before-merge.sh')], {
      input: JSON.stringify({ tool_input: { command: merge() } }),
      encoding: 'utf8',
      env: { ...inherited, PATH: `${restBin}:${process.env.PATH}`, ...project('o/r'), GH_REPO: 'o/r', ...env },
    })
    // The override file gets the row; the real file (the default location) and the file-level temp ledger do not.
    const real = `${execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: root, encoding: 'utf8' }).trim()}/agent-ledgers/checks.tsv`
    // Only the fake PR head of this test counts, so a real gate row written meanwhile by another session cannot flake it.
    const lines = (f: string) => (existsSync(f) ? readFileSync(f, 'utf8').split('\n').filter(l => l.includes('\tabc123\t')).length : 0)
    const before = [lines(real), lines(ledger)]
    const result = spawn({ KANDO_CHECKS_LEDGER: own })
    expect(result.status).toBe(0)
    expect(readFileSync(own, 'utf8')).toMatch(/\te2e-gate\t/)
    expect([lines(real), lines(ledger)]).toEqual(before)
  })

  it.each([merge(), restMerge()])('resolves the PR over REST only and lets a docs-only PR through: %s', (command) => {
    const result = hook(command, restBin)
    expect(result.stderr).toContain('tier=skip')
    expect(result.status).toBe(0)
    const calls = readFileSync(join(restBin, 'gh.log'), 'utf8')
    expect(calls).toContain('api repos/o/r/pulls/12')
    expect(calls).not.toMatch(/^pr /m)
  })

  // The parser is its own file (#640), so an apostrophe in it, even in a comment, cannot end a shell string and break the hook.
  it('keeps working when the parser file contains an apostrophe (#640)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kando-hook-apostrophe-'))
    copyFileSync(resolve(root, '.claude/hooks/e2e-before-merge.sh'), join(dir, 'e2e-before-merge.sh'))
    copyFileSync(resolve(root, '.claude/hooks/hook-input.sh'), join(dir, 'hook-input.sh'))
    const parser = readFileSync(resolve(root, '.claude/hooks/e2e-merge-parse.pl'), 'utf8')
    writeFileSync(join(dir, 'e2e-merge-parse.pl'), `# it's a comment with an apostrophe, and "a quote"\n${parser}`)
    const run = (command: string) => spawnSync('bash', [join(dir, 'e2e-before-merge.sh')], {
      input: JSON.stringify({ tool_input: { command } }),
      encoding: 'utf8',
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, ...project('o/r'), GH_REPO: 'o/r' },
    })
    const blocked = run(merge())
    expect(blocked.status).toBe(2)
    expect(blocked.stderr).toContain('gh-stub-failed')
    expect(blocked.stderr).not.toContain('cannot parse')
    expect(run('echo hello').status).toBe(0)
  })

  // Proves the hook reads the .pl next to it (the old inline-perl hook would ignore this file and parse fine).
  it('reads the parser file next to the hook: a broken one lands in the fail-closed fallback (#640)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kando-hook-broken-parser-'))
    copyFileSync(resolve(root, '.claude/hooks/e2e-before-merge.sh'), join(dir, 'e2e-before-merge.sh'))
    copyFileSync(resolve(root, '.claude/hooks/hook-input.sh'), join(dir, 'hook-input.sh'))
    writeFileSync(join(dir, 'e2e-merge-parse.pl'), 'this is not perl (\n')
    const run = (command: string) => spawnSync('bash', [join(dir, 'e2e-before-merge.sh')], {
      input: JSON.stringify({ tool_input: { command } }),
      encoding: 'utf8',
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, ...project('o/r'), GH_REPO: 'o/r' },
    })
    const blocked = run(merge())
    expect(blocked.status).toBe(2)
    expect(blocked.stderr).toContain('cannot parse')
    expect(run('echo hello').status).toBe(0)
  })

  it('finds the parser next to the hook, whatever the working directory', () => {
    const result = spawnSync('bash', [resolve(root, '.claude/hooks/e2e-before-merge.sh')], {
      input: JSON.stringify({ tool_input: { command: merge() } }),
      encoding: 'utf8',
      cwd: tmpdir(),
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, ...project('o/r'), GH_REPO: 'o/r' },
    })
    expect(result.status).toBe(2)
    expect(result.stderr).not.toContain('cannot parse')
  })
})
