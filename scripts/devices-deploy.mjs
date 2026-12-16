#!/usr/bin/env node
/**
 * `npm run devices:deploy` (#1308): builds Kan-do Dev (`io.github.jaylouiz.kando.dev`) from `main`, a PR head or a commit
 * and installs it on the allow-listed Boox, iPhone and iPad (`~/.config/kan-do/devices`), install only. The daily app
 * `io.github.jaylouiz.kando` is never built, installed, launched, uninstalled or cleared. Logic and safety checks:
 * `scripts/devices-deploy/core.mjs`; how-to: docs/release.md "Kan-do Dev (devices)".
 *
 *   npm run devices:deploy                          detached: returns at once with the log path (default --ref main)
 *   npm run devices:deploy -- --ref 1234            a PR head (or a sha, or origin/<branch>)
 *   npm run devices:deploy -- --platform android    one platform only
 *   npm run devices:deploy -- --launch              also start the dev app after the install
 *   npm run devices:deploy -- --foreground          in this process (output on the terminal and in the log)
 *   npm run devices:deploy -- --dry-run             the plan and the devices; builds, patches and installs nothing
 */
import { execFileSync, spawn } from 'node:child_process'
import { closeSync, cpSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { deployOnce, DevicesDeployError, parseArgs, paths, work, workerArgs } from './devices-deploy/core.mjs'
import { repoRoot } from './next-install/core.mjs'

// git runs in the main checkout: the worktree this script was started from may be removed mid-build
const repo = repoRoot(execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], {
  cwd: resolve(dirname(fileURLToPath(import.meta.url)), '..'),
  encoding: 'utf8',
}).trim())
const home = homedir()
const p = paths(home)
const androidHome = process.env.ANDROID_HOME || join(home, 'Library', 'Android', 'sdk')

/** The newest build-tools folder that has aapt2 (it reads the built APK's package). */
function findAapt2() {
  const dir = join(androidHome, 'build-tools')
  const versions = existsSync(dir) ? readdirSync(dir).filter(v => existsSync(join(dir, v, 'aapt2'))).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })) : []
  return versions.length ? join(dir, versions.at(-1), 'aapt2') : 'aapt2'
}

function read(path) {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return null
  }
}

/** Runs a child; its output goes to the log line by line and comes back as stdout. Rejects with `output` attached. */
function run(cmd, args, { cwd, env }, logLine) {
  return new Promise((done, fail) => {
    const child = spawn(cmd, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let output = ''
    const quiet = ['rev-parse', 'devices', 'list', 'read', 'dump'].includes(args[0]) || (cmd === 'xcrun' && args[1] === 'list') || cmd === 'pgrep'
    const take = (chunk, isStdout) => {
      const text = chunk.toString()
      if (isStdout) stdout += text
      output += text
      if (logLine && !quiet) for (const line of text.split('\n')) if (line.trim()) logLine(line)
    }
    child.stdout.on('data', chunk => take(chunk, true))
    child.stderr.on('data', chunk => take(chunk, false))
    child.on('error', error => fail(Object.assign(error, { output })))
    child.on('close', (code) => {
      if (code === 0) done(stdout)
      else fail(Object.assign(new Error(`${cmd} ${args[0] ?? ''} exited with ${code}`), { output }))
    })
  })
}

function makeDeps({ logPath, echo }) {
  const logLine = (line) => {
    if (echo) console.log(line)
    if (logPath) writeFileSync(logPath, `${line}\n`, { flag: 'a' })
  }
  const runLogged = (cmd, args, opts) => run(cmd, args, opts, logLine)
  return {
    home,
    repo,
    env: { ...process.env, PATH: `${join(androidHome, 'platform-tools')}:${process.env.PATH}` },
    pid: process.pid,
    logPath,
    adb: join(androidHome, 'platform-tools', 'adb'),
    aapt2: findAapt2(),
    cargo: join(home, '.cargo', 'bin', 'cargo'),
    npx: 'npx',
    exists: existsSync,
    read,
    write: (path, text) => writeFileSync(path, text),
    createExclusive: (path, text) => {
      try {
        writeFileSync(path, text, { flag: 'wx' })
        return true
      } catch {
        return false
      }
    },
    mkdir: path => mkdirSync(path, { recursive: true }),
    remove: path => rmSync(path, { recursive: true, force: true }),
    rename: renameSync,
    copyDir: (from, to) => cpSync(from, to, { recursive: true }),
    isAlive: (pid) => {
      try {
        process.kill(pid, 0)
        return true
      } catch (error) {
        return error.code === 'EPERM'
      }
    },
    // Another heavy build on the machine: xcodebuild, or a Gradle build (its wrapper; an idle daemon does not count)
    otherBuildRunning: async () => {
      if (await run('pgrep', ['-x', 'xcodebuild'], { cwd: home, env: process.env }).then(() => true, () => false)) return 'xcodebuild'
      if (await run('pgrep', ['-f', 'GradleWrapperMain'], { cwd: home, env: process.env }).then(() => true, () => false)) return 'Gradle'
      return null
    },
    sleep: ms => new Promise(done => setTimeout(done, ms)),
    log: logLine,
    notify: (title, message) => run('osascript', ['-e', 'on run argv', '-e', 'display notification (item 2 of argv) with title (item 1 of argv)', '-e', 'end run', title, message], { cwd: home, env: process.env }).catch(() => ''),
    run: runLogged,
  }
}

async function main() {
  let opts
  try {
    opts = parseArgs(process.argv.slice(2))
  } catch (error) {
    console.error(error.message)
    process.exit(2)
  }

  if (opts.dryRun) {
    try {
      await deployOnce(opts, makeDeps({ echo: true }))
    } catch (error) {
      console.error(error instanceof DevicesDeployError ? error.message : String(error))
      process.exit(1)
    }
    return
  }

  mkdirSync(p.logs, { recursive: true })
  if (opts.worker || opts.foreground) {
    const logPath = process.env.KANDO_DEVICES_LOG || join(p.logs, `${new Date().toISOString().replace(/[:.]/g, '-')}.log`)
    const result = await work(opts, makeDeps({ logPath, echo: opts.foreground }))
    if (opts.foreground) console.log(`log: ${logPath}`)
    process.exit(result === 'failed' ? 1 : 0)
  }

  // Detached: the worker outlives this process and its caller; its output goes to the log file
  const logPath = join(p.logs, `${new Date().toISOString().replace(/[:.]/g, '-')}.log`)
  const fd = openSync(logPath, 'a')
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), ...workerArgs(opts)], {
    cwd: repo,
    env: { ...process.env, KANDO_DEVICES_LOG: logPath },
    detached: true,
    stdio: ['ignore', fd, fd],
  })
  child.unref()
  closeSync(fd)
  console.log(`Kan-do Dev deploy started in the background (${opts.ref}); a notification follows. Log: ${logPath}`)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
