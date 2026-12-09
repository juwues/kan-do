// @vitest-environment node
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  acquireLock, APP_BUNDLE, MAX_LOCK_AGE_MS, repoRoot, BUILD_ARGS, buildEnv, buildOnce, checkInstall, firstErrorLine, NEXT_IDENTIFIER, notification,
  noteTitle, NPM_FALLBACK_VERSION, parseArgs, parseState, paths, pinnedNpm, prsFromLog, prTries, report, tryLines, trySteps, work,
} from '../../scripts/next-install/core.mjs'

const HOME = '/Users/tester'
const P = paths(HOME)
const SHA = 'a'.repeat(40)
const OLD = 'b'.repeat(40)

describe('pinnedNpm', () => {
  it('names the npm the built ref pins, else the repo\'s current pin', () => {
    expect(pinnedNpm('{"packageManager":"npm@11.7.0"}')).toBe('npm@11.7.0')
    expect(pinnedNpm('{"packageManager":"npm@11.19.0+sha512.abc"}')).toBe('npm@11.19.0')
    expect(pinnedNpm('{"packageManager":"npm@11.20.0-rc.1+sha512.abc"}')).toBe('npm@11.20.0-rc.1')
    for (const text of [null, '{}', 'not json', '{"packageManager":"pnpm@9.0.0"}']) expect(pinnedNpm(text)).toBe(`npm@${NPM_FALLBACK_VERSION}`)
  })

  it('keeps the fallback in step with the pin of this repo (#1041: the machine npm 11.6 rejects the lock the pinned npm wrote)', () => {
    const { packageManager } = JSON.parse(readFileSync('package.json', 'utf8'))
    // on a failure: bump NPM_FALLBACK_VERSION in scripts/next-install/core.mjs together with `packageManager`
    expect(packageManager).toBe(`npm@${NPM_FALLBACK_VERSION}`)
  })
})

describe('parseArgs', () => {
  it('defaults to a detached build of origin/next', () => {
    expect(parseArgs([])).toEqual({ foreground: false, dryRun: false, worker: false, ref: 'origin/next' })
  })

  it('reads --foreground, --dry-run and --ref in both spellings', () => {
    expect(parseArgs(['--foreground', '--ref', 'HEAD'])).toMatchObject({ foreground: true, ref: 'HEAD' })
    expect(parseArgs(['--dry-run', '--ref=feat/x'])).toMatchObject({ dryRun: true, ref: 'feat/x' })
  })

  it('refuses an unknown flag and a --ref without a value', () => {
    expect(() => parseArgs(['--sign'])).toThrow(/unknown argument/)
    expect(() => parseArgs(['--ref'])).toThrow(/needs a ref/)
    expect(() => parseArgs(['--ref', '--foreground'])).toThrow(/needs a ref/)
  })
})

describe('repoRoot', () => {
  it('is the main checkout, never the worktree that started the command (cleanup may remove that one mid-build)', () => {
    expect(repoRoot('/Users/me/dev/kan-do/.git')).toBe('/Users/me/dev/kan-do')
    expect(repoRoot('/Users/me/dev/kan-do/.git/')).toBe('/Users/me/dev/kan-do')
  })
})

describe('paths and the install target', () => {
  it('installs only into ~/Applications/Kan-do Next.app and builds into its own cache', () => {
    expect(P.app).toBe(`${HOME}/Applications/${APP_BUNDLE}`)
    expect(APP_BUNDLE).toBe('Kan-do Next.app')
    expect(P.cache).toBe(`${HOME}/Library/Caches/kan-do-next`)
    expect(P.built.startsWith(P.target)).toBe(true)
  })

  it('refuses a bundle that is not Kan-do Next, or another target', () => {
    expect(() => checkInstall({ identifier: NEXT_IDENTIFIER, target: P.app, home: HOME })).not.toThrow()
    expect(() => checkInstall({ identifier: 'io.github.jaylouiz.kan-do', target: P.app, home: HOME })).toThrow(/refusing to install/)
    expect(() => checkInstall({ identifier: '', target: P.app, home: HOME })).toThrow(/refusing to install/)
    expect(() => checkInstall({ identifier: NEXT_IDENTIFIER, target: `${HOME}/Applications/kan-do.app`, home: HOME })).toThrow(/outside/)
    expect(() => checkInstall({ identifier: NEXT_IDENTIFIER, target: '/Applications/Kan-do Next.app', home: HOME })).toThrow(/outside/)
  })
})

