// @vitest-environment node
import { execFileSync, spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

// #973: the rendered design scan of the Stop hook runs on sprint branches too and judges the branch's own change: its diff
// base is the merge base with `origin/next` there (a sprint branch would otherwise rescan every design change of `next`),
// `origin/main` everywhere else. The real script runs in a throwaway repo; only the early skips are exercised (no
// Playwright run).

const root = resolve(__dirname, '../..')
const dirs: string[] = []
afterEach(() => dirs.splice(0).forEach(dir => rmSync(dir, { recursive: true, force: true })))

function checkout({ sprint }: { sprint: boolean }) {
  const dir = mkdtempSync(join(tmpdir(), 'kando-design-scan-'))
  dirs.push(dir)
  const env = { PATH: process.env.PATH, HOME: dir, TMPDIR: dir, GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' }
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, env, stdio: 'pipe' }).toString().trim()
  const write = (rel: string, text: string) => {
    mkdirSync(join(dir, rel, '..'), { recursive: true })
    writeFileSync(join(dir, rel), text)
  }
  for (const rel of ['scripts/design-scan.mjs', 'scripts/sprint-base.mjs', 'scripts/release/e2e.mjs', '.claude/hooks/e2e-gate.json']) {
    mkdirSync(join(dir, rel, '..'), { recursive: true })
    copyFileSync(join(root, rel), join(dir, rel))
  }
  git('init', '-q', '-b', 'main')
  git('add', '.')
  git('commit', '-qm', 'base')
  git('update-ref', 'refs/remotes/origin/main', 'HEAD')
  git('checkout', '-qb', 'next')
  write('components/Sprint.vue', '<template><div /></template>\n') // a design-path change that `next` already holds
  git('add', '.')
  git('commit', '-qm', 'sprint 1')
  git('update-ref', 'refs/remotes/origin/next', 'HEAD')
  git('checkout', '-qb', 'feat/1-x', sprint ? 'origin/next' : 'origin/main')
  write('change.ts', 'export const x = 1\n')
  git('add', '.')
  git('commit', '-qm', 'change')
  return spawnSync('node', [join(dir, 'scripts/design-scan.mjs')], { cwd: dir, env, encoding: 'utf8' })
}

describe('design-scan.mjs diff base (#973)', () => {
  it('sprint branch without a design change of its own: skipped, the design changes of next do not count', () => {
    const run = checkout({ sprint: true })
    expect(run.status).toBe(0)
    expect(run.stdout).toContain('design-scan: no design-path change against origin/next, skipped')
  })

  it('main-based branch without a design change: skipped against origin/main', () => {
    const run = checkout({ sprint: false })
    expect(run.status).toBe(0)
    expect(run.stdout).toContain('design-scan: no design-path change against origin/main, skipped')
  })
})
