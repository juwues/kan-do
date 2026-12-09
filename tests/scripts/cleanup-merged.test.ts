// @vitest-environment node
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

// #955: .claude/hooks/cleanup-merged.sh cleans a branch merged into the sprint integration branch `next` like one merged
// into `main`, and keeps `next` itself while origin has it. A throwaway origin and a `gh` stub stand in for GitHub.

const root = resolve(__dirname, '../..')
const hook = join(root, '.claude/hooks/cleanup-merged.sh')
const dirs: string[] = []
afterEach(() => dirs.splice(0).forEach(dir => rmSync(dir, { recursive: true, force: true })))

function setup() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'kando-cleanup-')))
  dirs.push(dir)
  const origin = join(dir, 'origin.git')
  const repo = join(dir, 'repo')
  const bin = join(dir, 'bin')
  mkdirSync(bin)
  const env = { PATH: `${bin}:${process.env.PATH}`, HOME: dir, GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' }
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, env, stdio: 'pipe' }).toString().trim()
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin], { env })
  execFileSync('git', ['clone', '-q', origin, repo], { env, stdio: 'pipe' })
  const commit = (name: string) => {
    writeFileSync(join(repo, name), name)
    git('add', name)
    git('commit', '-qm', name)
    return git('rev-parse', 'HEAD')
  }
  commit('base')
  git('push', '-q', 'origin', 'main')
  git('checkout', '-qb', 'next')
  const nextSha = commit('sprint-1')
  git('push', '-q', 'origin', 'next')
  git('checkout', '-qb', 'feat/1-x')
  const featSha = commit('feature')
  git('push', '-q', 'origin', 'feat/1-x')
  git('checkout', '-q', 'main')
  // gh: the merged PRs as `gh pr list --state merged ... -q` prints them (feat/1-x squash-merged into next, and next
  // itself as a hardening PR's head); nothing else is asked without proto branches
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\ncase "$*" in\n  *"pr list"*) printf 'feat/1-x ${featSha}\\nnext ${nextSha}\\n' ;;\n  *) exit 1 ;;\nesac\n`)
  chmodSync(join(bin, 'gh'), 0o755)
  const run = () => spawnSync('bash', [hook], { cwd: repo, env: { ...env, CLAUDE_PROJECT_DIR: repo }, encoding: 'utf8' })
  const branches = () => git('for-each-ref', '--format=%(refname:short)', 'refs/heads/').split('\n').sort()
  return { git, run, branches }
}

describe('cleanup-merged.sh and the sprint branch next (#955)', () => {
  it('removes a branch merged into next and keeps next while origin has it', () => {
    const { run, branches } = setup()
    const result = run()
    expect(result.status, result.stderr).toBe(0)
    expect(branches()).toEqual(['main', 'next'])
  })

  it('removes the local next once the hardening merge deleted it on origin', () => {
    const { git, run, branches } = setup()
    git('push', '-q', 'origin', '--delete', 'next')
    expect(run().status).toBe(0)
    expect(branches()).toEqual(['main'])
  })

  it('removes the local next when origin/next is left over with nothing main lacks (hardening on a branch off next)', () => {
    const { git, run, branches } = setup()
    git('merge', '-q', '--no-ff', '-m', 'hardening', 'next')
    git('push', '-q', 'origin', 'main')
    expect(run().status).toBe(0)
    expect(branches()).toEqual(['main'])
    expect(git('ls-remote', '--heads', 'origin', 'next')).not.toBe('') // origin's next is left alone
  })
})
