#!/usr/bin/env node
/**
 * `npm run android:release -- <X.Y.Z-beta.N | X.Y.Z-alpha.N> [--dry-run] [--skip-verify]` (docs/release-android.md).
 *
 * Builds the arm64 APK of the Android build (`scripts/android-build.sh`), signs it with the RELEASE keystore and
 * publishes it as a GitHub pre-release of `juwues/kan-do`, in an order that never exposes a half-published release
 * (draft first, publish last). Pure helpers live in `scripts/release/android.mjs`; this file does the I/O.
 *
 * It never disturbs the desktop release: the tag is `android-v<version>` (not `v*`: `release.yml` and
 * `scripts/release.mjs` ignore it), the release is a pre-release and never "latest" (the desktop updater reads
 * `releases/latest`, which skips pre-releases), no version file is bumped, no commit is made, no web deploy runs.
 *
 * Secrets, the same rule as the desktop release (docs/release.md): the keystore password comes from the environment
 * (`KANDO_ANDROID_KEYSTORE_PASSWORD`) or the macOS Keychain (`kan-do-android-keystore-password`), stays in memory and
 * goes to exactly two children, `keytool -list` (a fail-fast check before the long build) and `apksigner sign`, through
 * an environment variable (`env:` in their arguments, never an argument). The build (npm, Gradle, every `build.rs`)
 * and every other child get a neutral environment; the GitHub token goes to `gh` only. No agent creates, reads or
 * stores the keystore. Agents run it with `--dry-run`, or with an explicit alpha or beta version (guard hook).
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { REPO } from './release/manifest.mjs'
import { formatChecks, refusals } from './release/preflight.mjs'
import { githubEnv, neutralEnv } from './release/signing.mjs'
import { readPackageJsonVersion } from './release/version.mjs'
import {
  ANDROID_PASSWORD_VARIABLE, DEFAULT_KEY_ALIAS, DEFAULT_KEYSTORE_FILE, KEYCHAIN_ANDROID_PASSWORD_SERVICE, VERSION_NAME_VARIABLE,
  androidAssetName, androidNotesPath, androidTag, androidTitle, androidVersionCode, badgingProblems, buildStep, keystoreCheckStep,
  loadAndroidNotes, newestBuildTools, parseAndroidVersion, parseApksignerVerify, parseBadging, publishSteps, publishedCodes,
  releaseBody, runAndroidChecks, signSteps, signatureProblems,
} from './release/android.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const USAGE = 'Usage: npm run android:release -- <X.Y.Z-beta.N | X.Y.Z-alpha.N> [--dry-run] [--skip-verify]'
const APK_OUTPUTS = 'src-tauri/gen/android/app/build/outputs/apk'

/**
 * `npm run android:release 0.27.0-beta.1 --dry-run` (without the `--`) makes npm swallow the flag and set
 * `npm_config_dry_run`; honouring it keeps that typo from turning into a real release.
 * @param {string[]} argv
 * @param {Record<string, string | undefined>} env
 */
export function parseArgs(argv, env = {}) {
  const options = { version: '', dryRun: env.npm_config_dry_run === 'true', skipVerify: false, error: '' }
  for (const arg of argv) {
    if (arg === '--dry-run') options.dryRun = true
    else if (arg === '--skip-verify') options.skipVerify = true
    else if (arg.startsWith('-')) options.error ||= `Unknown option ${arg}. ${USAGE}`
    else if (!options.version) options.version = arg
    else options.error ||= `Unexpected argument ${arg}. ${USAGE}`
  }
  if (!options.version && !options.error) options.error = USAGE
  return options
}

// ---------------------------------------------------------------------------------------------
// I/O helpers

