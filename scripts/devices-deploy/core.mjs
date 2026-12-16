/**
 * Kan-do Dev on the user's devices (#1308): builds `main`, a PR head or a commit as the side-by-side dev app
 * `io.github.jaylouiz.kando.dev` and installs it on the allow-listed Boox, iPhone and iPad. The CLI is
 * `scripts/devices-deploy.mjs` (`npm run devices:deploy`); this module holds the logic with every side effect injected
 * (`deps`), so the order and the safety checks are unit tested (`tests/scripts/devicesDeploy.test.ts`).
 *
 * Hard rules (user, 2026-12-16; docs/release.md "Kan-do Dev"):
 * - The daily app `io.github.jaylouiz.kando` is never built, installed, launched, uninstalled or cleared. The dev id is
 *   patched into the generated mobile projects of the cache worktree only (`ANDROID_PATCHES`, `IOS_PATCHES`), the built
 *   artefact's id is checked before any install (`checkArtefactId`), and every device command passes `assertSafeCommand`.
 * - Install only: a device command is an install, or a launch of the dev id when `--launch` asks for it. No uninstall,
 *   no clear, no retry by uninstalling.
 * - Only devices in the allow-list `~/.config/kan-do/devices` (one adb serial or iOS UDID per line) get anything.
 * - No signing material: Android signs with the debug keystore (`scripts/android-build.sh`), iOS with the Personal Team
 *   through Xcode's automatic signing; the build env is the release script's neutral one (no key, no token) plus the
 *   team id, which is no credential.
 *
 * Cache (`~/Library/Caches/kan-do-devices`): `worktree/` (a detached worktree of this repository, patched in place),
 * `target/` (Cargo), `deps-lock-hash` (as in Kan-do Next), `lock` and `pending` (one deploy at a time; a call during a
 * deploy leaves its options in `pending` and the running deploy runs once more for the latest request), `icons/`,
 * `payload/` (the unzipped IPA), `logs/`.
 */
import { join } from 'node:path'
import { acquireLock, pinnedNpm, sha256 } from '../next-install/core.mjs'
import { neutralEnv } from '../release/signing.mjs'

export const DEV_ID = 'io.github.jaylouiz.kando.dev'
export const DAILY_ID = 'io.github.jaylouiz.kando'
export const DEV_NAME = 'Kan-do Dev'
export const PLATFORMS = ['android', 'ios']
/** The forest of the app icon (`scripts/app-icon-svg.mjs`): background of the dev icon's square and adaptive layer. */
export const ICON_BACKGROUND = '#15361f'
/** How long a deploy waits for another xcodebuild or Gradle build before it builds anyway (polls of `BUSY_POLL_MS`). */
const BUSY_POLLS = 120
const BUSY_POLL_MS = 30_000

export class DevicesDeployError extends Error {
  constructor(message) {
    super(message)
    this.name = 'DevicesDeployError'
  }
}

const USAGE = 'known: --ref <main|PR number|sha|origin/<branch>>, --platform <android|ios>, --launch, --foreground, --dry-run'

/**
 * @param {string[]} argv the arguments after the script name
 * @returns {{ foreground: boolean, dryRun: boolean, worker: boolean, launch: boolean, ref: string, platforms: string[] }}
 */
export function parseArgs(argv) {
  const opts = { foreground: false, dryRun: false, worker: false, launch: false, ref: 'main', platforms: [...PLATFORMS] }
  const value = (i, flag) => {
    const v = argv[i]
    if (!v || v.startsWith('-')) throw new DevicesDeployError(`${flag} needs a value (${USAGE})`)
    return v
  }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    const [flag, inline] = arg.startsWith('--') && arg.includes('=') ? [arg.slice(0, arg.indexOf('=')), arg.slice(arg.indexOf('=') + 1)] : [arg, null]
    if (flag === '--foreground') opts.foreground = true
    else if (flag === '--dry-run') opts.dryRun = true
    else if (flag === '--worker') opts.worker = true
    else if (flag === '--launch') opts.launch = true
    else if (flag === '--ref') opts.ref = inline ?? value(++i, '--ref')
    else if (flag === '--platform') {
      const platform = inline ?? value(++i, '--platform')
      if (!PLATFORMS.includes(platform)) throw new DevicesDeployError(`--platform is android or ios, not ${platform}`)
      opts.platforms = [platform]
    } else throw new DevicesDeployError(`unknown argument ${arg} (${USAGE})`)
  }
  resolveRef(opts.ref) // refuses a ref it cannot build before anything starts
  return opts
}

