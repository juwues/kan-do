#!/usr/bin/env node
/**
 * `npm run test:e2e:linux -- [--no-pull] <specs and Playwright args>`: E2E specs in Linux Chromium before merge (#1242).
 *
 * Specs that pass on macOS went red on main's CI (Linux, the Playwright image): fonts re-wrap text during a glide, a
 * classic scroll bar takes width, real-time samplers race. This runs the same specs in the CI image, against the
 * production build served on the Mac, so such a red shows before the merge. The pre-merge gate runs it for the selected
 * specs on `linux.specs` of `.claude/hooks/e2e-gate.json` (`.claude/hooks/e2e-before-merge.sh`, phase 2).
 *
 * Steps:
 * 0. Colima profile (#1281): the run uses its own colima profile `kando-e2e` (`E2E_LINUX_PROFILE`; `default` = the
 *    owner's default VM, the behaviour of #1242), reached through `DOCKER_HOST=unix://$HOME/.colima/<profile>/docker.sock`
 *    for every docker call, never `docker context use`. The default VM is not used because `colima start` also boots
 *    every container of it with restart policy `unless-stopped` (the owner's own services, #1242 D4); the dedicated one
 *    has none, so the gate can start and stop it itself. `--docker-host` prints that socket and exits, `--stop-vm`
 *    stops the dedicated VM when no Linux run uses it (both for the gate's hook, which kills a run on its budget).
 * 1. Preflight (`preflight`): the checkout must sit under `$HOME` (colima shares only that into its VM); `docker` must
 *    exist; a stopped VM is started (`colima start --profile kando-e2e --cpus 2 --memory 4 --disk 20 --activate=false`:
 *    modest, and the active docker context stays) and stopped again at the end when this run started it and no other
 *    Linux run uses it, unless `--no-start`; the image `mcr.microsoft.com/playwright:v<installed @playwright/test>-noble`
 *    (the tag CI uses) is pulled when missing (3.6 GB, once per Playwright version), unless `--no-pull`. Any check
 *    failing (no colima, the VM or the pull fails) exits `UNAVAILABLE_EXIT` (69, EX_UNAVAILABLE) and runs nothing; the
 *    gate then skips its Linux phase with a notice.
 * 2. Machine slot: outside the gate the run registers like `npm run test:e2e` (`acquire` of `scripts/e2e-run.mjs`, #1240;
 *    busy: exit 75). `E2E_SLOT_HOLDER=gate` and `CI` skip it.
 * 3. Server: `BASE_URL` given -> that server (its port must be on the Mac); else `scripts/e2e-server.mjs` builds and serves
 *    on `PORT` (default: a free one from `.claude/hooks/e2e-port.sh`) and is stopped at the end.
 * 4. `docker run --rm --ipc=host` (as CI) with the checkout mounted at its own path, `CI=1` (CI's retries and workers),
 *    `PORT=<port>-linux` (artifacts in `test-results/<port>-linux`, `playwright-report/<port>-linux`, never the macOS
 *    run's). Inside, this script runs again as `--forward <port>`: it forwards `localhost:<port>` to the Mac
 *    (`host.docker.internal`) and runs Playwright against `http://localhost:<port>`, since `host.docker.internal` is no
 *    secure context (the clipboard spec fails there; CI serves `localhost`).
 * `E2E_LINUX_CPUS=1` limits the container's CPUs (`--cpus`), which exposes CI's races.
 * The macOS `node_modules` are used as they are (Playwright is plain JS; the browsers come from the image).
 * Exit code: Playwright's (docker's own 125 too); 69 only from the preflight (no runtime); 75 slot busy.
 */
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createConnection, createServer } from 'node:net'
import { homedir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { acquire, BUSY_EXIT, commonDir, deregister, procStart, SLOT_WAIT_SECONDS } from './e2e-run.mjs'
import { RELEASE_LOAD_LIMIT } from './release/e2e.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
/** EX_UNAVAILABLE: no container runtime, VM or image; nothing ran. The gate reads it as "skip the Linux phase". */
export const UNAVAILABLE_EXIT = 69
/** `docker run` itself failed (daemon gone, bad flag): the container never ran the specs. */
const DOCKER_ERROR_EXIT = 125
const CONTAINER_HOST = 'host.docker.internal'
/** Environment a spec run reads, passed into the container when set. */
const PASS_ENV = ['MOTION_GUARD_THROTTLE', 'E2E_NOTION_STUB']

/** The CI image of a Playwright version (ci.yml `container.image`). */
export const imageTag = version => `mcr.microsoft.com/playwright:v${version}-noble`

/** The installed `@playwright/test` version: its node_modules are what runs in the container. */
export function installedPlaywright(root = ROOT) {
  return JSON.parse(readFileSync(join(root, 'node_modules/@playwright/test/package.json'), 'utf8')).version
}

const OWN_FLAGS = ['--no-pull', '--no-start']

/** The colima profile only the Linux runner uses (#1281). */
export const DEDICATED_PROFILE = 'kando-e2e'
/** The dedicated VM's size: modest, it competes with the macOS run and other workers. */
export const VM_SIZE = { cpus: 2, memory: 4, disk: 20 }

/** The profile of a run: `E2E_LINUX_PROFILE` (a colima profile name), else the dedicated one; `default` is the owner's VM. */
export function profileName(env = {}) {
  const name = (env.E2E_LINUX_PROFILE ?? '').trim()
  return /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(name) ? name : DEDICATED_PROFILE
}

/** The docker socket of a profile as `DOCKER_HOST`; empty for `default` (the docker CLI's own, unchanged). */
export const dockerHost = (profile, home) => (profile === 'default' ? '' : `unix://${home.replace(/\/+$/, '')}/.colima/${profile}/docker.sock`)

/** `colima start` arguments: a named profile gets its size and never becomes the active docker context. */
export const colimaStartArgs = profile => (profile === 'default'
  ? ['start']
  : ['start', '--profile', profile, '--cpus', String(VM_SIZE.cpus), '--memory', String(VM_SIZE.memory), '--disk', String(VM_SIZE.disk), '--activate=false'])

/** `colima stop` arguments: only the profile of this run. */
export const colimaStopArgs = profile => (profile === 'default' ? ['stop'] : ['stop', '--profile', profile])

/** `--no-pull` and `--no-start` are the runner's own flags (the gate passes both); everything else goes to Playwright. */
export function parseArgs(argv) {
  return { noPull: argv.includes('--no-pull'), noStart: argv.includes('--no-start'), playwright: argv.filter(arg => !OWN_FLAGS.includes(arg)) }
}

/**
 * Checks and prepares the runtime. `run(cmd, args)` runs a command and returns `{ ok, out }` (`ok` false also when the
 * command does not exist); a test passes a fake. The docker commands reach the profile's daemon through `DOCKER_HOST`,
 * which the caller sets; `profile` names the colima VM to start.
 * @param {{ root: string, home: string, image: string, noPull: boolean, noStart: boolean, profile?: string, run: (cmd: string, args: string[]) => { ok: boolean, out?: string }, log?: (line: string) => void }} o
 * @returns {{ ok: true, started: boolean, pulled: boolean } | { ok: false, reason: string, started?: boolean }} `started` also on a refusal after the VM was started here (the caller stops it again)
 */
export function preflight({ root, home, image, noPull, noStart, profile = 'default', run, log = () => {} }) {
  if (!(root + sep).startsWith(home.replace(/\/+$/, '') + sep)) {
    return { ok: false, reason: `the checkout ${root} is not under ${home}: colima shares only the home folder with its VM` }
  }
  if (!run('docker', ['--version']).ok) return { ok: false, reason: 'no docker CLI (brew install docker colima)' }
  let started = false
  if (!run('docker', ['info']).ok) {
    if (!run('colima', ['version']).ok) return { ok: false, reason: 'the docker daemon does not answer and colima is not installed' }
    const label = profile === 'default' ? 'colima' : `colima profile ${profile}`
    const start = ['colima', ...colimaStartArgs(profile)].join(' ')
    if (noStart) return { ok: false, reason: `${label} is stopped (\`${start}\`, then retry, runs it)` }
    log(`e2e-linux: starting ${label}; this run stops it again at the end`)
    started = true // also when the start fails: a VM can boot and then fail its provisioning
    if (!run('colima', colimaStartArgs(profile)).ok) return { ok: false, reason: '`colima start` failed', started }
    if (!run('docker', ['info']).ok) return { ok: false, reason: 'the docker daemon does not answer after `colima start`', started }
  }
  let pulled = false
  if (!run('docker', ['image', 'inspect', image]).ok) {
    if (noPull) return { ok: false, reason: `the image ${image} is not pulled (npm run test:e2e:linux -- <spec> pulls it, about 3.6 GB)`, started }
    log(`e2e-linux: pulling ${image} (about 3.6 GB, once per Playwright version)`)
    if (!run('docker', ['pull', image]).ok) return { ok: false, reason: `docker pull ${image} failed`, started }
    pulled = true
  }
  return { ok: true, started, pulled }
}

/** Container name of a run on a port: a stop signal removes exactly this container. */
export const containerName = port => `kando-e2e-linux-${port}`

/**
 * The `docker run` arguments of a run.
 * @param {{ root: string, image: string, port: number | string, playwright: string[], env?: Record<string, string | undefined> }} o
 */
export function dockerArgs({ root, image, port, playwright, env = {} }) {
  const passed = PASS_ENV.filter(name => env[name] !== undefined && env[name] !== '').flatMap(name => ['-e', `${name}=${env[name]}`])
  const cpus = /^\d+(\.\d+)?$/.test(env.E2E_LINUX_CPUS ?? '') ? ['--cpus', env.E2E_LINUX_CPUS] : []
  return [
    'run', '--rm', '--ipc=host', '--name', containerName(port), ...cpus,
    '-v', `${root}:${root}`, '-w', root,
    '-e', 'CI=1', '-e', `BASE_URL=http://localhost:${port}`, '-e', `PORT=${port}-linux`, ...passed,
    image, 'node', join(root, 'scripts/e2e-linux.mjs'), '--forward', String(port), '--', ...playwright,
  ]
}

/**
 * The exit code the runner reports for docker's. Only the preflight reports `UNAVAILABLE_EXIT` (the gate's skip); once it
 * passed, every exit is the run's own, docker's error 125 too (a name conflict, a failed create), and a 69 from inside
 * the container becomes 1 (#1282 review).
 */
export const runnerExit = code => (code === UNAVAILABLE_EXIT ? 1 : code)

/**
 * Stops the VM this run started, unless another Linux run's container still uses it.
 * @param {(cmd: string, args: string[]) => { ok: boolean, out?: string }} run
 * @param {(line: string) => void} [log]
 * @param {string} [profile] the colima profile this run started
 * @param {boolean} [unreachableIsIdle] a docker daemon that does not answer counts as no other run (a VM killed
 *   mid-start has no socket yet); only a daemon that lists a Linux container keeps the VM up
 * @returns {boolean} whether it stopped the VM
 */
export function stopColima(run, log = () => {}, profile = 'default', unreachableIsIdle = false) {
  const others = run('docker', ['ps', '-q', '--filter', `name=${containerName('')}`])
  if ((!others.ok && !unreachableIsIdle) || (others.out ?? '').trim() !== '') {
    log('e2e-linux: colima stays running (another Linux run uses it, or docker did not answer)')
    return false
  }
  log('e2e-linux: stopping colima (this run started it)')
  return run('colima', colimaStopArgs(profile)).ok
}

/** The port of a `BASE_URL` on this Mac, or null when it names another host or no port. */
export function localPort(baseUrl) {
  try {
    const url = new URL(baseUrl)
    if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) return null
    return url.port || (url.protocol === 'https:' ? '443' : '80')
  } catch {
    return null
  }
}

