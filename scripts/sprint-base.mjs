#!/usr/bin/env node
/**
 * Which base a checkout's branch targets (#955, sprint mode of epic #957): `next` (the sprint integration branch, the
 * light sprint tier of the Stop hook and the pre-push hook) or `main` (everything else, the full checks as before).
 * The pre-merge gate reads the PR's real base from GitHub instead (`baseRefName`, `scripts/e2e-gate.mjs`).
 *
 * `next` only on evidence, in this order:
 * - the branch `next` itself is `main`: the hardening run works there and its PR targets `main`;
 * - no `origin/next` is `main`: no sprint runs (or its hardening merge deleted `next`), also for a branch whose config
 *   below still names `next` (review of PR #960: it would keep a light tier against a ref that is gone);
 * - an `origin/next` that `origin/main` already contains is `main` too: a `next` left over after a hardening merge (a
 *   hardening on a branch off `next` leaves it on origin) or a sprint before its first merge holds no sprint work;
 * - `git config branch.<branch>.gh-merge-base` set (gh's own per-branch base, `gh pr create` reads it): `next` when it
 *   names `next`, else `main` (a hardening branch off `next` sets `main`);
 * - the branch contains a commit of `origin/next` that `origin/main` lacks (`merge-base HEAD origin/next` is no
 *   ancestor of `origin/main`): `next`. Sprint commits reach `main` only through the hardening merge, which makes
 *   `origin/next` an ancestor of `origin/main` (rule above), so a `main`-based branch never holds one.
 * Anything else (no `origin/next`, `next` equal to `main` at a sprint's start, a detached HEAD, any git error, no
 * checkout) reads as `main`: a doubt only makes the checks stricter.
 *
 * CLI: `node scripts/sprint-base.mjs [root]` prints `next` or `main`.
 */
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const INTEGRATION_BRANCH = 'next'
export const DEFAULT_BRANCH = 'main'
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

/**
 * @param {string} [root] a folder inside the checkout
 * @param {Record<string, string | undefined>} [env] environment of the git calls (tests pin HOME)
 * @returns {'next' | 'main'}
 */
export function sprintBase(root = ROOT, env = process.env) {
  const git = (...args) => spawnSync('git', args, { cwd: root, env, encoding: 'utf8' })
  const out = (...args) => {
    const run = git(...args)
    return run.status === 0 ? run.stdout.trim() : ''
  }
  const branch = out('branch', '--show-current')
  if (!branch || branch === INTEGRATION_BRANCH) return DEFAULT_BRANCH
  // no origin/next (never fetched, or deleted by the hardening merge and pruned): no sprint, whatever the config says
  const next = `refs/remotes/origin/${INTEGRATION_BRANCH}`
  if (!out('rev-parse', '--verify', '--quiet', next)) return DEFAULT_BRANCH
  // origin/next with nothing of its own (left over after a hardening merge, or a sprint start before its first merge): no sprint work to be light about
  if (git('merge-base', '--is-ancestor', next, `refs/remotes/origin/${DEFAULT_BRANCH}`).status === 0) return DEFAULT_BRANCH
  const configured = out('config', '--get', `branch.${branch}.gh-merge-base`)
  if (configured) return configured === INTEGRATION_BRANCH ? INTEGRATION_BRANCH : DEFAULT_BRANCH
  const shared = out('merge-base', 'HEAD', next)
  if (!shared) return DEFAULT_BRANCH
  // exit 1 = not an ancestor: the branch holds a next-only commit; 0 or an error (no origin/main) stays main
  return git('merge-base', '--is-ancestor', shared, `refs/remotes/origin/${DEFAULT_BRANCH}`).status === 1 ? INTEGRATION_BRANCH : DEFAULT_BRANCH
}

if (process.argv[1] === fileURLToPath(import.meta.url)) console.log(sprintBase(process.argv[2] ?? ROOT))