/** The arguments a detached worker gets: the same request, so a queued request replays exactly. */
export function workerArgs(opts) {
  return ['--worker', '--ref', opts.ref, ...(opts.platforms.length === 1 ? ['--platform', opts.platforms[0]] : []), ...(opts.launch ? ['--launch'] : [])]
}

/**
 * What `--ref` means: `main` (= `origin/main`), a PR number (its head, fetched into `refs/kan-do-devices/pr-<n>`, never a
 * branch), a commit sha, or `origin/<branch>`.
 * @returns {{ label: string, fetch: string[] | null, rev: string }}
 */
export function resolveRef(ref) {
  const r = String(ref ?? '').trim()
  if (r === 'main' || r === 'origin/main') return { label: 'main', fetch: ['fetch', 'origin', 'main'], rev: 'origin/main' }
  const pr = /^#?(\d{1,6})$/.exec(r)
  if (pr) return { label: `PR #${pr[1]}`, fetch: ['fetch', 'origin', `+refs/pull/${pr[1]}/head:refs/kan-do-devices/pr-${pr[1]}`], rev: `refs/kan-do-devices/pr-${pr[1]}` }
  if (/^[0-9a-f]{7,40}$/i.test(r)) return { label: r.slice(0, 12), fetch: null, rev: r }
  const branch = /^origin\/([\w./-]+)$/.exec(r)
  if (branch && !branch[1].includes('..')) return { label: r, fetch: ['fetch', 'origin', branch[1]], rev: r }
  throw new DevicesDeployError(`--ref ${r || '(empty)'}: use main, a PR number, a commit sha or origin/<branch>`)
}

/** Every path the command uses, from the home folder. */
export function paths(home) {
  const cache = join(home, 'Library', 'Caches', 'kan-do-devices')
  const worktree = join(cache, 'worktree')
  return {
    cache,
    worktree,
    target: join(cache, 'target'),
    deps: join(cache, 'deps-lock-hash'),
    lock: join(cache, 'lock'),
    pending: join(cache, 'pending'),
    logs: join(cache, 'logs'),
    icons: join(cache, 'icons'),
    payload: join(cache, 'payload'),
    allowList: join(home, '.config', 'kan-do', 'devices'),
    ipa: join(worktree, 'src-tauri', 'gen', 'apple', 'build', 'arm64', 'kan-do.ipa'),
  }
}

