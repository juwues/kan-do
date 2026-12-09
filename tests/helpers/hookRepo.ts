import { execFileSync } from 'node:child_process'
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

/**
 * A throwaway checkout for running the real check hooks (#955): `origin/main`, `origin/next` with one sprint commit, and
 * a branch `feat/1-x` with one change, based on `origin/next` (`sprint`) or `origin/main`. `npm` and `npx` are stubs
 * that log their arguments, `scripts/design-scan.mjs` is a stub that logs `design-scan`; the hooks' own helper script
 * (`sprint-base.mjs`) is the real one. `modeFile` writes a retired `.claude/testing-mode` (#962: no hook reads it any more).
 * `calls()` reads the log, `cleanup()` removes everything.
 */
export function hookRepo({ sprint, modeFile }: { sprint: boolean, modeFile?: string }) {
  const root = resolve(__dirname, '../..')
  const dir = mkdtempSync(join(tmpdir(), 'kando-hook-repo-'))
  const repo = join(dir, 'repo')
  const bin = join(dir, 'bin')
  const log = join(dir, 'calls.log')
  mkdirSync(join(repo, 'scripts'), { recursive: true })
  mkdirSync(join(repo, '.claude'))
  mkdirSync(join(repo, 'node_modules'))
  mkdirSync(join(repo, '.nuxt'))
  mkdirSync(bin)
  // A command named in STUB_SLOW (`|`-separated) sleeps STUB_SLOW_SECONDS (default 3) and then logs `end <command>`, with
  // the pids of the stub and its sleep in `<log>.pids`; one named in STUB_FAIL prints `stub failure: <command>` and exits 1.
  for (const tool of ['npm', 'npx']) {
    writeFileSync(join(bin, tool), [
      '#!/usr/bin/env bash',
      `cmd="${tool} $*"`,
      `echo "$cmd" >>"${log}"`,
      'case "|${STUB_SLOW:-}|" in *"|$cmd|"*)',
      '  sleep "${STUB_SLOW_SECONDS:-3}" &',
      `  echo "$$ $!" >>"${log}.pids"`,
      '  wait $!',
      `  echo "end $cmd" >>"${log}" ;;`,
      'esac',
      'case "|${STUB_FAIL:-}|" in *"|$cmd|"*) echo "stub failure: $cmd"; exit 1 ;; esac',
      '',
    ].join('\n'))
    chmodSync(join(bin, tool), 0o755)
  }
  const env = { PATH: `${bin}:${process.env.PATH}`, HOME: dir, TMPDIR: dir, GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' }
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, env, stdio: 'pipe' }).toString().trim()
  copyFileSync(join(root, 'scripts/sprint-base.mjs'), join(repo, 'scripts/sprint-base.mjs'))
  writeFileSync(join(repo, 'scripts/design-scan.mjs'), `import { appendFileSync } from 'node:fs'\nappendFileSync(${JSON.stringify(log)}, 'design-scan\\n')\n`)
  writeFileSync(join(repo, '.gitignore'), 'node_modules\n.nuxt\n.claude/testing-mode\n')
  if (modeFile !== undefined) writeFileSync(join(repo, '.claude/testing-mode'), `${modeFile}\n`)
  git('init', '-q', '-b', 'main')
  git('add', '.')
  git('commit', '-qm', 'base')
  git('update-ref', 'refs/remotes/origin/main', 'HEAD')
  git('checkout', '-qb', 'next')
  writeFileSync(join(repo, 'sprint-1.ts'), 'export {}\n')
  git('add', '.')
  git('commit', '-qm', 'sprint 1')
  git('update-ref', 'refs/remotes/origin/next', 'HEAD')
  git('checkout', '-qb', 'feat/1-x', sprint ? 'origin/next' : 'origin/main')
  writeFileSync(join(repo, 'change.ts'), 'export const x = 1\n')
  git('add', '.')
  git('commit', '-qm', 'change')
  const calls = () => {
    try {
      return readFileSync(log, 'utf8').trim().split('\n')
    } catch {
      return [] // no check ran
    }
  }
  /** The pids of every slow stub and its sleep (STUB_SLOW) */
  const slowPids = () => {
    try {
      return readFileSync(`${log}.pids`, 'utf8').trim().split(/\s+/).map(Number)
    } catch {
      return []
    }
  }
  return { root, repo, env, git, calls, slowPids, cleanup: () => rmSync(dir, { recursive: true, force: true }) }
}

/** The checks both hooks run in every tier before the unit tests. */
export const LIGHT_CHECKS = ['npm run lint:ci', 'npm run typecheck', 'npm run design:detect']