describe('the build environment (release rules)', () => {
  it('drops the updater key, every Apple credential and every token, and sets the Next flag', () => {
    const env = buildEnv({
      PATH: '/usr/bin', HOME,
      TAURI_SIGNING_PRIVATE_KEY: 'k', TAURI_SIGNING_PRIVATE_KEY_PASSWORD: 'p',
      APPLE_SIGNING_IDENTITY: 'Developer ID Application: X', APPLE_API_KEY: 'x', APPLE_ID: 'me', APPLE_PASSWORD: 'pw', APPLE_TEAM_ID: 't',
      GH_TOKEN: 'g', NOTION_TOKEN: 'n', SOME_API_KEY: 's',
    }, P.target)
    expect(env).toEqual({ PATH: '/usr/bin', HOME, KANDO_NEXT: '1', CARGO_TARGET_DIR: P.target })
  })

  it('builds the .app with the Next overlay only (no DMG, no updater artifacts)', () => {
    expect(BUILD_ARGS).toEqual(['tauri', 'build', '--config', 'src-tauri/tauri.next.conf.json', '--bundles', 'app'])
  })
})

describe('state', () => {
  it('reads a missing, unreadable or malformed state as "no build yet"', () => {
    const empty = { build: 0, lastSha: null }
    expect(parseState(null)).toEqual(empty)
    expect(parseState('{')).toEqual(empty)
    expect(parseState('[]')).toEqual({ ...empty })
    expect(parseState('null')).toEqual(empty)
    expect(parseState(JSON.stringify({ build: -2, lastSha: 'nope' }))).toEqual(empty)
    expect(parseState(JSON.stringify({ build: 4, lastSha: SHA, lockHash: 'h' }))).toEqual({ build: 4, lastSha: SHA })
  })
})

describe('change list', () => {
  const log = [
    `${'1'.repeat(40)}\tMerge pull request #12 from juwues/feat/12-b`,
    `${'2'.repeat(40)}\tfix(board): squash title (#11)`,
    `${'3'.repeat(40)}\tchore: direct commit`,
    `${'4'.repeat(40)}\tMerge pull request #10 from juwues/feat/10-a`,
  ].join('\n')

  it('lists merge and squash PRs oldest first and skips other commits', () => {
    expect(prsFromLog(log).map(pr => pr.number)).toEqual([10, 11, 12])
    expect(prsFromLog('')).toEqual([])
  })

  it('takes the Try in Next lines of a PR body', () => {
    const body = 'Summary\n\nTry in Next: drag a card into Jetzt\n- Try in Next: open the day close\n**Try in Next:** bold one\nnot a try line'
    expect(tryLines(body)).toEqual(['drag a card into Jetzt', 'open the day close', 'bold one'])
    expect(tryLines(null)).toEqual([])
  })

  it('writes a report with each PR and its try lines, the title when there are none', () => {
    const text = report({ build: 3, sha: SHA, ref: 'origin/next', since: 'build 2', prs: [
      { number: 10, title: 'Stacks', tries: ['open a stack'] },
      { number: 11, title: 'Timer', tries: [] },
    ] })
    expect(text).toContain('# Kan-do Next build 3')
    expect(text).toContain('2 PRs since build 2')
    expect(text).toContain('## #10 Stacks\n- Try: open a stack')
    expect(text).toContain('## #11 Timer\n- Try: Timer')
  })

  it('notifies the build number, the PR count and the first titles', () => {
    const prs = ['A', 'B', 'C', 'D', 'E'].map((title, i) => ({ number: i, title, tries: [] }))
    expect(notification({ build: 7, prs })).toEqual({ title: 'Next build 7 ready', message: '5 PRs: A; B; C and 2 more' })
    expect(notification({ build: 1, prs: [] }).message).toBe('No new PR since the last build.')
  })
})

