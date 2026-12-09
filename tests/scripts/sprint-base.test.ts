// @vitest-environment node
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { INTEGRATION_BRANCH, sprintBase } from '../../scripts/sprint-base.mjs'

// #955: which base a checkout's branch targets. `next` only on evidence; everything else is the stricter `main`.

const env = { PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' }
const dirs: string[] = []
afterEach(() => dirs.splice(0).forEach(dir => rmSync(dir, { recursive: true, force: true })))

function tempDir() {
  const dir = mkdtempSync(join(tmpdir(), 'kando-sprint-base-'))
  dirs.push(dir)
  return dir
}

/** A checkout whose `origin` has `main`, and `next` with one commit of its own when `nextAhead`. */
function repo({ next = true, nextAhead = true } = {}) {
  const dir = tempDir()
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, env: { ...env, HOME: dir }, stdio: 'pipe' }).toString().trim()
  const commit = (name: string) => {
    writeFileSync(join(dir, name), name)
    git('add', name)
    git('commit', '-qm', name)
  }
  git('init', '-q', '-b', 'main')
  commit('a')
  git('update-ref', 'refs/remotes/origin/main', 'HEAD')
  if (next) {
    git('checkout', '-qb', 'next')
    if (nextAhead) commit('sprint-1')
    git('update-ref', 'refs/remotes/origin/next', 'HEAD')
    git('checkout', '-q', 'main')
  }
  return { dir, git, commit }
}

const base = (dir: string) => sprintBase(dir, { ...env, HOME: dir })

describe('sprintBase (#955)', () => {
  it('names next as the integration branch', () => {
    expect(INTEGRATION_BRANCH).toBe('next')
  })

  it('reads a branch based on origin/main as main', () => {
    const { dir, git, commit } = repo()
    git('checkout', '-qb', 'feat/1-x', 'origin/main')
    commit('b')
    expect(base(dir)).toBe('main')
  })

  it('reads a branch that contains a commit only origin/next has as next', () => {
    const { dir, git, commit } = repo()
    git('checkout', '-qb', 'feat/2-x', 'origin/next')
    commit('b')
    expect(base(dir)).toBe('next')
  })

  it('keeps reading next after origin/next moved on (the branch holds an older next-only commit)', () => {
    const { dir, git, commit } = repo()
    git('checkout', '-qb', 'feat/3-x', 'origin/next')
    commit('b')
    git('checkout', '-q', 'next')
    commit('sprint-2')
    git('update-ref', 'refs/remotes/origin/next', 'HEAD')
    git('checkout', '-q', 'feat/3-x')
    expect(base(dir)).toBe('next')
  })

  it('reads main when origin/next has nothing of its own and no config says otherwise (start of a sprint)', () => {
    const { dir, git, commit } = repo({ nextAhead: false })
    git('checkout', '-qb', 'feat/4-x', 'origin/next')
    commit('b')
    expect(base(dir)).toBe('main')
  })

  it('lets gh-merge-base decide in both directions', () => {
    const { dir, git, commit } = repo()
    git('checkout', '-qb', 'feat/5-x', 'origin/main')
    commit('b')
    git('config', 'branch.feat/5-x.gh-merge-base', 'next')
    expect(base(dir)).toBe('next')
    // a hardening branch off next sets main: the full checks run although it holds next-only commits
    const second = repo()
    second.git('checkout', '-qb', 'harden/1', 'origin/next')
    second.git('config', 'branch.harden/1.gh-merge-base', 'main')
    expect(base(second.dir)).toBe('main')
    second.git('config', 'branch.harden/1.gh-merge-base', 'release')
    expect(base(second.dir)).toBe('main')
  })

  // review of PR #960: after the hardening merge deletes `next` (and a fetch --prune drops origin/next), a branch whose
  // config still names `next` must get the full checks, not a light tier against a ref that is gone
  it('reads main for a gh-merge-base of next once origin/next is gone', () => {
    const { dir, git, commit } = repo()
    git('checkout', '-qb', 'feat/8-x', 'origin/next')
    commit('b')
    git('config', 'branch.feat/8-x.gh-merge-base', 'next')
    expect(base(dir)).toBe('next')
    git('update-ref', '-d', 'refs/remotes/origin/next')
    expect(base(dir)).toBe('main')
  })

  // a hardening on a branch off `next` leaves origin/next behind (GitHub deletes only the PR's head): a stale config must
  // not keep a light tier while next holds nothing main lacks, at a sprint start either
  it('reads main for a gh-merge-base of next while origin/main already contains origin/next', () => {
    const { dir, git, commit } = repo()
    git('checkout', '-q', 'main')
    git('merge', '-q', '--no-ff', '-m', 'hardening', 'next')
    git('update-ref', 'refs/remotes/origin/main', 'HEAD')
    git('checkout', '-qb', 'feat/9-x', 'origin/main')
    commit('b')
    git('config', 'branch.feat/9-x.gh-merge-base', 'next')
    expect(base(dir)).toBe('main')
    const start = repo({ nextAhead: false })
    start.git('checkout', '-qb', 'feat/10-x', 'origin/next')
    start.commit('b')
    start.git('config', 'branch.feat/10-x.gh-merge-base', 'next')
    expect(base(start.dir)).toBe('main')
  })

  it('reads the integration branch itself as main (hardening runs there and targets main)', () => {
    const { dir, git } = repo()
    git('checkout', '-q', 'next')
    expect(base(dir)).toBe('main')
  })

  it('reads main without origin/next, on a detached HEAD and outside a checkout', () => {
    const plain = repo({ next: false })
    plain.git('checkout', '-qb', 'feat/6-x')
    expect(base(plain.dir)).toBe('main')
    const detached = repo()
    detached.git('checkout', '-q', '--detach', 'origin/next')
    expect(base(detached.dir)).toBe('main')
    expect(base(tempDir())).toBe('main')
  })

  it('prints the base on the command line', () => {
    const { dir, git, commit } = repo()
    git('checkout', '-qb', 'feat/7-x', 'origin/next')
    commit('b')
    const cli = (cwd: string) => execFileSync('node', [resolve(__dirname, '../../scripts/sprint-base.mjs'), cwd], { env: { ...env, HOME: dir } }).toString().trim()
    expect(cli(dir)).toBe('next')
    git('checkout', '-q', 'main')
    expect(cli(dir)).toBe('main')
  })
})