/** `run` for `preflight`: the command's stdout, `ok` false on a non-zero exit or a missing command. Pull and start print live. */
function runCommand(cmd, args) {
  const live = (cmd === 'docker' && args[0] === 'pull') || (cmd === 'colima' && args[0] === 'start')
  const result = spawnSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', live ? 'inherit' : 'pipe', live ? 'inherit' : 'pipe'] })
  return { ok: !result.error && result.status === 0, out: result.stdout ?? '' }
}

const sleep = ms => new Promise(done => setTimeout(done, ms))

/** Waits until `url` answers (any HTTP status) or `child` exits; false on exit or after `seconds`. */
async function waitForServer(url, child, seconds) {
  const end = Date.now() + seconds * 1000
  while (Date.now() < end) {
    if (child.exitCode !== null) return false
    try {
      await fetch(url, { signal: AbortSignal.timeout(5000) })
      return true
    } catch {
      await sleep(500)
    }
  }
  return false
}

/** Inside the container: forward `localhost:<port>` to the Mac, then run Playwright against it. */
async function forwardAndRun(port, playwright) {
  const server = createServer(client => {
    const upstream = createConnection(port, CONTAINER_HOST)
    client.pipe(upstream)
    upstream.pipe(client)
    upstream.on('error', () => client.destroy())
    client.on('error', () => upstream.destroy())
  })
  await new Promise((done, fail) => server.once('error', fail).listen(port, done))
  const cli = join(ROOT, 'node_modules/@playwright/test/cli.js')
  const child = spawn(process.execPath, [cli, 'test', '-c', join(ROOT, 'tests/e2e/playwright.config.ts'), ...playwright], { stdio: 'inherit' })
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal))
  child.on('exit', code => {
    server.close()
    process.exit(code ?? 1)
  })
}