describe('firstErrorLine', () => {
  it('finds the first Cargo, npm, git or Node error line', () => {
    expect(firstErrorLine('Compiling x\nwarning: unused\nerror[E0425]: cannot find value `y`\nerror: aborting')).toBe('error[E0425]: cannot find value `y`')
    expect(firstErrorLine('npm error code ERESOLVE\nnpm error more')).toBe('npm error code ERESOLVE')
    expect(firstErrorLine("fatal: couldn't find remote ref next")).toBe("fatal: couldn't find remote ref next")
    expect(firstErrorLine('[nuxt] building\nTypeError: x is undefined')).toBe('TypeError: x is undefined')
  })

  it('falls back to the last line', () => {
    expect(firstErrorLine('one\n\ntwo\n')).toBe('two')
    expect(firstErrorLine('')).toBe('no output')
  })
})

describe('acquireLock', () => {
  const io = (holder: string | null, alive: boolean | ((pid: number) => boolean), onRead?: () => void) => {
    let file = holder
    let aside: string | null = null
    return {
      readLock: () => { const seen = file; onRead?.(); return seen },
      writeLock: (text: string) => (file === null ? ((file = text), true) : false),
      moveAside: () => { if (file === null) return null; aside = file; file = null; return aside },
      restoreAside: () => { if (file === null) file = aside; aside = null },
      dropAside: () => { aside = null },
      isAlive: (pid: number) => (typeof alive === 'function' ? alive(pid) : alive),
      replace: (text: string) => { file = text },
      get file() { return file },
    }
  }

  const NOW = 1_800_000_000_000

  it('takes a free lock and stamps it with its start time', () => {
    const lock = io(null, false)
    expect(acquireLock(42, lock, NOW)).toBe('acquired')
    expect(lock.file).toBe(`42 ${NOW}`)
  })

  it('stays away from a live build', () => {
    const lock = io(`7 ${NOW - 60_000}`, true)
    expect(acquireLock(42, lock, NOW)).toBe('busy')
    expect(lock.file).toBe(`7 ${NOW - 60_000}`)
    expect(acquireLock(42, io('7', true), NOW)).toBe('busy') // a lock without a time: the PID alone decides
  })

  it('takes over a lock older than any build, even when its PID now belongs to another process (reboot, PID reuse)', () => {
    const lock = io(`7 ${NOW - MAX_LOCK_AGE_MS - 1}`, true)
    expect(acquireLock(42, lock, NOW)).toBe('acquired')
    expect(lock.file).toBe(`42 ${NOW}`)
  })

  it('never removes a live lock that replaced the stale one between the read and the takeover', () => {
    // B reads the crashed build's PID 7; before B takes over, A has already taken the lock (PID 8, alive)
    const lock: ReturnType<typeof io> = io('7', pid => pid === 8, () => lock.replace(`8 ${NOW}`))
    expect(acquireLock(42, lock, NOW)).toBe('busy')
    expect(lock.file).toBe(`8 ${NOW}`)
  })

  it('takes over a stale or unreadable lock', () => {
    const stale = io(`7 ${NOW}`, false)
    expect(acquireLock(42, stale, NOW)).toBe('acquired')
    expect(stale.file).toBe(`42 ${NOW}`)
    const garbage = io('not a pid', true)
    expect(acquireLock(42, garbage, NOW)).toBe('acquired')
  })
})

