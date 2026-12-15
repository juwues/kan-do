import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, cpSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

/**
 * Shared setup of the pre-merge hook tests (#355), split over several files so Vitest runs them in parallel (#1127:
 * one file of 572 hook runs set the wall time of the whole unit-test run). A fake `gh` that always fails makes a
 * recognised merge command exit 2 ("cannot resolve the PR head SHA"), while anything else exits 0 untouched. A second
 * fake answers the REST calls the hook makes (cloud sessions reject GraphQL), so a docs-only PR reaches the gate and skips.
 */

export const root = resolve(__dirname, '../..')
// The hook logs one row per run into <git common dir>/agent-ledgers/checks.tsv, the retro's metric file (kd#10). Every run
// here goes to a temp ledger instead: the fake gh answers (head abc123, tier skip) must not land among real gate rows.
export const ledger = join(mkdtempSync(join(tmpdir(), 'kando-hook-ledger-')), 'checks.tsv')
process.env.KANDO_CHECKS_LEDGER = ledger
export const bin = mkdtempSync(join(tmpdir(), 'kando-hook-'))
writeFileSync(join(bin, 'gh'), '#!/bin/sh\necho gh-stub-failed >&2\nexit 1\n')
chmodSync(join(bin, 'gh'), 0o755)

export const restBin = mkdtempSync(join(tmpdir(), 'kando-hook-rest-'))
writeFileSync(join(restBin, 'gh'), [
  '#!/bin/sh',
  'echo "$*" >> "$0.log"',
  'case "$*" in',
  '  *pulls/12/files*) echo docs/notes.md ;;',
  '  *pulls/13*) echo \'{"head":{"sha":"abc123"},"base":{"ref":"main"},"merged":true}\' ;;',
  '  *pulls/12*) echo \'{"head":{"sha":"abc123"},"base":{"ref":"main"},"body":"Docs only."}\' ;;',
  '  *) exit 1 ;;',
  'esac',
  '',
].join('\n'))
chmodSync(join(restBin, 'gh'), 0o755)

// The gate is for the repository the session runs in (kd#205): a merge that names another repository passes untouched. The
// hook reads "this repository" from origin, so the tests pose as a checkout of `repo`: a throwaway git repo with that origin,
// the hook's own files linked in (also keeps the pass stamps of the gate out of the real git dir).
const projects = new Map<string, string>()
export const project = (repo: string) => {
  let dir = projects.get(repo)
  if (!dir) {
    dir = realpathSync(mkdtempSync(join(tmpdir(), 'kando-hook-project-'))) // real path: the gate script tells it runs as the main module by it
    execFileSync('git', ['init', '-q', dir])
    execFileSync('git', ['-C', dir, 'remote', 'add', 'origin', `https://github.com/${repo}.git`])
    // scripts is copied, not linked: a link changes the real path the gate script compares
    cpSync(join(root, 'scripts'), join(dir, 'scripts'), { recursive: true })
    for (const entry of ['.claude', 'tests', 'package.json', 'node_modules']) symlinkSync(join(root, entry), join(dir, entry))
    projects.set(repo, dir)
  }
  return { CLAUDE_PROJECT_DIR: dir }
}

// The repository a lookup in the fake gh is expected to hit (`repos/x/y/pulls/34`, or the REST path of the command): the checkout poses as it.
export const lookedUpIn = (command: string, lookup = '') => (/repos\/([\w.-]+\/[\w.-]+)\//.exec(lookup) ?? /repos\/([\w.-]+\/[\w.-]+)\/pulls/.exec(command))?.[1]

export const merge = (prefix = '', gh = 'gh') => `${prefix}${gh} pr ${'mer' + 'ge'} 12`
export const restMerge = (method = '-X PUT') => `gh api ${method} repos/o/r/pulls/12/${'mer' + 'ge'} -f merge_method=merge`

// The hook inherits GH_REPO=o/r unless `ghRepo` is null: a wrapper that may strip it (env -i, sudo, ...) is refused then (#637),
// so the matcher cases that name such a wrapper run without one.
export const hook = (command: string, path = bin, ghRepo: string | null = 'o/r') => {
  const { GH_REPO: _inherited, ...inherited } = process.env
  return spawnSync('bash', [resolve(root, '.claude/hooks/e2e-before-merge.sh')], {
    input: JSON.stringify({ tool_input: { command } }),
    encoding: 'utf8',
    env: { ...inherited, PATH: `${path}:${process.env.PATH}`, ...project('o/r'), ...(ghRepo ? { GH_REPO: ghRepo } : {}) },
  })
}

/** The arguments tests' fake gh: records its arguments and then fails, to see which PR the hook looks up. */
export const argRunner = () => {
  // Fake gh that records its arguments and then fails, to see which PR the hook looks up.
  const argBin = mkdtempSync(join(tmpdir(), 'kando-hook-args-'))
  const argLog = join(argBin, 'args.log')
  writeFileSync(join(argBin, 'gh'), `#!/bin/sh\necho "$@" >>"${argLog}"\nexit 1\n`)
  chmodSync(join(argBin, 'gh'), 0o755)
  // GH_REPO is dropped from the inherited environment unless a test sets it: the default repository is origin.
  const run = (command: string, ghRepo?: string, own?: string) => {
    writeFileSync(argLog, '')
    const { GH_REPO: _inherited, ...inherited } = process.env
    const result = spawnSync('bash', [resolve(root, '.claude/hooks/e2e-before-merge.sh')], {
      input: JSON.stringify({ tool_input: { command } }),
      encoding: 'utf8',
      env: { ...inherited, ...(ghRepo ? { GH_REPO: ghRepo } : {}), PATH: `${argBin}:${process.env.PATH}`, ...(own ? project(own) : { CLAUDE_PROJECT_DIR: root }) },
    })
    return { status: result.status, calls: readFileSync(argLog, 'utf8') }
  }
  return Object.assign(run, { argBin, argLog })
}