/** A non-negative number from the environment, else the default. */
const envSeconds = (name, fallback) => {
  const value = Number(process.env[name])
  return process.env[name] !== undefined && process.env[name] !== '' && Number.isFinite(value) && value >= 0 ? value : fallback
}

async function main() {
  const argv = process.argv.slice(2)
  const profile = profileName(process.env)
  if ((process.env.E2E_LINUX_PROFILE ?? '').trim() && (process.env.E2E_LINUX_PROFILE ?? '').trim() !== profile) {
    console.error(`e2e-linux: E2E_LINUX_PROFILE="${process.env.E2E_LINUX_PROFILE}" is no colima profile name; using ${profile}`)
  }
  const host = dockerHost(profile, homedir())
  // Every docker call below (and the `docker run`) reaches this profile's daemon, never the default VM's (#1281).
  if (host) process.env.DOCKER_HOST = host
  if (argv[0] === '--docker-host') {
    console.log(host)
    return
  }
  if (argv[0] === '--stop-vm') {
    // The gate's safety net after it killed a run mid-start or mid-pull: the dedicated VM only, and only when idle.
    if (profile !== 'default') stopColima(runCommand, line => console.error(line), profile, true)
    return
  }
  if (argv[0] === '--forward') {
    await forwardAndRun(Number(argv[1]), argv.slice(argv[2] === '--' ? 3 : 2))
    return
  }
  const { noPull, noStart, playwright } = parseArgs(argv)
  const image = imageTag(installedPlaywright())
  const check = preflight({ root: ROOT, home: homedir(), image, noPull, noStart, profile, run: runCommand, log: line => console.error(line) })
  if (!check.ok) {
    console.error(`E2E LINUX UNAVAILABLE: ${check.reason}. Nothing ran (#1242).`)
    // A VM this run started must not stay up because the pull after it failed or was cut off (#1281 review).
    if (check.started) stopColima(runCommand, line => console.error(line), profile, profile !== 'default')
    process.exit(UNAVAILABLE_EXIT)
  }

  const common = process.env.CI || process.env.E2E_SLOT_HOLDER === 'gate' ? null : process.env.KANDO_E2E_SLOT_DIR || commonDir(ROOT)
  const pid = process.pid
  /** @type {import('node:child_process').ChildProcess | null} */
  let server = null
  /** @type {string | null} */
  let port = null
  let finished = false
  // Every way out after the preflight: the server, the slot and a VM this run started are cleaned up (#1282 review).
  const finish = code => {
    if (finished) return
    finished = true
    if (port !== null) spawnSync('docker', ['rm', '-f', containerName(port)], { stdio: 'ignore' })
    if (server && server.exitCode === null) server.kill('SIGTERM')
    if (common) deregister(common, pid)
    if (check.started) stopColima(runCommand, line => console.error(line), profile)
    process.exitCode = code
  }
  const bail = (code, message) => {
    console.error(message)
    finish(code)
    process.exit(code)
  }
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.on(signal, () => {
      const code = 128 + ({ SIGINT: 2, SIGTERM: 15, SIGHUP: 1 }[signal] ?? 1)
      finish(code)
      process.exit(code)
    })
  }

  if (common) {
    const slot = await acquire({
      common, pid, started: procStart(pid), worktree: ROOT,
      waitSeconds: envSeconds('E2E_SLOT_WAIT_SECONDS', SLOT_WAIT_SECONDS),
      loadLimit: envSeconds('E2E_SLOT_LOAD_LIMIT', RELEASE_LOAD_LIMIT),
      loadWaitSeconds: envSeconds('E2E_SLOT_LOAD_WAIT_SECONDS', 300),
      pollSeconds: envSeconds('E2E_SLOT_POLL_SECONDS', 5) || 5,
    })
    if (!slot.ok) bail(BUSY_EXIT, slot.message)
    if (slot.warning) console.error(slot.warning)
  }

  if (process.env.BASE_URL) {
    const local = localPort(process.env.BASE_URL)
    if (!local) bail(2, `e2e-linux: BASE_URL ${process.env.BASE_URL} is not a server on this Mac (localhost with a port).`)
    port = local
  } else {
    const own = /^\d+$/.test(process.env.PORT ?? '') ? process.env.PORT : execFileSync(join(ROOT, '.claude/hooks/e2e-port.sh'), { encoding: 'utf8' }).trim()
    const env = { ...process.env, PORT: own }
    delete env.BASE_URL
    server = spawn(process.execPath, [join(ROOT, 'scripts/e2e-server.mjs')], { cwd: ROOT, env, stdio: ['ignore', 'inherit', 'inherit'] })
    if (!(await waitForServer(`http://localhost:${own}/`, server, envSeconds('E2E_LINUX_SERVER_WAIT_SECONDS', 600)))) {
      bail(1, `e2e-linux: the E2E server on port ${own} did not answer; no spec ran.`)
    }
    port = own
  }

  // A container left by a killed run would make `docker run --name` fail (125); it is this port's own, so it goes.
  spawnSync('docker', ['rm', '-f', containerName(port)], { stdio: 'ignore' })
  console.error(`e2e-linux: ${image}, Playwright against the Mac's server on port ${port} (artifacts: ${port}-linux)`)
  const docker = spawn('docker', dockerArgs({ root: ROOT, image, port, playwright, env: process.env }), { stdio: 'inherit' })
  docker.on('error', error => {
    console.error(`e2e-linux: docker run could not start: ${error.message}`)
    finish(1)
  })
  docker.on('exit', (code, signal) => {
    if (code === DOCKER_ERROR_EXIT) console.error(`e2e-linux: docker run failed (exit ${DOCKER_ERROR_EXIT}) after the preflight passed; no spec ran. That is a failure, not a missing runtime.`)
    finish(runnerExit(code ?? (signal ? 128 + 15 : 1)))
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main()