/** An in-memory machine: files, a scripted `run`, and every call in order. */
function machine(over: { files?: Record<string, string>, fail?: (cmd: string, args: string[]) => string | null, identifier?: string, running?: number } = {}) {
  const files: Record<string, string> = { ...over.files }
  const calls: string[] = []
  const notes: string[] = []
  let running = over.running ?? 0
  const deps = {
    home: HOME,
    repo: '/repo',
    env: { PATH: '/usr/bin', TAURI_SIGNING_PRIVATE_KEY: 'k' } as Record<string, string>,
    pid: 100,
    logPath: '/tmp/log',
    cargo: 'cargo',
    npx: 'npx',
    exists: (path: string) => path in files || Object.keys(files).some(f => f.startsWith(`${path}/`)),
    read: (path: string) => files[path] ?? null,
    write: (path: string, text: string) => { files[path] = text },
    createExclusive: (path: string, text: string) => (path in files ? false : ((files[path] = text), true)),
    mkdir: () => {},
    remove: (path: string) => { for (const f of Object.keys(files)) if (f === path || f.startsWith(`${path}/`)) Reflect.deleteProperty(files, f) },
    rename: (a: string, b: string) => {
      calls.push(`rename ${a.replace(HOME, '~')} -> ${b.replace(HOME, '~')}`)
      for (const f of Object.keys(files)) if (f === a || f.startsWith(`${a}/`)) { files[b + f.slice(a.length)] = files[f]!; Reflect.deleteProperty(files, f) }
    },
    isAlive: () => false,
    sleep: async () => {},
    log: () => {},
    notify: async (title: string, message: string) => { notes.push(`${title} | ${message}`) },
    run: async (cmd: string, args: string[], opts: { env: Record<string, string> }) => {
      calls.push(`${cmd} ${args.join(' ')}`)
      const failure = over.fail?.(cmd, args)
      if (failure) throw Object.assign(new Error(`${cmd} failed`), { output: failure })
      if (cmd === 'git' && args[0] === 'rev-parse') return `${SHA}\n`
      if (cmd === 'git' && args[0] === 'log') return `${'1'.repeat(40)}\tMerge pull request #12 from x/y\n`
      if (cmd === 'gh') return JSON.stringify({ title: 'Stacks', body: 'Try in Next: open a stack' })
      if (cmd === 'cargo') {
        expect(opts.env.TAURI_SIGNING_PRIVATE_KEY).toBeUndefined()
        expect(opts.env.KANDO_NEXT).toBe('1')
        files[`${P.built}/Contents/Info.plist`] = 'plist'
      }
      if (cmd === 'plutil') return `${over.identifier ?? NEXT_IDENTIFIER}\n`
      if (cmd === 'lsappinfo') return running > 0 ? `"Kan-do Next" ASN:0x0-0x1:\n` : ''
      if (cmd === 'osascript') running = 0
      if (cmd === 'ditto') files[`${args[1]}/Contents/Info.plist`] = 'new'
      return ''
    },
  }
  return { deps, files, calls, notes }
}