/** The allow-list: the first word of each line, `#` starts a comment. Missing file: null (the caller lists the devices). */
export function parseAllowList(text) {
  if (text === null || text === undefined) return null
  const ids = new Set()
  for (const line of String(text).split('\n')) {
    const word = line.replace(/#.*/, '').trim().split(/\s+/)[0]
    if (word) ids.add(word)
  }
  return ids
}

/**
 * `adb devices -l`: one row per device, `<serial> <state> [usb:…] [product:…] [model:…] …`.
 * @returns {{ platform: 'android', id: string, name: string, ready: boolean, state: string }[]}
 */
export function parseAdbDevices(text) {
  const out = []
  for (const line of String(text ?? '').split('\n')) {
    if (!line.trim() || line.startsWith('List of devices') || line.startsWith('*')) continue
    const [id, state = '', ...rest] = line.trim().split(/\s+/)
    const model = rest.find(word => word.startsWith('model:'))?.slice('model:'.length)
    out.push({ platform: 'android', id, name: model ? model.replace(/_/g, ' ') : id, ready: state === 'device', state })
  }
  return out
}

/**
 * `xcrun devicectl list devices`: a table with the header `Name Hostname Identifier State Model Reality`; columns are cut
 * at the header's offsets (names hold spaces). Every iPhone or iPad that is not a simulator, ready when its state starts
 * with `connected` or `available` (`scripts/ios-pick-device.awk` reads the same table for one device).
 * @returns {{ platform: 'ios', id: string, name: string, ready: boolean, state: string, model: string }[]}
 */
export function parseDevicectl(text) {
  const lines = String(text ?? '').split('\n')
  const at = lines.findIndex(line => /^Name\s/.test(line) && line.includes('Identifier') && line.includes('State'))
  if (at < 0) return []
  const header = lines[at]
  const starts = ['Name', 'Hostname', 'Identifier', 'State', 'Model', 'Reality'].map(column => header.search(new RegExp(`(^|\\s)${column}(\\s|$)`)) + (column === 'Name' ? 0 : 1))
  const cell = (line, k) => line.slice(starts[k], k + 1 < starts.length ? starts[k + 1] : undefined).trim()
  const out = []
  for (const line of lines.slice(at + 1)) {
    if (!line.trim() || /^-+(\s+-+)*\s*$/.test(line)) continue
    const id = cell(line, 2).replace(/\s*\(UDID\)$/, '')
    const state = cell(line, 3)
    const model = cell(line, 4)
    const reality = cell(line, 5)
    if (reality === 'simulated' || !/^(iPhone|iPad)/.test(model) || !id) continue
    out.push({ platform: 'ios', id, name: cell(line, 0), ready: /^(connected|available)\b/.test(state) && reality === 'physical', state, model })
  }
  return out
}

/**
 * Splits the present devices into targets and skipped ones, each with a reason.
 * @param {Array<ReturnType<typeof parseAdbDevices>[number] | ReturnType<typeof parseDevicectl>[number]>} devices
 * @param {Set<string>} allow
 */
export function selectTargets(devices, allow) {
  const targets = []
  const skipped = []
  for (const device of devices) {
    if (!allow.has(device.id)) skipped.push({ device, reason: 'not allow-listed' })
    else if (!device.ready) skipped.push({ device, reason: device.state ? `state ${device.state}` : 'not ready' })
    else targets.push(device)
  }
  return { targets, skipped }
}

/** One line per device for the log and the report. */
export function deviceLine(device, result) {
  return `${device.name} (${device.id}) ${device.platform}: ${result}`
}

/** The text a run without an allow-list prints: what it found and how to allow it. */
export function allowListHelp(allowListPath, devices) {
  const found = devices.length ? devices.map(d => `  ${d.id}  # ${d.name}, ${d.platform}, ${d.state}`).join('\n') : '  (no iPhone, iPad or Android device found)'
  return [
    `No allow-list at ${allowListPath}: nothing installed.`,
    'Add one line per device that is yours (adb serial or iOS UDID; # starts a comment):',
    found,
  ].join('\n')
}

// --- patches: the dev id, name and icon in the generated mobile projects of the cache worktree -----------------------

function replaceExpected(file, text, pattern, replacement, { min = 1 } = {}) {
  const count = [...text.matchAll(new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`))].length
  const next = text.replace(pattern, replacement)
  if (count < min) throw new DevicesDeployError(`${file}: the expected line for the dev app is missing (${pattern}); the project changed, so nothing was built for this platform`)
  return next
}

const escaped = DAILY_ID.replace(/\./g, '\\.')

/** Android: `applicationId` only. The `namespace` and the Kotlin package stay the daily id (Tauri's JNI glue lives there). */
export function patchGradle(text, file = 'build.gradle.kts') {
  return replaceExpected(file, text, new RegExp(`^(\\s*applicationId\\s*=\\s*)"${escaped}"\\s*$`, 'm'), `$1"${DEV_ID}"`)
}

export function patchAndroidStrings(text, file = 'strings.xml') {
  let next = replaceExpected(file, text, /(<string name="app_name">)[^<]*(<\/string>)/, `$1${DEV_NAME}$2`)
  next = replaceExpected(file, next, /(<string name="main_activity_title">)[^<]*(<\/string>)/, `$1${DEV_NAME}$2`)
  return next
}

/** iOS: both build configurations. */
export function patchPbxproj(text, file = 'project.pbxproj') {
  return replaceExpected(file, text, new RegExp(`(PRODUCT_BUNDLE_IDENTIFIER = )${escaped};`, 'g'), `$1${DEV_ID};`, { min: 2 })
}

export function patchProjectYml(text, file = 'project.yml') {
  return replaceExpected(file, text, new RegExp(`^(\\s*PRODUCT_BUNDLE_IDENTIFIER:\\s*)${escaped}\\s*$`, 'm'), `$1${DEV_ID}`)
}

/** The home-screen name (`CFBundleDisplayName`), in Tauri's `Info.ios.plist` and in the generated one. */
export function patchDisplayName(text, file = 'Info.plist') {
  return replaceExpected(file, text, /(<key>CFBundleDisplayName<\/key>\s*<string>)[^<]*(<\/string>)/, `$1${DEV_NAME}$2`)
}

export const ANDROID_PATCHES = [
  { file: 'src-tauri/gen/android/app/build.gradle.kts', patch: patchGradle },
  { file: 'src-tauri/gen/android/app/src/main/res/values/strings.xml', patch: patchAndroidStrings },
]
export const IOS_PATCHES = [
  { file: 'src-tauri/gen/apple/app.xcodeproj/project.pbxproj', patch: patchPbxproj },
  { file: 'src-tauri/gen/apple/project.yml', patch: patchProjectYml },
  { file: 'src-tauri/gen/apple/app_iOS/Info.plist', patch: patchDisplayName },
  { file: 'src-tauri/Info.ios.plist', patch: patchDisplayName },
]

/** The built artefact must carry the dev id; anything else (the daily id, nothing) stops the platform. */
export function checkArtefactId(found, what) {
  if (found !== DEV_ID) throw new DevicesDeployError(`${what} has the id "${found ?? ''}", not ${DEV_ID}: nothing installed`)
}

/** `aapt2 dump badging` starts with `package: name='<id>' versionCode=…`. */
export function apkPackage(badging) {
  return /^package: name='([^']+)'/m.exec(String(badging ?? ''))?.[1] ?? ''
}

/** The team of `defaults read com.apple.dt.Xcode IDEProvisioningTeamByIdentifier`: the Personal Team first. */
export function teamFromDefaults(text) {
  const teams = [...String(text ?? '').matchAll(/\{([^{}]*)\}/g)].map(m => m[1])
  const personal = teams.find(t => /isFreeProvisioningTeam = 1/.test(t)) ?? teams[0]
  return personal ? /teamID = "?([A-Z0-9]{10})"?;/.exec(personal)?.[1] ?? null : null
}

// --- device commands ----------------------------------------------------------------------------------------------

const FORBIDDEN = /^(uninstall|clear|rm|run-as|pm|uninstall-app)$/
/** The launcher activity: the Kotlin class keeps the daily package (the namespace), the app id is the dev one. */
export const ANDROID_ACTIVITY = `${DEV_ID}/${DAILY_ID}.MainActivity`

/**
 * The only commands that reach a device, by exact shape: install the artefact; read the dev app's package state; with
 * `launch`, start the dev app. Throws on anything else (an uninstall or clear verb, the daily id as a word, another
 * shape): a second line of defence behind the patch and id checks.
 */
export function assertSafeCommand({ cmd, args }) {
  const words = [cmd, ...args]
  const refuse = why => new DevicesDeployError(`refused: ${words.join(' ')} ${why}`)
  for (const word of words) {
    if (word === DAILY_ID || word.endsWith(`/${DAILY_ID}`) || word.startsWith(`${DAILY_ID}/`)) throw refuse('names the daily app')
    if (FORBIDDEN.test(word)) throw refuse('is not an install or a launch')
  }
  const shape = (cmd.endsWith('adb') ? (args[0] === '-s' && args[1] ? args.slice(2) : null) : args.slice(0, 4).concat(args.slice(6)))
  const is = (...want) => shape && shape.length === want.length && want.every((w, i) => w === null || shape[i] === w)
  const ok = cmd.endsWith('adb')
    ? is('install', '-r', null) || is('shell', 'dumpsys', 'package', DEV_ID) || is('shell', 'am', 'start', '-W', '-n', ANDROID_ACTIVITY)
    : cmd === 'xcrun' && args[4] === '--device' && !!args[5] && (is('devicectl', 'device', 'install', 'app', null) || is('devicectl', 'device', 'process', 'launch', DEV_ID))
  if (!ok) throw refuse(`is not an install, a state read or a launch of ${DEV_ID}`)
}

/**
 * Install (and with `launch` start) the dev app on one device. `artefact`: the APK or the `.app` folder. On Android
 * the package state is read after the install: the Boox freezes a new app by default (Onyx auto-freeze).
 */
export function deviceCommands(device, artefact, { launch = false, adb = 'adb' } = {}) {
  const cmds = device.platform === 'android'
    ? [
        { cmd: adb, args: ['-s', device.id, 'install', '-r', artefact] },
        ...(launch ? [{ cmd: adb, args: ['-s', device.id, 'shell', 'am', 'start', '-W', '-n', ANDROID_ACTIVITY], launch: true }] : []),
        { cmd: adb, args: ['-s', device.id, 'shell', 'dumpsys', 'package', DEV_ID], state: true },
      ]
    : [
        { cmd: 'xcrun', args: ['devicectl', 'device', 'install', 'app', '--device', device.id, artefact] },
        ...(launch ? [{ cmd: 'xcrun', args: ['devicectl', 'device', 'process', 'launch', '--device', device.id, DEV_ID], launch: true }] : []),
      ]
  for (const c of cmds) assertSafeCommand(c)
  return cmds
}

/**
 * `adb shell` exits 0 when the command on the device failed (`am start` prints `Error: …`): such output is a failure.
 * @returns {string | null} the error line, or null
 */
export function adbFailure(output) {
  return /^(Error[^\n]*|Failure[^\n]*)$/m.exec(String(output ?? ''))?.[1] ?? null
}

/** From `dumpsys package <id>`: the app is disabled for user 0 (on the Boox: frozen by Onyx auto-freeze). */
export function isDisabled(dumpsys) {
  const state = /User 0:[^\n]*\benabled=(\d)/.exec(String(dumpsys ?? ''))?.[1]
  return state === '2' || state === '3' || state === '4'
}

export const FROZEN_HINT = 'frozen by the Boox: exempt Kan-do Dev from auto-freeze once (snowflake in the app list), or tap its icon'

/** Failures with a known one-time fix on the user's side: the report names the fix instead of the raw line. */
export const KNOWN_FAILURES = [
  {
    match: /because the device was not, or could not be, unlocked/,
    hint: 'the phone was locked: unlock it and open Kan-do Dev from the home screen (the install stands)',
  },
  {
    match: /No Accounts: Add a new account|No profiles for 'io\.github\.jaylouiz\.kando\.dev' were found/,
    hint: 'Xcode has no Apple account signed in, so it cannot make the Kan-do Dev profile: sign in once (Xcode > Settings > Accounts, the Personal Team), then deploy again',
  },
]

/** The first line of a failure worth showing: a known cause's fix, else an `error`/`failed` line, else the last one. */
export function firstErrorLine(text) {
  const known = KNOWN_FAILURES.find(k => k.match.test(String(text ?? '')))
  if (known) return known.hint
  const lines = String(text ?? '').split('\n').map(l => l.trim()).filter(Boolean)
  return lines.find(l => /error|failed|failure|refused/i.test(l)) ?? lines.at(-1) ?? 'unknown error'
}

/**
 * The environment of every build child: the neutral one (no key, no token, no APPLE_* variable), the Kan-do Next
 * frontend flag (Local seed board, scenario palette), the cache's Cargo target, and for iOS the team id.
 * @param {Record<string, string | undefined>} base
 * @param {string} targetDir
 * @param {string | null} [team]
 */
export function buildEnv(base, targetDir, team = null) {
  return { ...neutralEnv(base), KANDO_NEXT: '1', CARGO_TARGET_DIR: targetDir, ...(team ? { APPLE_DEVELOPMENT_TEAM: team } : {}) }
}

/**
 * iOS: Tauri writes `PRODUCT_BUNDLE_IDENTIFIER` into the pbxproj from its `identifier` at every build, so the dev id goes
 * in as a config overlay too (the pbxproj patch alone came out under the daily id, #1308). Android keeps the Tauri
 * identifier: its JNI glue lives in the daily package; `applicationId` alone sets the app id there.
 */
export const IOS_BUILD = ['-c', '. scripts/ios-env.sh && exec cargo tauri ios build "$@"', 'ios-build', '--target', 'aarch64', '--export-method', 'debugging', '--ci', '--config', JSON.stringify({ identifier: DEV_ID })]
export const ANDROID_BUILD = ['scripts/android-build.sh']

// --- one deploy ---------------------------------------------------------------------------------------------------

/**
 * One deploy. `deps`:
 * - `run(cmd, args, { cwd, env })` resolves stdout, rejects with `output`; `read(path)` (null when missing), `write`,
 *   `exists`, `mkdir`, `remove`, `copyDir(from, to)` (recursive, merging), `log(line)`, `notify(title, message)`,
 *   `sleep(ms)`, `env`, `home`, `repo` (the main checkout), `adb`, `aapt2`, `cargo`, `npx`
 * @returns {Promise<{ dryRun?: true, lines: string[], installed: number, failed: number }>}
 */
export async function deployOnce(opts, deps) {
  const p = paths(deps.home)
  const ref = resolveRef(opts.ref)
  const git = (args, cwd = deps.repo) => deps.run('git', args, { cwd, env: deps.env })
  const lines = []
  const say = (line) => {
    lines.push(line)
    deps.log(line)
  }

  if (ref.fetch) await git(ref.fetch)
  let sha
  try {
    sha = (await git(['rev-parse', '--verify', '--quiet', `${ref.rev}^{commit}`])).trim()
  } catch {
    throw new DevicesDeployError(`${ref.label} does not exist (${ref.rev})`)
  }
  const short = sha.slice(0, 12)

  // Devices first: a platform without a target device is not built
  const allow = parseAllowList(deps.read(p.allowList))
  const found = []
  if (opts.platforms.includes('android')) found.push(...parseAdbDevices(await deps.run(deps.adb, ['devices', '-l'], { cwd: deps.home, env: deps.env }).catch(() => '')))
  if (opts.platforms.includes('ios')) found.push(...parseDevicectl(await deps.run('xcrun', ['devicectl', 'list', 'devices'], { cwd: deps.home, env: deps.env }).catch(() => '')))
  if (allow === null) {
    for (const line of allowListHelp(p.allowList, found).split('\n')) say(line)
    return { lines, installed: 0, failed: 0 }
  }
  const { targets, skipped } = selectTargets(found, allow)
  for (const { device, reason } of skipped) say(deviceLine(device, `skipped (${reason})`))
  const platforms = opts.platforms.filter(platform => targets.some(d => d.platform === platform))
  for (const platform of opts.platforms.filter(pl => !platforms.includes(pl))) say(`${platform}: no allow-listed device present, not built`)

  let team = null
  if (platforms.includes('ios')) {
    team = deps.env.APPLE_DEVELOPMENT_TEAM || teamFromDefaults(await deps.run('defaults', ['read', 'com.apple.dt.Xcode', 'IDEProvisioningTeamByIdentifier'], { cwd: deps.home, env: deps.env }).catch(() => ''))
    if (!team) {
      say('ios: no Apple team (APPLE_DEVELOPMENT_TEAM, or an account in Xcode > Settings > Accounts), not built')
      platforms.splice(platforms.indexOf('ios'), 1)
    }
  }

  if (opts.dryRun) {
    const plan = [
      `ref ${ref.label} at ${sha}`,
      `worktree ${p.worktree} (${deps.exists(p.worktree) ? 'checkout' : 'git worktree add --detach'})`,
      ...platforms.map(platform => `${platform}: patch ${(platform === 'android' ? ANDROID_PATCHES : IOS_PATCHES).map(x => x.file).join(', ')} to ${DEV_ID}; build; check the id; install on ${targets.filter(d => d.platform === platform).map(d => d.name).join(', ')}${opts.launch ? '; launch' : ''}`),
      ...(platforms.length ? [] : ['nothing to build']),
    ]
    for (const line of plan) say(`[dry-run] ${line}`)
    return { dryRun: true, lines, installed: 0, failed: 0 }
  }
  if (!platforms.length) return { lines, installed: 0, failed: 0 }

  // The worktree is this command's own: local changes (the last patches) and untracked files go, ignored caches stay
  if (!deps.exists(p.worktree)) {
    deps.mkdir(p.cache)
    await git(['worktree', 'prune'])
    await git(['worktree', 'add', '--detach', p.worktree, sha])
  } else {
    await git(['checkout', '--detach', '--force', sha], p.worktree)
    await git(['clean', '-fd'], p.worktree)
  }

  const env = buildEnv(deps.env, p.target)
  const lockHash = sha256(deps.read(join(p.worktree, 'package-lock.json')) ?? '')
  if (lockHash !== deps.read(p.deps)?.trim() || !deps.exists(join(p.worktree, 'node_modules'))) {
    const npm = pinnedNpm(deps.read(join(p.worktree, 'package.json')))
    say(`npm ci (${npm})`)
    deps.remove(p.deps)
    await deps.run(deps.npx, ['--yes', npm, 'ci', '--no-audit', '--no-fund'], { cwd: p.worktree, env })
    deps.write(p.deps, `${lockHash}\n`)
  }
  await devIcons(p, deps, env)

  let installed = 0
  let failed = 0
  for (const platform of platforms) {
    const devices = targets.filter(d => d.platform === platform)
    let artefact
    try {
      for (const { file, patch } of platform === 'android' ? ANDROID_PATCHES : IOS_PATCHES) {
        const path = join(p.worktree, file)
        deps.write(path, patch(deps.read(path) ?? '', file))
      }
      await waitForOtherBuilds(deps)
      say(`${platform}: building ${DEV_NAME} from ${ref.label} (${short})`)
      artefact = platform === 'android'
        ? await buildAndroid(p, deps, env)
        : await buildIos(p, deps, buildEnv(deps.env, p.target, team))
    } catch (error) {
      const line = firstErrorLine(`${error?.output ?? ''}\n${error?.message ?? error}`)
      for (const device of devices) say(deviceLine(device, `failed (${line})`))
      failed += devices.length
      continue
    }
    for (const device of devices) {
      try {
        let frozen = false
        let launched = ''
        const cmds = deviceCommands(device, artefact, { launch: opts.launch, adb: deps.adb })
        for (const c of cmds.filter(x => !x.launch)) {
          const out = await deps.run(c.cmd, c.args, { cwd: deps.home, env: deps.env })
          if (c.state) frozen = isDisabled(out)
          else if (device.platform === 'android' && adbFailure(out)) throw new DevicesDeployError(adbFailure(out))
        }
        // The install stands; a launch that fails (a locked phone, a frozen app) is named next to it, never retried
        for (const c of cmds.filter(x => x.launch)) {
          try {
            const out = await deps.run(c.cmd, c.args, { cwd: deps.home, env: deps.env })
            if (device.platform === 'android' && adbFailure(out)) throw new DevicesDeployError(adbFailure(out))
            launched = ', launched'
          } catch (error) {
            launched = `, launch failed (${firstErrorLine(`${error?.output ?? ''}\n${error?.message ?? error}`)})`
          }
        }
        say(deviceLine(device, `installed ${short}${launched}${frozen ? ` (${FROZEN_HINT})` : ''}`))
        installed++
      } catch (error) {
        say(deviceLine(device, `failed (${firstErrorLine(`${error?.output ?? ''}\n${error?.message ?? error}`)})`))
        failed++
      }
    }
  }
  return { lines, installed, failed, sha }
}

/** Waits while another xcodebuild or Gradle build runs (a heavy build beside it slows every worker, #1311). */
async function waitForOtherBuilds(deps) {
  for (let poll = 0; poll < BUSY_POLLS; poll++) {
    const busy = await deps.otherBuildRunning()
    if (!busy) return
    if (poll === 0) deps.log(`waiting: another ${busy} build runs`)
    await deps.sleep(BUSY_POLL_MS)
  }
  deps.log('another build still runs after an hour: building anyway')
}

async function buildAndroid(p, deps, env) {
  const out = await deps.run('nice', ['-n', '10', 'bash', ...ANDROID_BUILD], { cwd: p.worktree, env })
  const apk = /^APK: (.+\.apk) \(/m.exec(out)?.[1]
  if (!apk) throw new DevicesDeployError('the Android build printed no APK path')
  checkArtefactId(apkPackage(await deps.run(deps.aapt2, ['dump', 'badging', apk], { cwd: p.worktree, env })), 'the built APK')
  return apk
}

async function buildIos(p, deps, env) {
  await deps.run('nice', ['-n', '10', 'bash', ...IOS_BUILD], { cwd: p.worktree, env })
  deps.remove(p.payload)
  deps.mkdir(p.payload)
  await deps.run('unzip', ['-q', p.ipa, '-d', p.payload], { cwd: p.cache, env })
  const app = join(p.payload, 'Payload', 'kan-do.app')
  checkArtefactId((await deps.run('plutil', ['-extract', 'CFBundleIdentifier', 'raw', join(app, 'Info.plist')], { cwd: p.cache, env })).trim(), 'the built app')
  return app
}

/**
 * The dev icon: the Kan-do Next icon (`src-tauri/icons/next/icon.png`, the internal-build badge) through
 * `cargo tauri icon` into the worktree's mobile projects, as `scripts/mobile-icons.mjs` does for the real icon. iOS gets
 * the trimmed body on the forest (no alpha), Android the whole icon as the adaptive foreground over the forest.
 */
async function devIcons(p, deps, env) {
  const source = join(p.worktree, 'src-tauri', 'icons', 'next', 'icon.png')
  if (!deps.exists(source)) throw new DevicesDeployError(`${source} is missing: no dev icon`)
  deps.remove(p.icons)
  deps.mkdir(p.icons)
  const at = name => join(p.icons, name)
  const magick = args => deps.run('magick', args, { cwd: p.icons, env })
  await magick([source, '-trim', '+repage', '-background', ICON_BACKGROUND, '-alpha', 'remove', '-alpha', 'off', '-resize', '1024x1024!', at('square.png')])
  await magick([source, '-resize', '1024x1024', at('fg.png')])
  await magick(['-size', '1024x1024', `xc:${ICON_BACKGROUND}`, at('bg.png')])
  deps.write(at('icon.json'), JSON.stringify({ default: 'square.png', bg_color: ICON_BACKGROUND, android_fg: 'fg.png', android_bg: 'bg.png', android_fg_scale: 60 }))
  await deps.run(deps.cargo, ['tauri', 'icon', at('icon.json'), '-o', at('out')], { cwd: p.worktree, env })
  await magick(['mogrify', '-background', ICON_BACKGROUND, '-alpha', 'remove', '-alpha', 'off', '-define', 'png:color-type=2', '-strip', join(at('out'), 'ios', '*.png')])
  deps.copyDir(join(at('out'), 'ios'), join(p.worktree, 'src-tauri', 'gen', 'apple', 'Assets.xcassets', 'AppIcon.appiconset'))
  deps.copyDir(join(at('out'), 'android'), join(p.worktree, 'src-tauri', 'gen', 'android', 'app', 'src', 'main', 'res'))
}

/** The notification: how many devices got it, or the first failure. */
export function notification({ sha, installed, failed, lines }) {
  const short = (sha ?? '').slice(0, 7)
  if (failed) return { title: `${DEV_NAME}: ${failed} device(s) failed`, message: lines.find(l => l.includes('failed ('))?.slice(0, 200) ?? 'see the log' }
  return { title: `${DEV_NAME} ${short}`, message: installed ? `on ${installed} device(s)` : 'no device got it (see the log)' }
}

/**
 * The worker loop: takes the lock (or leaves its request in `pending` for the deploy that holds it), deploys until no
 * request is pending; the pending request replaces the first one (the latest ref wins).
 * @returns {Promise<'done' | 'queued' | 'failed'>}
 */
export async function work(opts, deps) {
  const p = paths(deps.home)
  deps.mkdir(p.cache)
  const aside = `${p.lock}.stale-${deps.pid}`
  const lockIo = {
    readLock: () => deps.read(p.lock),
    writeLock: text => deps.createExclusive(p.lock, text),
    moveAside: () => {
      try {
        deps.rename(p.lock, aside)
      } catch {
        return null
      }
      return deps.read(aside) ?? ''
    },
    restoreAside: () => {
      const text = deps.read(aside)
      if (text !== null) deps.createExclusive(p.lock, text)
      deps.remove(aside)
    },
    dropAside: () => deps.remove(aside),
    isAlive: deps.isAlive,
  }
  const request = JSON.stringify({ ref: opts.ref, platforms: opts.platforms, launch: opts.launch })
  if (acquireLock(deps.pid, lockIo) === 'busy') {
    deps.write(p.pending, `${request}\n`)
    deps.log(`a deploy is running: it deploys ${opts.ref} once more when it is done`)
    return 'queued'
  }
  let current = opts
  let result
  for (;;) {
    try {
      for (;;) {
        deps.remove(p.pending)
        try {
          const outcome = await deployOnce(current, deps)
          const note = notification(outcome)
          deps.log(`report: ${outcome.installed} installed, ${outcome.failed} failed (${current.ref})`)
          if (!outcome.dryRun) await deps.notify(note.title, note.message)
          result = outcome.failed ? 'failed' : 'done'
        } catch (error) {
          const line = firstErrorLine(`${error?.output ?? ''}\n${error?.message ?? error}`)
          deps.log(`FAILED: ${line}`)
          deps.log(`report: failed (${current.ref})`)
          await deps.notify(`${DEV_NAME}: deploy failed`, `${line} (log: ${deps.logPath ?? p.logs})`)
          result = 'failed'
        }
        const next = readPending(deps.read(p.pending))
        if (!next) break
        current = { ...current, ...next }
      }
    } finally {
      deps.remove(p.lock)
    }
    const late = readPending(deps.read(p.pending))
    if (!late || acquireLock(deps.pid, lockIo) === 'busy') return result
    current = { ...current, ...late }
  }
}

/** A pending request (`{ ref, platforms, launch }`); unreadable reads as a deploy of main on every platform. */
export function readPending(text) {
  if (text === null || text === undefined) return null
  try {
    const raw = JSON.parse(text)
    const ref = typeof raw.ref === 'string' ? raw.ref : 'main'
    resolveRef(ref)
    const platforms = Array.isArray(raw.platforms) && raw.platforms.length && raw.platforms.every(x => PLATFORMS.includes(x)) ? raw.platforms : [...PLATFORMS]
    return { ref, platforms, launch: raw.launch === true }
  } catch {
    return { ref: 'main', platforms: [...PLATFORMS], launch: false }
  }
}
