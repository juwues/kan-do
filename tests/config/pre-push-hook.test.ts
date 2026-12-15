// @vitest-environment node
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { hookRepo, LIGHT_CHECKS } from '../helpers/hookRepo'

const root = resolve(__dirname, '../..')
const hook = join(root, '.githooks/pre-push')

describe('.githooks/pre-push', () => {
  const text = readFileSync(hook, 'utf8')

  // Git sets GIT_DIR for hooks; without the unset, vitest's git-in-a-temp-dir tests write into this repo.
  it('drops the repository env vars git sets for hooks before anything runs', () => {
    const unset = text.indexOf('unset $(git rev-parse --local-env-vars)')
    expect(unset).toBeGreaterThan(-1)
    expect(unset).toBeLessThan(text.indexOf('npm run lint:ci'))
  })

  // #955: a branch that targets the sprint integration branch `next` runs the light set against origin/next plus the
  // config and ratchet tests (#973); every other branch runs `npm run verify`, whatever a retired `.claude/testing-mode`
  // says (#962). The real hook runs in a throwaway repo with stubbed npm/npx (tests/helpers/hookRepo.ts).
  describe('checks per base', () => {
    const push = (options: Parameters<typeof hookRepo>[0]) => {
      const repo = hookRepo(options)
      try {
        const head = repo.git('rev-parse', 'HEAD')
        execFileSync('bash', [hook], { cwd: repo.repo, env: repo.env, input: `refs/heads/feat/1-x ${head} refs/heads/feat/1-x ${'0'.repeat(40)}\n`, stdio: 'pipe' })
        return repo.calls()
      } finally {
        repo.cleanup()
      }
    }

    it.each([undefined, 'fast', 'quality'])('main-based branch (mode file %s): full verify', (modeFile) => {
      expect(push({ sprint: false, modeFile })).toEqual(['npm run verify'])
    })

    it.each([undefined, 'fast'])('next-based branch (mode file %s): the light set against origin/next and tests/config', (modeFile) => {
      expect(push({ sprint: true, modeFile })).toEqual([...LIGHT_CHECKS, 'npx vitest run --changed origin/next --passWithNoTests', 'npx vitest run tests/config tests/scripts/e2e-gate.test.ts'])
    })
  })

  // 4861d2e6 reached main with a red typecheck: a plain `git worktree add` has no node_modules and the hook skipped silently.
  it('links the main checkout node_modules before it would skip a checkout without them', () => {
    const link = text.indexOf('ln -s')
    expect(link).toBeGreaterThan(-1)
    expect(link).toBeLessThan(text.indexOf('[ -d node_modules ] || exit 0'))
  })

  // A sprint start pushes `origin/main:refs/heads/next`: every pushed commit is on main already, so nothing is verified.
  it('checks nothing when every pushed commit is already on origin/main', () => {
    const repo = hookRepo({ sprint: false })
    try {
      const main = repo.git('rev-parse', 'origin/main')
      execFileSync('bash', [hook], { cwd: repo.repo, env: repo.env, input: `${main} ${main} refs/heads/next ${'0'.repeat(40)}\n`, stdio: 'pipe' })
      expect(repo.calls()).toEqual([])
    } finally {
      repo.cleanup()
    }
  })

  it('checks nothing when the push only deletes branches', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pre-push-'))
    try {
      execFileSync('git', ['init', '-q'], { cwd: dir, env: { PATH: process.env.PATH, HOME: dir } })
      const out = execFileSync('bash', [hook], {
        cwd: dir,
        env: { PATH: process.env.PATH, HOME: dir },
        input: `refs/heads/x ${'0'.repeat(40)} refs/heads/x ${'1'.repeat(40)}\n`,
        encoding: 'utf8',
      })
      expect(out).toBe('')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
