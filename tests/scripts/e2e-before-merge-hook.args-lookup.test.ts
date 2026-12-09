// @vitest-environment node
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { root, lookedUpIn, merge, restMerge, argRunner } from '../helpers/e2eBeforeMergeHook'

// Split from one file so Vitest runs the parts in parallel (#1127); shared setup: tests/helpers/e2eBeforeMergeHook.ts.
// Which PR the hook looks up for a merge command.

describe('e2e-before-merge hook arguments', () => {
  const run = argRunner()
  const { argBin, argLog } = run

  it('looks up the PR named after the command', () => {
    const { status, calls } = run(`cd x && ${merge('', 'gh')} --merge`.replace(' 12 ', ' 34 '))
    expect(status).toBe(2)
    expect(calls).toContain('pulls/34')
    expect(calls).not.toMatch(/^pr /m)
  })

  it.each(['$N', '${PR}', '$(gh pr list -q .[0].number)', '`echo 5`', '12abc'])('blocks a REST merge with %s as PR number and says why, with no lookup', (pr) => {
    writeFileSync(argLog, '')
    const result = spawnSync('bash', [resolve(root, '.claude/hooks/e2e-before-merge.sh')], {
      input: JSON.stringify({ tool_input: { command: restMerge().replace('pulls/12', `pulls/${pr}`) } }),
      encoding: 'utf8',
      env: { ...process.env, PATH: `${argBin}:${process.env.PATH}`, CLAUDE_PROJECT_DIR: root },
    })
    expect(result.status).toBe(2)
    expect(result.stderr).toContain('no literal PR number')
    expect(readFileSync(argLog, 'utf8')).toBe('')
  })

  it.each(['$(echo 5)', '`echo 5`', '${PR}'])('blocks a REST merge with a quoted path holding %s, with no lookup', (pr) => {
    const result = run(`gh api -X PUT "repos/o/r/pulls/${pr}/${'mer' + 'ge'}"`)
    expect(result.status).toBe(2)
    expect(result.calls).toBe('')
  })

  it('treats what follows -- as positional, not as options', () => {
    const { status, calls } = run('gh pr merge 34 -- -R x')
    expect(status).toBe(2)
    expect(calls).toContain('/pulls/34')
    expect(calls).not.toContain('repos/x/')
  })

  it('still blocks a merge when perl cannot parse the command (REST form and gh options too), and lets other commands through', () => {
    const noPerl = mkdtempSync(join(tmpdir(), 'kando-hook-noperl-'))
    writeFileSync(join(noPerl, 'perl'), '#!/bin/sh\nexit 1\n')
    chmodSync(join(noPerl, 'perl'), 0o755)
    const runNoPerl = (command: string) => spawnSync('bash', [resolve(root, '.claude/hooks/e2e-before-merge.sh')], {
      input: JSON.stringify({ tool_input: { command } }),
      encoding: 'utf8',
      env: { ...process.env, PATH: `${noPerl}:${argBin}:${process.env.PATH}`, CLAUDE_PROJECT_DIR: root },
    })
    for (const command of [
      merge(),
      restMerge(),
      'gh -R o/r pr merge 12',
      'gh --repo x pr merge 12',
      'gh --repo=x pr merge 12',
      'gh -Ro/r pr merge 12',
      'gh pr -R o/r merge 12',
      'env -i gh -R o/r pr merge 12',
      '"gh" pr merge 12',
      `gh --hostname h ${restMerge().slice(3)}`,
    ]) {
      const result = runNoPerl(command)
      expect(result.status, command).toBe(2)
      expect(result.stderr, command).toContain('cannot parse the command')
    }
    for (const command of ['echo hi', 'gh pr view 12', 'gh -R o/r pr view 12', 'gh issue list --repo o/r']) {
      const result = runNoPerl(command)
      expect(result.status, command).toBe(0)
      expect(result.stderr, command).toBe('')
    }
  })

  it.each([
    ['gh -R o/r pr merge 12', 'repos/o/r/pulls/12'],
    ['gh --repo=x/y pr merge 34 --squash', 'repos/x/y/pulls/34'],
    ['gh --repo x/y pr merge 34', 'repos/x/y/pulls/34'],
    ['gh -Rx/y pr merge 34', 'repos/x/y/pulls/34'],
    ['gh pr merge -R x/y 34', 'repos/x/y/pulls/34'],
    ['gh pr merge 34 --repo github.com/x/y', 'repos/x/y/pulls/34'],
    ['gh pr merge --subject "a b 99" 34', 'pulls/34'],
    ['gh pr merge 34 -b "closes 99" -t x --squash', 'pulls/34'],
    ['gh pr merge --body-file notes.md 34', 'pulls/34'],
    ['(gh pr merge 5)', 'pulls/5'],
    ['( gh pr merge 5 ) && echo done', 'pulls/5'],
    ['out=$(gh pr merge 12)', 'pulls/12'],
    ['echo $(gh pr merge 34) 2>&1', 'pulls/34'],
    ['env -i gh pr merge 34', 'pulls/34'],
    ['env -u FOO -i gh pr merge 34', 'pulls/34'],
    ['sudo -u x gh pr merge 34', 'pulls/34'],
    ['sudo --user x -E gh pr merge 34', 'pulls/34'],
    ['/usr/bin/env -i gh pr merge 34', 'pulls/34'],
    ['/usr/bin/sudo gh pr merge 34', 'pulls/34'],
    ['/usr/bin/timeout 60 gh pr merge 34', 'pulls/34'],
    ['doas gh pr merge 34', 'pulls/34'],
    ['doas -u x gh pr merge 34', 'pulls/34'],
    ['time -p gh pr merge 34', 'pulls/34'],
    ['env -- gh pr merge 34', 'pulls/34'],
    ['gh pr merge -- 34', 'pulls/34'],
    [`echo "x <<EOF"\ngh pr merge 34\nEOF`, 'pulls/34'],
    [`(${restMerge().replace('pulls/12', 'pulls/34')})`, 'pulls/34'],
    [`env -i ${restMerge().replace('pulls/12', 'pulls/34')}`, 'pulls/34'],
    // the REST path names the repository, not GH_REPO or origin (#533)
    ['gh api -X PUT repos/other/x/pulls/12/merge', 'repos/other/x/pulls/12'],
    ['gh api repos/other/x/pulls/12/merge --method PUT', 'repos/other/x/pulls/12'],
    ['gh api -X PUT "repos/other/x/pulls/12/merge"', 'repos/other/x/pulls/12'],
    ['gh api -X PUT /repos/other/x/pulls/12/merge', 'repos/other/x/pulls/12'],
    ['gh api -X PUT https://api.github.com/repos/other/x/pulls/12/merge', 'repos/other/x/pulls/12'],
    ['gh api -X PUT repos/other/x/pulls/12/merge -f merge_method=merge', 'repos/other/x/pulls/12'],
    ['GH_REPO=a/b gh api -X PUT repos/other/x/pulls/12/merge', 'repos/other/x/pulls/12'],
    ['gh --hostname h api -X PUT repos/other/x/pulls/12/merge', 'repos/other/x/pulls/12'],
    // gh fills in {owner}/{repo} itself: the current repository
    ['gh api -X PUT repos/{owner}/{repo}/pulls/12/merge', 'api repos/'], // origin of this checkout
    ['GH_REPO=x/y gh api -X PUT repos/{owner}/{repo}/pulls/12/merge', 'repos/x/y/pulls/12'],
    // an inline GH_REPO= names the repository unless -R does (#535)
    ['GH_REPO=x/y gh pr merge 34', 'repos/x/y/pulls/34'],
    ['GH_REPO="x/y" gh pr merge 34', 'repos/x/y/pulls/34'],
    ["GH_REPO='x/y' gh pr merge 34", 'repos/x/y/pulls/34'],
    ['FOO=1 GH_REPO=x/y BAR=2 gh pr merge 34', 'repos/x/y/pulls/34'],
    ['env GH_REPO=x/y gh pr merge 34', 'repos/x/y/pulls/34'],
    ['GH_REPO=a/b gh pr merge 34 -R x/y', 'repos/x/y/pulls/34'],
    ['GH_REPO=a/b gh -R x/y pr merge 34', 'repos/x/y/pulls/34'],
    ['GH_REPO=github.com/x/y gh pr merge 34', 'repos/x/y/pulls/34'],
    // GH_REPO set in an earlier segment names the repository, the nearest assignment wins, -R and an inline prefix beat it (#596)
    ['export GH_REPO=x/y; gh pr merge 34', 'repos/x/y/pulls/34'],
    ['GH_REPO=x/y; gh pr merge 34', 'repos/x/y/pulls/34'],
    ['export GH_REPO=x/y && gh pr merge 34', 'repos/x/y/pulls/34'],
    ['export GH_REPO="x/y"; gh pr merge 34', 'repos/x/y/pulls/34'],
    ["export GH_REPO='x/y'; gh pr merge 34", 'repos/x/y/pulls/34'],
    ['declare -x GH_REPO=x/y; gh pr merge 34', 'repos/x/y/pulls/34'],
    ['export FOO=1 GH_REPO=x/y; gh pr merge 34', 'repos/x/y/pulls/34'],
    ['FOO=1 GH_REPO=x/y; gh pr merge 34', 'repos/x/y/pulls/34'],
    ['export GH_REPO=a/b; export GH_REPO=x/y; gh pr merge 34', 'repos/x/y/pulls/34'],
    ['export GH_REPO=a/b\nexport GH_REPO=x/y\ngh pr merge 34', 'repos/x/y/pulls/34'],
    ['export GH_REPO=a/b; gh pr merge 34 -R x/y', 'repos/x/y/pulls/34'],
    ['export GH_REPO=a/b; GH_REPO=x/y gh pr merge 34', 'repos/x/y/pulls/34'],
    ['export GH_REPO=github.com/x/y; gh pr merge 34', 'repos/x/y/pulls/34'],
    ['export GH_REPO=x/y; cd z; gh pr merge 34', 'repos/x/y/pulls/34'],
    ['cd z && export GH_REPO=x/y && gh pr merge 34', 'repos/x/y/pulls/34'],
    ['export GH_REPO=x/y; env FOO=1 gh pr merge 34', 'repos/x/y/pulls/34'],
    ['export GH_REPO=x/y; nice -n 5 gh pr merge 34', 'repos/x/y/pulls/34'],
    ['export GH_REPO=a/b; env -i GH_REPO=x/y gh pr merge 34', 'repos/x/y/pulls/34'],
    ['export GH_REPO=x/y; gh api -X PUT repos/{owner}/{repo}/pulls/34/merge', 'repos/x/y/pulls/34'],
    ['export GH_REPO=a/b; gh api -X PUT repos/other/x/pulls/34/merge', 'repos/other/x/pulls/34'],
    ['export GH_REPO=x/y; echo hi; gh pr merge 34', 'repos/x/y/pulls/34'],
    // a later unset or an empty value restores the default repository (origin of this checkout)
    ['export GH_REPO=x/y; unset GH_REPO; gh pr merge 34', 'api repos/'],
    ['export GH_REPO=x/y; unset -v GH_REPO FOO; gh pr merge 34', 'api repos/'],
    ['export GH_REPO=x/y; GH_REPO=; gh pr merge 34', 'api repos/'],
    // control-flow words in front of the assignment, a quoted unset, local, export -n, an empty inline value (code review)
    ['if true; then export GH_REPO=x/y; gh pr merge 34; fi', 'repos/x/y/pulls/34'],
    ['for i in 1; do export GH_REPO=x/y; gh pr merge 34; done', 'repos/x/y/pulls/34'],
    ['{ export GH_REPO=x/y; gh pr merge 34; }', 'repos/x/y/pulls/34'],
    ['export GH_REPO=x/y; unset "GH_REPO"; gh pr merge 34', 'api repos/'],
    ["export GH_REPO=x/y; unset 'GH_REPO'; gh pr merge 34", 'api repos/'],
    ['export GH_REPO=x/y; local GH_REPO=a/b; gh pr merge 34', 'repos/a/b/pulls/34'],
    ['export -n GH_REPO=x/y; gh pr merge 34', 'api repos/'],
    ['export GH_REPO=x/y; GH_REPO= gh pr merge 34', 'api repos/'],
    ['export GH_REPO=x/y; GH_REPO="" gh pr merge 34', 'api repos/'],
    // a bare word is a command, not a name to export: its assignment-like arguments set nothing (code review)
    ['echo GH_REPO=x/y; gh pr merge 34', 'api repos/'],
    ['ls GH_REPO=x/y; gh pr merge 34', 'api repos/'],
    ['export GH_REPO=x/y; echo GH_REPO=; gh pr merge 34', 'repos/x/y/pulls/34'],
    // unset -f drops a function only
    ['export GH_REPO=x/y; unset -f GH_REPO; gh pr merge 34', 'repos/x/y/pulls/34'],
    ['export GH_REPO=x/y; unset GH_REPO; gh pr merge 34', 'api repos/'],
    // env -C dir and env -- keep GH_REPO: only a bare `-` (or -i/-u/-S) strips it (#608)
    ['export GH_REPO=x/y; env -C dir gh pr merge 34', 'repos/x/y/pulls/34'],
    ['export GH_REPO=x/y; env --chdir=dir gh pr merge 34', 'repos/x/y/pulls/34'],
    ['export GH_REPO=x/y; env -- gh pr merge 34', 'repos/x/y/pulls/34'],
    ['export GH_REPO=x/y; env -C dir -- gh pr merge 34', 'repos/x/y/pulls/34'],
    // GH_REPO assigned behind every control-flow word the parser skips (#608)
    ['! export GH_REPO=x/y; gh pr merge 34', 'repos/x/y/pulls/34'],
    ['while export GH_REPO=x/y; do gh pr merge 34; done', 'repos/x/y/pulls/34'],
    ['until export GH_REPO=x/y; do gh pr merge 34; done', 'repos/x/y/pulls/34'],
    ['if false; then true; elif export GH_REPO=x/y; then gh pr merge 34; fi', 'repos/x/y/pulls/34'],
    ['if false; then true; else export GH_REPO=x/y; gh pr merge 34; fi', 'repos/x/y/pulls/34'],
    ['time export GH_REPO=x/y; gh pr merge 34', 'repos/x/y/pulls/34'],
    ['time -p export GH_REPO=x/y; gh pr merge 34', 'repos/x/y/pulls/34'],
    // export -n and declare +x take the export attribute away, also when they assign a value (#608)
    ['export GH_REPO=x/y; export -n GH_REPO; gh pr merge 34', 'api repos/'],
    ['export GH_REPO=x/y; export -n GH_REPO=a/b; gh pr merge 34', 'api repos/'],
    ['export GH_REPO=x/y; export -n FOO GH_REPO; gh pr merge 34', 'api repos/'],
    ['export GH_REPO=x/y; export -n FOO; gh pr merge 34', 'repos/x/y/pulls/34'],
    ['export GH_REPO=x/y; declare +x GH_REPO; gh pr merge 34', 'api repos/'],
    // declare/typeset/local/readonly without -x export nothing new, but keep a value that is already exported (#608)
    ['declare GH_REPO=x/y; gh pr merge 34', 'api repos/'],
    ['typeset GH_REPO=x/y; gh pr merge 34', 'api repos/'],
    ['local GH_REPO=x/y; gh pr merge 34', 'api repos/'],
    ['readonly GH_REPO=x/y; gh pr merge 34', 'api repos/'],
    ['declare -r GH_REPO=x/y; gh pr merge 34', 'api repos/'],
    ['local -x GH_REPO=x/y; gh pr merge 34', 'repos/x/y/pulls/34'],
    ['typeset -x GH_REPO=x/y; gh pr merge 34', 'repos/x/y/pulls/34'],
    ['export GH_REPO=a/b; declare GH_REPO=x/y; gh pr merge 34', 'repos/x/y/pulls/34'],
    ['export GH_REPO=a/b; readonly GH_REPO=x/y; gh pr merge 34', 'repos/x/y/pulls/34'],
    // an inline empty value reaches gh as no repository, whatever env does behind it
    ['GH_REPO= env -u GH_REPO gh pr merge 34', 'api repos/'],
    ['export GH_REPO=a/b; GH_REPO= env -u GH_REPO gh pr merge 34', 'api repos/'],
    // a bare assignment inside $(...) with a command behind it is a prefix and sets nothing
    ['export GH_REPO=a/b; echo $(GH_REPO=c/d true); gh pr merge 34', 'repos/a/b/pulls/34'],
    // an assignment that does not persist (a prefix of another command, env) leaves the repository alone
    ['GH_REPO=x/y echo hi; gh pr merge 34', 'api repos/'],
    ['env GH_REPO=x/y true; gh pr merge 34', 'api repos/'],
    // wrappers that were missing (#596)
    ['setsid gh pr merge 34', 'pulls/34'],
    ['setsid -f gh pr merge 34', 'pulls/34'],
    ['caffeinate gh pr merge 34', 'pulls/34'],
    ['caffeinate -i -t 60 gh pr merge 34', 'pulls/34'],
    ['caffeinate -dimsu gh -R x/y pr merge 34', 'repos/x/y/pulls/34'],
    ['chronic gh pr merge 34', 'pulls/34'],
    ['chronic -ev gh pr merge 34', 'pulls/34'],
    ['unbuffer gh pr merge 34', 'pulls/34'],
    ['unbuffer -p gh pr merge 34', 'pulls/34'],
    ['setsid chronic unbuffer caffeinate gh pr merge 34', 'pulls/34'],
    [`setsid ${restMerge().replace('pulls/12', 'pulls/34')}`, 'pulls/34'],
    // escape-encoded and locale-quoted command words (#596)
    ["$'\\x67h' pr merge 34", 'pulls/34'],
    ["$'\\147\\150' -R x/y pr merge 34", 'repos/x/y/pulls/34'],
    ["$'\\U00000067h' pr merge 34", 'pulls/34'],
    ["$'\\x2fusr/bin/gh' pr merge 34", 'pulls/34'],
    ['$"gh" pr merge 34', 'pulls/34'],
    ["$'\\x65nv' -i gh pr merge 34", 'pulls/34'],
    [`$"gh" ${restMerge().slice(3).replace('pulls/12', 'pulls/34')}`, 'pulls/34'],
    // more wrappers, quoted words and a heredoc substitution still find the PR
    ['env --un GH_REPO gh pr merge 34', 'pulls/34'],
    ['env --chd /tmp gh -R x/y pr merge 34', 'repos/x/y/pulls/34'],
    ['env --un FOO --chd /tmp -- gh pr merge 34', 'pulls/34'],
    ['sudo --us x gh pr merge 34', 'pulls/34'],
    ['timeout --kill 5 60 gh pr merge 34', 'pulls/34'],
    ['nice --adj 5 gh pr merge 34', 'pulls/34'],
    ['stdbuf --out L gh pr merge 34', 'pulls/34'],
    ['ionice --cl 3 gh pr merge 34', 'pulls/34'],
    ['timeout 60 gh pr merge 34', 'pulls/34'],
    ['timeout -k 5 60 gh pr merge 34', 'pulls/34'],
    ['nice -n 5 gh pr merge 34', 'pulls/34'],
    ['stdbuf -oL gh pr merge 34', 'pulls/34'],
    ['ionice -c 3 gh pr merge 34', 'pulls/34'],
    ['\\gh pr merge 34', 'pulls/34'],
    ['"gh" -R x/y pr merge 34', 'repos/x/y/pulls/34'],
    [`cat <<EOF\n$(gh pr merge 34)\nEOF`, 'pulls/34'],
    [`cat <<EOF\nbody\n EOF\ngh pr merge 34`, 'pulls/34'],
    [`timeout 9 ${restMerge().replace('pulls/12', 'pulls/34')}`, 'pulls/34'],
  ])('looks up the right PR for %j', (command, lookup) => {
    const { status, calls } = run(command, undefined, lookedUpIn(command, lookup))
    expect(status).toBe(2)
    expect(calls).toContain(lookup)
    expect(calls).not.toMatch(/pulls\/5\)|pulls\/x\b|pulls\/-|pulls\/99/)
    // 'api repos/' means the default repository (origin): a repository the command names (x/y, a/b) must not have been looked up
    if (lookup === 'api repos/') expect(calls).not.toMatch(/repos\/(?:x\/y|a\/b)\//)
  })
})