describe('buildOnce', () => {
  it('builds, checks, quits Kan-do Next, replaces the app atomically, then records build 1 and notifies', async () => {
    const m = machine({ files: { [`${P.app}/Contents/Info.plist`]: 'old' }, running: 1 })
    const result = await buildOnce(parseArgs([]), m.deps)
    expect(result).toMatchObject({ build: 1, sha: SHA })
    const order = m.calls.filter(c => /^(git fetch|git worktree|npx|cargo|plutil|osascript|ditto|rename)/.test(c))
    expect(order).toEqual([
      'git fetch origin next main',
      'git worktree prune',
      `git worktree add --detach ${P.worktree} ${SHA}`,
      `npx --yes npm@${NPM_FALLBACK_VERSION} ci --no-audit --no-fund`,
      `cargo ${BUILD_ARGS.join(' ')}`,
      `plutil -extract CFBundleIdentifier raw ${P.built}/Contents/Info.plist`,
      `osascript -e tell application id "${NEXT_IDENTIFIER}" to quit`,
      `ditto ${P.built} ${P.app}.new`,
      'rename ~/Applications/Kan-do Next.app -> ~/Applications/Kan-do Next.app.old',
      'rename ~/Applications/Kan-do Next.app.new -> ~/Applications/Kan-do Next.app',
    ])
    expect(m.files[`${P.app}/Contents/Info.plist`]).toBe('new')
    expect(m.files[`${P.app}.old/Contents/Info.plist`]).toBeUndefined()
    expect(parseState(m.files[P.state]!)).toMatchObject({ build: 1, lastSha: SHA })
    expect(m.files[P.deps]).toBeDefined()
    expect(m.files[`${P.builds}/1.md`]).toContain('- Try: open a stack')
    expect(m.notes).toEqual(['Next build 1 ready | 1 PR: Stacks'])
    // the first build compares against main
    expect(m.calls).toContain(`git log --first-parent --format=%H%x09%s origin/main..${SHA}`)
  })

  it('never quits an app that does not run, and never names another bundle id', async () => {
    const m = machine()
    await buildOnce(parseArgs([]), m.deps)
    expect(m.calls.some(c => c.startsWith('osascript'))).toBe(false)
    for (const call of m.calls.filter(c => c.startsWith('lsappinfo'))) expect(call).toBe(`lsappinfo find bundleid=${NEXT_IDENTIFIER}`)
  })

  it('counts up from the last build and lists only what came since, skipping npm ci for an unchanged lockfile', async () => {
    const lock = 'lockfile'
    const { sha256 } = await import('../../scripts/next-install/core.mjs')
    const m = machine({ files: {
      [P.state]: JSON.stringify({ build: 4, lastSha: OLD }),
      [P.deps]: sha256(lock),
      [`${P.worktree}/package-lock.json`]: lock,
      [`${P.worktree}/node_modules/.package-lock.json`]: '{}',
    } })
    const result = await buildOnce(parseArgs([]), m.deps)
    expect(result).toMatchObject({ build: 5 })
    expect(m.calls).toContain(`git checkout --detach --force ${SHA}`)
    expect(m.calls.some(c => c.includes(' ci --no-audit'))).toBe(false)
    expect(m.calls).toContain(`git log --first-parent --format=%H%x09%s ${OLD}..${SHA}`)
    expect(m.notes[0]).toMatch(/^Next build 5 ready/)
  })

  it('records the lockfile node_modules was installed from as soon as npm ci succeeds, even when the build then fails', async () => {
    const { sha256 } = await import('../../scripts/next-install/core.mjs')
    // build N+1 installs lock L2 and fails in cargo; a later build back on L1 must run npm ci again
    const m = machine({
      files: { [P.deps]: sha256('L1'), [`${P.worktree}/package-lock.json`]: 'L2', [`${P.worktree}/node_modules/x`]: '1' },
      fail: cmd => (cmd === 'cargo' ? 'error: aborting' : null),
    })
    await expect(buildOnce(parseArgs([]), m.deps)).rejects.toThrow()
    expect(m.files[P.deps]?.trim()).toBe(sha256('L2'))
    m.files[`${P.worktree}/package-lock.json`] = 'L1'
    m.calls.length = 0
    await expect(buildOnce(parseArgs([]), m.deps)).rejects.toThrow()
    expect(m.calls).toContain(`npx --yes npm@${NPM_FALLBACK_VERSION} ci --no-audit --no-fund`)
    expect(m.files[P.deps]?.trim()).toBe(sha256('L1'))
  })

  it('installs with the npm the built ref pins, never the machine npm (#1041)', async () => {
    const m = machine({ files: { [`${P.worktree}/package.json`]: '{"packageManager":"npm@11.7.0"}' } })
    await buildOnce(parseArgs([]), m.deps)
    expect(m.calls).toContain('npx --yes npm@11.7.0 ci --no-audit --no-fund')
    expect(m.calls.some(c => c.startsWith('npm '))).toBe(false)
  })

  it('a failed npm ci leaves no stamp, so the next run installs again', async () => {
    const { sha256 } = await import('../../scripts/next-install/core.mjs')
    const m = machine({ files: { [P.deps]: sha256('L1'), [`${P.worktree}/package-lock.json`]: 'L2', [`${P.worktree}/node_modules/x`]: '1' }, fail: cmd => (cmd === 'npx' ? 'npm error code E404' : null) })
    await expect(buildOnce(parseArgs([]), m.deps)).rejects.toThrow()
    expect(m.files[P.deps]).toBeUndefined()
  })

  it('prunes a registered worktree whose folder is gone before adding it again', async () => {
    const m = machine()
    await buildOnce(parseArgs([]), m.deps)
    const prune = m.calls.indexOf('git worktree prune')
    expect(prune).toBeGreaterThanOrEqual(0)
    expect(prune).toBeLessThan(m.calls.findIndex(c => c.startsWith('git worktree add')))
  })

  it('falls back to main..next when the last build is no longer an ancestor (next was reset)', async () => {
    const m = machine({ files: { [P.state]: JSON.stringify({ build: 2, lastSha: OLD }) }, fail: (cmd, args) => (args[0] === 'merge-base' ? 'not ancestor' : null) })
    await buildOnce(parseArgs([]), m.deps)
    expect(m.calls).toContain(`git log --first-parent --format=%H%x09%s origin/main..${SHA}`)
  })

  it('aborts before quitting or replacing when the built bundle is not Kan-do Next', async () => {
    const m = machine({ identifier: 'io.github.jaylouiz.kan-do', running: 1, files: { [`${P.app}/Contents/Info.plist`]: 'old' } })
    await expect(buildOnce(parseArgs([]), m.deps)).rejects.toThrow(/refusing to install/)
    expect(m.calls.some(c => /^(osascript|ditto|rename)/.test(c))).toBe(false)
    expect(m.files[`${P.app}/Contents/Info.plist`]).toBe('old')
    expect(m.files[P.state]).toBeUndefined()
  })

  it('a missing ref ends with a clear error and no state change', async () => {
    const m = machine({ fail: (cmd, args) => (args[0] === 'rev-parse' ? 'fatal: Needed a single revision' : null) })
    await expect(buildOnce(parseArgs(['--ref', 'origin/next']), m.deps)).rejects.toThrow(/origin\/next does not exist/)
    expect(m.files[P.state]).toBeUndefined()
  })

  it('a failed copy keeps the old app and removes the half copy', async () => {
    const m = machine({ files: { [`${P.app}/Contents/Info.plist`]: 'old' }, fail: cmd => (cmd === 'ditto' ? 'ditto: No space left on device' : null) })
    await expect(buildOnce(parseArgs([]), m.deps)).rejects.toThrow()
    expect(m.files[`${P.app}/Contents/Info.plist`]).toBe('old')
    expect(Object.keys(m.files).some(f => f.startsWith(`${P.app}.new`))).toBe(false)
    expect(m.files[P.state]).toBeUndefined()
  })

  it('puts the old app back when the new one cannot be moved into place', async () => {
    const m = machine({ files: { [`${P.app}/Contents/Info.plist`]: 'old' } })
    const rename = m.deps.rename
    m.deps.rename = (a: string, b: string) => {
      if (a === `${P.app}.new`) throw new Error('EPERM')
      rename(a, b)
    }
    await expect(buildOnce(parseArgs([]), m.deps)).rejects.toThrow('EPERM')
    expect(m.files[`${P.app}/Contents/Info.plist`]).toBe('old')
    expect(m.files[P.state]).toBeUndefined()
  })

  it('--dry-run fetches, builds, quits and writes nothing', async () => {
    const m = machine({ running: 1 })
    const before = { ...m.files }
    const result = await buildOnce(parseArgs(['--dry-run', '--ref', 'HEAD']), m.deps)
    expect(result).toMatchObject({ dryRun: true })
    expect(m.calls.every(c => /^git (rev-parse|log|merge-base)|^gh pr view/.test(c))).toBe(true)
    expect(m.files).toEqual(before)
  })

  it('a local ref is built without a fetch', async () => {
    const m = machine()
    await buildOnce(parseArgs(['--ref', 'HEAD']), m.deps)
    expect(m.calls.some(c => c.startsWith('git fetch'))).toBe(false)
  })
})