function quote(arg) {
  return /^[\w@%+=:,./#-]+$/.test(arg) || arg.startsWith('<') ? arg : `'${arg.replaceAll("'", "'\\''")}'`
}

function show(cmd, args) {
  return [cmd, ...args.map(quote)].join(' ')
}

/** Environment of a child that gets no explicit one: never a credential, except the GitHub token for `gh`. */
function childEnv(cmd) {
  return cmd === 'gh' ? githubEnv(process.env) : neutralEnv(process.env)
}

/** Runs a command and returns `{ ok, stdout }`; output is captured, nothing is printed. */
function capture(cmd, args, { env, cwd = ROOT, trim = true } = {}) {
  const result = spawnSync(cmd, args, { cwd, encoding: 'utf8', env: env ?? childEnv(cmd) })
  const stdout = result.stdout ?? ''
  return { ok: result.status === 0, stdout: trim ? stdout.trim() : stdout.replace(/\n$/, '') }
}

/** Runs a command with its output on the terminal; throws on a non-zero exit. */
function run(cmd, args, { env } = {}) {
  console.log(`$ ${show(cmd, args)}`)
  const result = spawnSync(cmd, args, { cwd: ROOT, stdio: 'inherit', env: env ?? childEnv(cmd) })
  if (result.status !== 0) throw new Error(`${cmd} ${args[0] ?? ''} failed (exit ${result.status})`)
}

function readText(relative) {
  return readFileSync(join(ROOT, relative), 'utf8')
}

/** `ANDROID_HOME` and `JAVA_HOME` as `scripts/android-env.sh` resolves them, so the defaults live in one place. */
function androidEnvironment() {
  const result = capture('bash', ['-c', '. scripts/android-env.sh && printf "%s\\n%s\\n" "$ANDROID_HOME" "$JAVA_HOME"'])
  const [androidHome = '', javaHome = ''] = result.stdout.split('\n')
  return { androidHome, javaHome }
}

/** Paths of the tools the script runs; a missing one comes back as `null`. */
function findTools({ androidHome, javaHome }) {
  const buildToolsDir = join(androidHome, 'build-tools')
  const newest = existsSync(buildToolsDir) ? newestBuildTools(readdirSync(buildToolsDir)) : null
  const pick = path => (existsSync(path) ? path : null)
  return {
    apksigner: newest ? pick(join(buildToolsDir, newest, 'apksigner')) : null,
    zipalign: newest ? pick(join(buildToolsDir, newest, 'zipalign')) : null,
    aapt2: newest ? pick(join(buildToolsDir, newest, 'aapt2')) : null,
    keytool: pick(join(javaHome, 'bin', 'keytool')),
  }
}

/**
 * The keystore password: the environment wins, else the Keychain. A dry run only asks whether the Keychain item exists
 * (no `-w`: that shows no prompt and reads no secret). The value stays in memory.
 */
function resolvePassword(dryRun) {
  const fromEnv = process.env[ANDROID_PASSWORD_VARIABLE]
  if (fromEnv) return { present: true, value: fromEnv }
  if (dryRun) return { present: capture('security', ['find-generic-password', '-s', KEYCHAIN_ANDROID_PASSWORD_SERVICE]).ok, value: null }
  const item = capture('security', ['find-generic-password', '-s', KEYCHAIN_ANDROID_PASSWORD_SERVICE, '-w'])
  return { present: item.ok && item.stdout !== '', value: item.ok && item.stdout ? item.stdout : null }
}

/** Every release of the repo as `{ tag, id, draft }`. */
function listReleases() {
  const listed = capture('gh', ['api', `repos/${REPO}/releases?per_page=100`, '--paginate', '--jq', '.[] | "\\(.tag_name) \\(.id) \\(.draft)"'])
  if (!listed.ok || !listed.stdout) return []
  return listed.stdout.split('\n').map((line) => {
    const [tag, id, draft] = line.split(' ')
    return { tag, id: Number(id), draft: draft === 'true' }
  })
}

function gatherFacts(options, keystore, password, missingTools) {
  const { version } = options
  const tag = androidTag(version)
  capture('git', ['fetch', 'origin', 'main', '--tags', '--quiet'])
  const status = capture('git', ['status', '--porcelain'], { trim: false })
  const releases = listReleases()
  const release = releases.find(entry => entry.tag === tag)
  const local = capture('git', ['tag', '--list', tag]).stdout !== ''
  const remote = capture('git', ['ls-remote', '--tags', 'origin', `refs/tags/${tag}`]).stdout !== ''
  return {
    version,
    appVersions: {
      packageJson: readPackageJsonVersion(readText('package.json')),
      tauriConf: readPackageJsonVersion(readText('src-tauri/tauri.conf.json')),
    },
    branch: capture('git', ['rev-parse', '--abbrev-ref', 'HEAD']).stdout,
    dirtyFiles: status.stdout ? status.stdout.split('\n').map(line => line.slice(3)) : [],
    behind: Number(capture('git', ['rev-list', '--count', 'HEAD..origin/main']).stdout || 0),
    release: { exists: Boolean(release), draft: release?.draft ?? false },
    tagTaken: (local || remote) && !release?.draft,
    existingCodes: publishedCodes(releases.filter(entry => !entry.draft).map(entry => entry.tag)),
    ghAuthenticated: capture('gh', ['auth', 'status']).ok,
    notes: loadAndroidNotes(version, { readFile: relative => readText(relative) }),
    missingTools,
    keystore: { path: keystore.path, file: existsSync(keystore.path) && statSync(keystore.path).isFile(), password: password.present },
    staleDraft: release?.draft ? release.id : null,
  }
}

/** The built APK: the newest `*.apk` of the release outputs, or null. */
function findBuiltApk() {
  const base = join(ROOT, APK_OUTPUTS)
  if (!existsSync(base)) return null
  const found = readdirSync(base, { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .flatMap(entry => (existsSync(join(base, entry.name, 'release')) ? readdirSync(join(base, entry.name, 'release')).map(file => join(base, entry.name, 'release', file)) : []))
    .filter(file => file.endsWith('.apk'))
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)
  return found[0] ?? null
}

function sha256(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex')
}

// ---------------------------------------------------------------------------------------------

/** Prints what a real run would do (no keystore needed). */
function printPlan({ parsed, code, tag, asset, tools, keystore, alias, notesFile }) {
  const placeholder = (path, name) => path ?? `<${name}>`
  console.log(`\nVersion ${parsed.version}: stage ${parsed.stage}, versionName ${parsed.version}, versionCode ${code}`)
  console.log(`Tag ${tag} (not v*: release.yml and release.mjs ignore it), pre-release, never latest, no web deploy, no version bump, no commit`)
  console.log(`Asset ${asset}\n`)
  console.log('$ npm run verify   # would run before the build')
  const keytool = placeholder(tools.keytool, 'keytool')
  const open = keystoreCheckStep({ keytool, keystore, alias })
  console.log(`$ ${show(open.cmd, open.args)}   # ${open.title}; fails fast on a wrong password (skipped in dry run)`)
  const build = buildStep(code)
  console.log(`$ ${VERSION_NAME_VARIABLE}=${parsed.version} ${show(build.cmd, build.args)}   # ${build.title}; neutral environment: no keystore password, no token (skipped in dry run)`)
  console.log(`$ ${show(placeholder(tools.aapt2, 'aapt2'), ['dump', 'badging', '<built apk>'])}   # the APK must say versionCode ${code}, versionName ${parsed.version}, arm64-v8a only (skipped in dry run)`)
  const stage = { apksigner: placeholder(tools.apksigner, 'apksigner'), zipalign: placeholder(tools.zipalign, 'zipalign'), input: '<built apk>', aligned: '<stage dir>/aligned.apk', output: `<stage dir>/${asset}`, keystore, alias }
  for (const step of signSteps(stage)) console.log(`$ ${show(step.cmd, step.args)}   # ${step.title} (skipped in dry run)`)
  console.log('  (verify must report v2 or v3, one signer, not the debug certificate; only the certificate SHA-256 digest is printed)')
  for (const step of publishSteps({ tag, title: androidTitle(parsed), notesFile: `<stage dir>/notes.md (${notesFile} plus the APK and certificate digests)`, apk: `<stage dir>/${asset}`, sha: '<sha of main>' })) {
    console.log(`$ ${show(step.cmd, step.args)}   # ${step.title} (skipped in dry run)`)
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2), process.env)
  if (options.error) {
    console.error(options.error)
    process.exit(2)
  }
  const { dryRun, version } = options
  console.log(`${dryRun ? '[dry run] ' : ''}Android release ${version}`)

  const environment = androidEnvironment()
  const tools = findTools(environment)
  const missingTools = Object.entries(tools).filter(([, path]) => path === null).map(([name]) => name)
  const keystore = { path: process.env.KANDO_ANDROID_KEYSTORE || join(homedir(), DEFAULT_KEYSTORE_FILE) }
  const alias = process.env.KANDO_ANDROID_KEY_ALIAS || DEFAULT_KEY_ALIAS
  const password = resolvePassword(dryRun)

  const facts = gatherFacts(options, keystore, password, missingTools)
  const checks = runAndroidChecks(facts, { dryRun })
  console.log(formatChecks(checks))
  const refused = refusals(checks)
  if (refused.length && !dryRun) {
    console.error(`\nRelease refused (${refused.length} problem${refused.length === 1 ? '' : 's'}).`)
    process.exit(1)
  }
  const parsed = parseAndroidVersion(version)
  const code = parsed.ok ? androidVersionCode(parsed) : { ok: false }
  if (!parsed.ok || !code.ok) {
    console.log(`\nDry run done: nothing was built or published. A real run would be refused (${refused.length} problem${refused.length === 1 ? '' : 's'} above).`)
    return
  }

  const tag = androidTag(version)
  const asset = androidAssetName(parsed)
  if (dryRun) {
    printPlan({ parsed, code: code.code, tag, asset, tools, keystore: keystore.path, alias, notesFile: androidNotesPath(version) })
    console.log('\nDry run done: nothing was built, signed, pushed or published.')
    if (refused.length) console.log(`Note: a real run would currently be refused (${refused.length} problem${refused.length === 1 ? '' : 's'} above).`)
    return
  }

  const stageDir = mkdtempSync(join(tmpdir(), 'kan-do-android-release-'))
  const signingEnv = { ...neutralEnv(process.env), JAVA_HOME: environment.javaHome, [ANDROID_PASSWORD_VARIABLE]: password.value }
  try {
    if (options.skipVerify) console.log('npm run verify: skipped (--skip-verify)')
    else run('npm', ['run', 'verify'])

    const open = keystoreCheckStep({ keytool: tools.keytool, keystore: keystore.path, alias })
    console.log(`$ ${show(open.cmd, open.args)}   # ${open.title}`)
    const opened = capture(open.cmd, open.args, { env: signingEnv })
    if (!opened.ok) throw new Error(`keytool could not open ${keystore.path} with alias "${alias}" and the password given (check KANDO_ANDROID_KEY_ALIAS and the password; docs/release-android.md)`)

    // The build gets a neutral environment: no password, no token. Only the version name is added.
    rmSync(join(ROOT, APK_OUTPUTS), { recursive: true, force: true })
    const build = buildStep(code.code)
    run(build.cmd, build.args, { env: { ...neutralEnv(process.env), [VERSION_NAME_VARIABLE]: parsed.version } })
    const built = findBuiltApk()
    if (!built) throw new Error(`The build produced no APK under ${APK_OUTPUTS}`)

    const badging = capture(tools.aapt2, ['dump', 'badging', built])
    const wrong = badgingProblems(parseBadging(badging.stdout), { code: code.code, versionName: parsed.version })
    if (!badging.ok || wrong.length) throw new Error(`The built APK is not what was asked for: ${wrong.join('; ') || 'aapt2 failed'}`)
    console.log(`Built APK checked: versionCode ${code.code}, versionName ${parsed.version}, arm64-v8a only`)

    const signed = join(stageDir, asset)
    const [align, sign, alignCheck, verify] = signSteps({ apksigner: tools.apksigner, zipalign: tools.zipalign, input: built, aligned: join(stageDir, 'aligned.apk'), output: signed, keystore: keystore.path, alias })
    run(align.cmd, align.args)
    console.log(`$ ${show(sign.cmd, sign.args)}   # the only signing child with the password`)
    const signing = spawnSync(sign.cmd, sign.args, { cwd: ROOT, stdio: 'inherit', env: signingEnv })
    if (signing.status !== 0) throw new Error(`apksigner sign failed (exit ${signing.status})`)
    run(alignCheck.cmd, alignCheck.args)
    console.log(`$ ${show(verify.cmd, verify.args)}`)
    const verified = capture(verify.cmd, verify.args, { env: { ...neutralEnv(process.env), JAVA_HOME: environment.javaHome } })
    const result = parseApksignerVerify(verified.stdout)
    const problems = signatureProblems(result)
    if (!verified.ok || problems.length) throw new Error(`The signed APK is not acceptable: ${problems.join('; ') || 'apksigner verify failed'}`)
    console.log(`Signature verified (${result.v3 ? 'v3' : 'v2'} scheme). Signing certificate SHA-256: ${result.sha256}`)

    const apkSha = sha256(signed)
    const notesFile = join(stageDir, 'notes.md')
    writeFileSync(notesFile, releaseBody(facts.notes.body, { apkSha256: apkSha, certSha256: result.sha256 }))
    const sha = capture('git', ['rev-parse', 'HEAD']).stdout

    if (facts.staleDraft) {
      console.log(`Deleting the stale draft release ${tag}`)
      run('gh', ['api', '-X', 'DELETE', `repos/${REPO}/releases/${facts.staleDraft}`])
    }
    const [draft, upload, publish, url] = publishSteps({ tag, title: androidTitle(parsed), notesFile, apk: signed, sha })
    run(draft.cmd, draft.args)
    run(upload.cmd, upload.args)
    const assets = capture('gh', ['release', 'view', tag, '--repo', REPO, '--json', 'assets', '--jq', '.assets[] | "\\(.name) \\(.state) \\(.size)"'])
    if (!assets.stdout.split('\n').includes(`${asset} uploaded ${statSync(signed).size}`)) {
      throw new Error(`Refusing to publish: the release does not list ${asset} as uploaded with ${statSync(signed).size} bytes`)
    }
    run(publish.cmd, publish.args)
    // The desktop updater and the download link read `releases/latest`: it must still be a desktop release. If GitHub ever
    // answers with this one, take it back to a draft before anything can see it.
    const latest = capture('gh', ['api', `repos/${REPO}/releases/latest`, '--jq', '.tag_name'])
    if (latest.ok && latest.stdout === tag) {
      capture('gh', ['release', 'edit', tag, '--repo', REPO, '--draft'])
      throw new Error(`GitHub reports ${tag} as the latest release, which would reach the desktop updater: it was set back to a draft. Nothing is public.`)
    }
    console.log(`releases/latest is still ${latest.stdout || '(unreadable)'}, not this release.`)
    const published = capture(url.cmd, url.args)
    if (!published.ok) throw new Error('Published, but the release URL could not be read back')
    console.log(`\nReleased ${tag} (pre-release, not latest).\n${published.stdout}`)
  } catch (error) {
    console.error(`\nAndroid release ${version} was NOT published: ${error.message}`)
    console.error('A draft release may be left on GitHub; re-running the same command replaces it (docs/release-android.md, "Recovery").')
    process.exitCode = 1
  } finally {
    rmSync(stageDir, { recursive: true, force: true })
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main()
