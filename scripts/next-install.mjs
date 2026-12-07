#!/usr/bin/env node
/**
 * `npm run next:install` (#954): builds Kan-do Next (#953) from `origin/next` and installs it as
 * `~/Applications/Kan-do Next.app`, then notifies the user "Next build N ready" with what changed and what to try.
 * An agent runs it after a merge into `next`. The logic and its safety checks: `scripts/next-install/core.mjs`.
 *
 *   npm run next:install                       detached: returns at once with the log path
 *   npm run next:install -- --foreground       in this process (output on the terminal and in the log)
 *   npm run next:install -- --dry-run          prints the plan; fetches, builds, quits and writes nothing
 *   npm run next:install -- --ref <ref>        another ref (a proof before `next` exists); default origin/next
 *
 * Never signs with a Developer ID, notarizes, tags, pushes or releases; never quits or touches the production app.
 */
import { execFileSync, spawn } from 'node:child_process'
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildOnce, NextInstallError, parseArgs, paths, repoRoot, work } from './next-install/core.mjs'

// git and gh run in the main checkout: the worktree this script was started from may be removed mid-build
const repo = repoRoot(execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], {
  cwd: resolve(dirname(fileURLToPath(import.meta.url)), '..'),
  encoding: 'utf8',
}).trim())
const home = homedir()
const p = paths(home)

function read(path) {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return null
  }
}

function makeDeps({ logPath, echo }) {
  const logLine = (line) => {
    if (echo) console.log(line)
    if (logPath) writeFileSync(logPath, `${line}\n`, { flag: 'a' })
  }
  return {
    home,
    repo,
    env: process.env,
    pid: process.pid,
    logPath,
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
    isAlive: (pid) => {
      try {
        process.kill(pid, 0)
        return true
      } catch (error) {
        return error.code === 'EPERM'
      }
    },
    sleep: ms => new Promise(done => setTimeout(done, ms)),
    log: logLine,
    notify: (title, message) => run('osascript', ['-e', 'on run argv', '-e', 'display notification (item 2 of argv) with title (item 1 of argv)', '-e', 'end run', title, message], { cwd: home, env: process.env }).catch(() => ''),
    run: (cmd, args, opts) => run(cmd, args, opts, logLine),
  }
}

/** Runs a child; its output goes to the log line by line and comes back as stdout. Rejects with `output` attached. */
function run(cmd, args, { cwd, env }, logLine) {
  return new Promise((done, fail) => {
    const child = spawn(cmd, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let output = ''
    const take = (chunk, isStdout) => {
      const text = chunk.toString()
      if (isStdout) stdout += text
      output += text
      if (logLine && !['rev-parse', 'log', 'merge-base', 'pr'].includes(args[0])) for (const line of text.split('\n')) if (line.trim()) logLine(line)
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
      await buildOnce(opts, { ...makeDeps({ echo: true }), write: () => {}, mkdir: () => {}, remove: () => {}, rename: () => {} })
    } catch (error) {
      console.error(error instanceof NextInstallError ? error.message : String(error))
      process.exit(1)
    }
    return
  }

  mkdirSync(p.logs, { recursive: true })
  if (opts.worker || opts.foreground) {
    const logPath = process.env.KANDO_NEXT_LOG || join(p.logs, `${new Date().toISOString().replace(/[:.]/g, '-')}.log`)
    const result = await work(opts, makeDeps({ logPath, echo: opts.foreground }))
    if (opts.foreground) console.log(`log: ${logPath}`)
    process.exit(result === 'failed' ? 1 : 0)
  }

  // Detached: the worker outlives this process and its caller; its output goes to the log file
  const logPath = join(p.logs, `${new Date().toISOString().replace(/[:.]/g, '-')}.log`)
  const fd = openSync(logPath, 'a')
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), '--worker', '--ref', opts.ref], {
    cwd: repo,
    env: { ...process.env, KANDO_NEXT_LOG: logPath },
    detached: true,
    stdio: ['ignore', fd, fd],
  })
  child.unref()
  closeSync(fd)
  console.log(`Kan-do Next build started in the background (${opts.ref}); a notification follows. Log: ${logPath}. Done when the log has a line starting \`report: \` (or the notification says the build failed).`)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