describe('work (the background worker)', () => {
  it('a failed build notifies its first error line, keeps the app and the state, and frees the lock', async () => {
    const m = machine({
      files: { [P.state]: JSON.stringify({ build: 3, lastSha: OLD }), [`${P.app}/Contents/Info.plist`]: 'old' },
      fail: cmd => (cmd === 'cargo' ? 'Compiling app\nerror[E0308]: mismatched types\nerror: aborting' : null),
    })
    expect(await work(parseArgs([]), m.deps)).toBe('failed')
    expect(m.notes).toEqual(['Next build failed | error[E0308]: mismatched types (log: /tmp/log)'])
    expect(parseState(m.files[P.state]!)).toMatchObject({ build: 3, lastSha: OLD })
    expect(m.files[`${P.app}/Contents/Info.plist`]).toBe('old')
    expect(m.files[P.lock]).toBeUndefined()
  })

  it('a call during a running build queues one rebuild and does not build', async () => {
    const m = machine({ files: { [P.lock]: '7' } })
    m.deps.isAlive = () => true
    expect(await work(parseArgs([]), m.deps)).toBe('queued')
    expect(await work(parseArgs([]), m.deps)).toBe('queued') // a third call adds nothing: still one flag
    expect(m.files[P.pending]).toBeDefined()
    expect(m.calls.some(c => c.startsWith('cargo'))).toBe(false)
    expect(m.files[P.lock]).toBe('7')
  })

  it('the running build builds once more when a rebuild was queued during it', async () => {
    const m = machine()
    let builds = 0
    const run = m.deps.run
    m.deps.run = async (cmd, args, opts) => {
      if (cmd === 'cargo' && ++builds === 1) m.files[P.pending] = 'queued'
      return run(cmd, args, opts)
    }
    expect(await work(parseArgs([]), m.deps)).toBe('built')
    expect(builds).toBe(2)
    expect(parseState(m.files[P.state]!).build).toBe(2)
    expect(m.files[P.pending]).toBeUndefined()
    expect(m.files[P.lock]).toBeUndefined()
  })

  it('a request queued after the last pending check but before the unlock is still built', async () => {
    const m = machine()
    let builds = 0
    let checks = 0
    const exists = m.deps.exists
    m.deps.exists = (path: string) => {
      // the worker's last look at the flag says "none"; the caller writes it right after, before the lock is gone
      if (path === P.pending && builds === 1 && ++checks === 1) { const seen = exists(path); m.files[P.pending] = 'late'; return seen }
      return exists(path)
    }
    const run = m.deps.run
    m.deps.run = async (cmd, args, opts) => { if (cmd === 'cargo') builds++; return run(cmd, args, opts) }
    expect(await work(parseArgs([]), m.deps)).toBe('built')
    expect(builds).toBe(2)
    expect(m.files[P.pending]).toBeUndefined()
    expect(m.files[P.lock]).toBeUndefined()
  })

  it('reports the outcome of the last pass: a failed build followed by a good queued one is built', async () => {
    const m = machine()
    let builds = 0
    const run = m.deps.run
    m.deps.run = async (cmd, args, opts) => {
      if (cmd === 'cargo' && ++builds === 1) {
        m.files[P.pending] = 'queued'
        throw Object.assign(new Error('cargo failed'), { output: 'error: aborting' })
      }
      return run(cmd, args, opts)
    }
    expect(await work(parseArgs([]), m.deps)).toBe('built')
    expect(m.notes.map(n => n.split(' |')[0])).toEqual(['Next build failed', 'Next build 1 ready'])
  })

  it('takes over the lock of a build that died', async () => {
    const m = machine({ files: { [P.lock]: '7' } })
    expect(await work(parseArgs([]), m.deps)).toBe('built')
    expect(m.notes[0]).toMatch(/^Next build 1 ready/)
  })
})

describe('the build info of "Neu in diesem Build" (#1037)', () => {
  const sprintBody = ['## Summary', 'x', '', '## Try this', '', '1. Connect a Notion database that uses sub-items (a page with a few). After the sync the card says so.',
    '2. Open the parent, tab **Teilaufgaben**: the question names the cards.', '3. Tick a row', '4. A fourth step', '', '## Review', '- 3. not a step'].join('\n')

  it('reads at most three Try this steps, each cut to its first sentence; Try in Next lines win', () => {
    expect(trySteps(sprintBody)).toEqual(['Connect a Notion database that uses sub-items (a page with a few).', 'Open the parent, tab Teilaufgaben: the question names the cards.', 'Tick a row'])
    expect(trySteps('no section')).toEqual([])
    expect(trySteps('## Try this\n1. Pick a scenario, e.g. Notion (Stub). Then drag a card.')).toEqual(['Pick a scenario, e.g. Notion (Stub).'])
    expect(trySteps(null)).toEqual([])
    expect(prTries(`Try in Next: open a stack\n${sprintBody}`)).toEqual(['open a stack'])
    expect(prTries(sprintBody)).toHaveLength(3)
  })

  it('turns a PR title into a note: no conventional prefix, no trailing PR number', () => {
    expect(noteTitle('feat(subtasks): Notion sub-items as the checklist of their parent (#949) (#1022)')).toBe('Notion sub-items as the checklist of their parent (#949)')
    expect(noteTitle('fix: the countdown is quiet')).toBe('the countdown is quiet')
    expect(noteTitle('Stacks')).toBe('Stacks')
    expect(noteTitle('Notion: sub-items on the card')).toBe('Notion: sub-items on the card')
    expect(noteTitle('polish(board): quieter card shadow (#424)')).toBe('quieter card shadow')
  })

  it('is written before the build and handed to it; it lists every PR since main, asking gh once per PR', async () => {
    const m = machine({ files: { [P.state]: JSON.stringify({ build: 4, lastSha: OLD }) } })
    const run = m.deps.run
    let infoAtBuild: string | undefined
    m.deps.run = async (cmd: string, args: string[], opts: { env: Record<string, string> }) => {
      if (cmd === 'cargo') {
        infoAtBuild = m.files[P.buildInfo]
        expect(opts.env.KANDO_NEXT_BUILD_INFO).toBe(P.buildInfo)
      }
      if (cmd === 'git' && args[0] === 'log') {
        m.calls.push(`git ${args.join(' ')}`)
        return args.at(-1) === `origin/main..${SHA}`
          ? `${'2'.repeat(40)}\tfeat(x): newer (#13)\n${'1'.repeat(40)}\tMerge pull request #12 from x/y\n`
          : `${'2'.repeat(40)}\tfeat(x): newer (#13)\n`
      }
      return run(cmd, args, opts)
    }
    ;(m.deps as typeof m.deps & { now?: () => Date }).now = () => new Date('2026-12-03T12:00:00.000Z')
    await buildOnce(parseArgs([]), m.deps)
    const info = JSON.parse(infoAtBuild!)
    expect(info).toMatchObject({ build: 5, sha: SHA, ref: 'origin/next', builtAt: '2026-12-03T12:00:00.000Z' })
    expect(info.prs).toEqual([
      { number: 12, title: 'Stacks', tries: ['open a stack'] },
      { number: 13, title: 'Stacks', tries: ['open a stack'] },
    ])
    expect(m.calls.filter(call => call.startsWith('gh pr view'))).toEqual(['gh pr view 13 --json title,body', 'gh pr view 12 --json title,body'])
  })

  it('falls back to the commit subject without gh, and names the file in the dry-run plan', async () => {
    const m = machine({ fail: cmd => (cmd === 'gh' ? 'gh: not found' : null) })
    await buildOnce(parseArgs([]), m.deps)
    expect(JSON.parse(m.files[P.buildInfo]!).prs).toEqual([{ number: 12, title: 'Merge pull request #12 from x/y', tries: [] }])
    const dry = await buildOnce(parseArgs(['--dry-run']), machine().deps) as { plan: string[] }
    expect(dry.plan.some(line => line.startsWith(`build info: ${P.buildInfo}`))).toBe(true)
  })
})
