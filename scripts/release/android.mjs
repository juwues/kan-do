/**
 * Android beta release (docs/release-android.md). Pure helpers of `scripts/android-release.mjs`: version, tag,
 * versionCode and asset name derivation, the preflight, the output parsers and the command lists, so every
 * refusal and every argument is unit-tested without Gradle, a keystore or the network.
 *
 * An Android release lives beside the desktop one and never touches it: its tag is `android-v<version>` (never
 * `v*`, so `release.yml` and `scripts/release.mjs` do not see it), it is a GitHub pre-release that is never
 * marked latest (`releases/latest`, the page of the desktop updater, skips pre-releases), and it runs no
 * web deploy.
 */
import { parseReleaseNotes } from '../../lib/releaseNotesFormat.mjs'
import { notesStage } from './notes.mjs'
import { REPO } from './manifest.mjs'
import { compareSemver, isPlainSemver } from './version.mjs'

export const ANDROID_APPLICATION_ID = 'io.github.jaylouiz.kando'
export const ANDROID_TAG_PREFIX = 'android-v'
export const ANDROID_NOTES_DIR = 'release-notes/android'
/** Stages an agent or the script may publish; `stable` is derived (versionCode, names) but not published yet. */
export const ANDROID_STAGES = ['alpha', 'beta', 'stable']
export const PUBLISHABLE_STAGES = ['alpha', 'beta']

/** Keychain item (generic password) with the keystore password; the environment variable wins. */
export const KEYCHAIN_ANDROID_PASSWORD_SERVICE = 'kan-do-android-keystore-password'
/** Variable that carries the password to the signing children only (matches `SECRET_NAME_PATTERN`, so every other child loses it). */
export const ANDROID_PASSWORD_VARIABLE = 'KANDO_ANDROID_KEYSTORE_PASSWORD'
export const DEFAULT_KEYSTORE_FILE = '.android/kan-do-release.keystore'
export const DEFAULT_KEY_ALIAS = 'kan-do'
/** Variable that gives the APK its `versionName` (read by `src-tauri/gen/android/app/build.gradle.kts`). */
export const VERSION_NAME_VARIABLE = 'KANDO_ANDROID_VERSION_NAME'

const VERSION = /^(\d+\.\d+\.\d+)(?:-(alpha|beta)\.(0|[1-9]\d*))?$/
/** Pre-release number limits: alpha takes slots 1..29, beta 31..90, stable 99 (see `androidVersionCode`). */
const MAX_PRERELEASE = { alpha: 29, beta: 60 }
const STAGE_OFFSET = { alpha: 0, beta: 30 }
const STABLE_SLOT = 99
const MAX_VERSION_CODE = 2_100_000_000

/**
 * `0.27.0-beta.1` -> `{ ok, version, base, stage, n, tag, ... }`; `0.27.0` is stable. Anything else is refused.
 * @param {string} text
 * @returns {{ ok: true, version: string, base: string, major: number, minor: number, patch: number, stage: 'alpha' | 'beta' | 'stable', n: number }
 *   | { ok: false, reason: string }}
 */
export function parseAndroidVersion(text) {
  const match = VERSION.exec(text ?? '')
  const hint = 'Use X.Y.Z-beta.N (or X.Y.Z-alpha.N), e.g. 0.27.0-beta.1.'
  if (!match || !isPlainSemver(match[1])) return { ok: false, reason: `"${text ?? ''}" is not an Android release version. ${hint}` }
  const [major, minor, patch] = match[1].split('.').map(Number)
  const stage = match[2] ?? 'stable'
  const n = match[3] === undefined ? 0 : Number(match[3])
  if (stage !== 'stable' && (n < 1 || n > MAX_PRERELEASE[stage])) {
    return { ok: false, reason: `The ${stage} number must be 1 to ${MAX_PRERELEASE[stage]} (got ${n}): the versionCode has room for that many.` }
  }
  return { ok: true, version: text, base: match[1], major, minor, patch, stage, n }
}

/**
 * The Android `versionCode`: Tauri's own rule `major * 1_000_000 + minor * 1_000 + patch` (26000 for 0.26.0, what a
 * build gets without any setting), times 100, plus a stage slot: alpha.N = N, beta.N = 30 + N, stable = 99. So within one
 * app version alpha < beta < stable, every beta number is higher than the last, and the next app version is always higher
 * than every stage of the one before. Room: major up to 20, minor and patch below 1000.
 * @param {{ major: number, minor: number, patch: number, stage: 'alpha' | 'beta' | 'stable', n: number }} parsed
 * @returns {{ ok: true, code: number } | { ok: false, reason: string }}
 */
export function androidVersionCode({ major, minor, patch, stage, n }) {
  if (minor > 999 || patch > 999) return { ok: false, reason: 'Minor and patch must be below 1000 (Tauri\'s versionCode rule).' }
  const slot = stage === 'stable' ? STABLE_SLOT : STAGE_OFFSET[stage] + n
  const code = (major * 1_000_000 + minor * 1_000 + patch) * 100 + slot
  if (code < 1 || code > MAX_VERSION_CODE) return { ok: false, reason: `versionCode ${code} is outside 1..${MAX_VERSION_CODE}: the major version is too high for the scheme.` }
  return { ok: true, code }
}

/** `android-v0.27.0-beta.1`. Never starts with `v`. */
export function androidTag(version) {
  return `${ANDROID_TAG_PREFIX}${version}`
}

/** The version of an Android release tag, or null for any other tag. */
export function versionFromAndroidTag(tag) {
  return tag.startsWith(ANDROID_TAG_PREFIX) ? tag.slice(ANDROID_TAG_PREFIX.length) : null
}

/** `kan-do_0.27.0_android-beta1.apk`; stable: `kan-do_0.27.0_android.apk`. */
export function androidAssetName(parsed) {
  return `kan-do_${parsed.base}_android${parsed.stage === 'stable' ? '' : `-${parsed.stage}${parsed.n}`}.apk`
}

export function androidTitle(parsed) {
  return parsed.stage === 'stable' ? `Kan-do Android ${parsed.base}` : `Kan-do Android ${parsed.base} ${parsed.stage} ${parsed.n}`
}

export function androidNotesPath(version) {
  return `${ANDROID_NOTES_DIR}/${version}.md`
}

/**
 * The notes of an Android release: same Highlights format as the desktop ones (`release-notes/README.md`), a file per
 * release in `release-notes/android/` (the app bundles only `release-notes/[0-9]*.md`, so these never reach it).
 * @param {string} version
 * @param {{ readFile: (relative: string) => string }} io
 */
export function loadAndroidNotes(version, { readFile }) {
  const relative = androidNotesPath(version)
  let text
  try {
    text = readFile(relative)
  } catch {
    return { ok: false, body: '', reason: `${relative} is missing` }
  }
  if (!text.trim()) return { ok: false, body: '', reason: `${relative} is empty` }
  const parsed = parseReleaseNotes(text)
  if (!parsed.ok) return { ok: false, body: '', reason: parsed.errors.map(error => `${relative}:${error.line}: ${error.message}`).join('\n') }
  const summary = parsed.highlights ? `${parsed.highlights.en.length} highlight${parsed.highlights.en.length === 1 ? '' : 's'} (de + en)` : 'no highlights (None.)'
  return { ok: true, body: text, summary, stage: notesStage(text) }
}

/**
 * The versionCode of every published Android release tag, for the "higher than the last" check. Tags that are not
 * Android release versions are ignored.
 * @param {string[]} tags
 */
export function publishedCodes(tags) {
  const codes = []
  for (const tag of tags) {
    const version = versionFromAndroidTag(tag.trim())
    const parsed = version === null ? null : parseAndroidVersion(version)
    if (!parsed?.ok) continue
    const code = androidVersionCode(parsed)
    if (code.ok) codes.push(code.code)
  }
  return codes
}

/**
 * @typedef {object} AndroidFacts
 * @property {string} version requested version text
 * @property {{ packageJson: string | null, tauriConf: string | null }} appVersions
 * @property {string} branch
 * @property {string[]} dirtyFiles
 * @property {number} behind commits `origin/main` has that HEAD lacks
 * @property {{ exists: boolean, draft: boolean }} release the GitHub release for the tag
 * @property {boolean} tagTaken the tag exists locally or on origin
 * @property {number[]} existingCodes versionCodes of the published Android releases
 * @property {boolean} ghAuthenticated
 * @property {{ ok: boolean, body?: string, reason?: string, summary?: string, stage?: string | null }} notes
 * @property {string[]} missingTools build tools that were not found (apksigner, zipalign, aapt2, keytool)
 * @property {{ path: string, file: boolean, password: boolean }} keystore only existence, never a value
 */

/**
 * One clear message per refusal, nothing else printed with it (same shape as `runChecks` of the desktop release).
 * @param {AndroidFacts} facts
 * @param {{ dryRun?: boolean }} [options]
 * @returns {import('./preflight.mjs').Check[]}
 */
export function runAndroidChecks(facts, { dryRun = false } = {}) {
  /** @type {import('./preflight.mjs').Check[]} */
  const checks = []
  const add = (id, label, ok, message) => checks.push({ id, label, ok, ...(ok ? {} : { message }) })
  const parsed = parseAndroidVersion(facts.version)

  add('version', 'version is X.Y.Z-beta.N (or alpha)', parsed.ok, parsed.ok ? '' : parsed.reason)
  if (parsed.ok) {
    add('stage', `stage ${parsed.stage} may be published`, PUBLISHABLE_STAGES.includes(parsed.stage),
      `Only alpha and beta Android releases are published for now (got ${parsed.stage}): a stable one is a decision about the update channel, `
      + 'not made yet (docs/release-android.md, "Stable").')
    const app = facts.appVersions.packageJson
    add('appVersion', `app version is ${parsed.base}`, app === parsed.base && facts.appVersions.tauriConf === parsed.base,
      `The app on this checkout is ${app ?? 'unknown'} (package.json) / ${facts.appVersions.tauriConf ?? 'unknown'} (tauri.conf.json), `
      + `so the release must be ${app ?? 'X.Y.Z'}-beta.N: the APK is built from this tree and carries its version (the version files are never bumped by an Android release).`)
    const code = androidVersionCode(parsed)
    add('versionCode', code.ok ? `versionCode ${code.code}` : 'versionCode', code.ok, code.ok ? '' : code.reason)
    if (code.ok) {
      const highest = facts.existingCodes.length ? Math.max(...facts.existingCodes) : 0
      add('codeGreater', 'versionCode higher than every published Android release', code.code > highest,
        `versionCode ${code.code} is not higher than the published ${highest}: an installed APK would refuse it as a downgrade. Pick the next beta number.`)
    }
  }
  add('branch', 'on main', facts.branch === 'main', `Releases are cut from main (you are on "${facts.branch}").`)
  const dirty = facts.dirtyFiles
  add('clean', 'working tree clean', dirty.length === 0,
    `The working tree has uncommitted changes (${dirty.slice(0, 3).join(', ')}${dirty.length > 3 ? ', ...' : ''}). Commit or stash them first.`)
  add('behind', 'up to date with origin/main', facts.behind === 0, `main is ${facts.behind} commit(s) behind origin/main. Pull first.`)
  add('tag', `tag ${androidTag(facts.version)} not taken`, !facts.tagTaken && (!facts.release.exists || facts.release.draft),
    `${androidTag(facts.version)} already exists (as a tag or a published release). Pick the next beta number.`)
  add('gh', 'gh authenticated', facts.ghAuthenticated, 'gh is not authenticated. Run "gh auth login".')
  add('notes', `${androidNotesPath(facts.version)} valid${facts.notes.summary ? ` (${facts.notes.summary})` : ''}`, facts.notes.ok,
    `Release notes are not ready:\n${facts.notes.reason ?? androidNotesPath(facts.version)}\nSee release-notes/README.md ("Android").`)
  if (parsed.ok) {
    add('notesStage', `stage ${parsed.stage} recorded in the notes`, facts.notes.stage === parsed.stage,
      `${androidNotesPath(facts.version)} must record the stage of this release: add the line "Stage: ${parsed.stage}" (under "## Fixes").`)
  }
  add('tools', 'Android build tools found', facts.missingTools.length === 0,
    `Not found: ${facts.missingTools.join(', ')}. Install the toolchain of scripts/android-env.sh (docs/features/android-boox-spike.md).`)
  add('keystore', `release keystore ${facts.keystore.path}`, facts.keystore.file,
    `The release keystore ${facts.keystore.path} does not exist. Create it once (docs/release-android.md, "One-time setup"), `
    + 'or point KANDO_ANDROID_KEYSTORE at it. An agent never creates it.')
  add('keystorePassword', 'keystore password available', facts.keystore.password,
    `The keystore password is not available. Store it in the Keychain as "${KEYCHAIN_ANDROID_PASSWORD_SERVICE}" or set ${ANDROID_PASSWORD_VARIABLE} (docs/release-android.md).`)
  if (dryRun && parsed.ok) checks.push({ id: 'dryRun', ok: true, skipped: true, label: 'dry run: the keystore is only looked for, never opened' })
  return checks
}

/** Environment of the build child: the version name only; the secrets are dropped by the caller (`neutralEnv`). */
export function buildOverlay(code) {
  return JSON.stringify({ bundle: { android: { versionCode: code } } })
}

/** The command line of the build: the existing `scripts/android-build.sh`, with the versionCode override. */
export function buildStep(code) {
  return { id: 'build', title: 'Build the arm64 release APK (debug-signed intermediate)', cmd: 'bash', args: ['scripts/android-build.sh', '--config', buildOverlay(code)] }
}

/** `zipalign` then `apksigner sign`; the password goes in through the variable named in `env:`, never in an argument. */
export function signSteps({ apksigner, zipalign, input, aligned, output, keystore, alias }) {
  return [
    { id: 'align', title: 'Align the APK (4 bytes, before signing)', cmd: zipalign, args: ['-f', '-p', '4', input, aligned] },
    {
      id: 'sign', title: 'Sign with the release keystore (the password reaches this child only)', cmd: apksigner,
      args: ['sign', '--ks', keystore, '--ks-key-alias', alias, '--ks-pass', `env:${ANDROID_PASSWORD_VARIABLE}`, '--key-pass', `env:${ANDROID_PASSWORD_VARIABLE}`, '--out', output, aligned],
    },
    { id: 'alignCheck', title: 'Check the alignment of the signed APK', cmd: zipalign, args: ['-c', '-p', '4', output] },
    { id: 'verify', title: 'Verify the signature and print the certificate digest', cmd: apksigner, args: ['verify', '--verbose', '--print-certs', output] },
  ]
}

/** `keytool -list` with the password read from the environment: proves the file opens and holds the alias before the long build. */
export function keystoreCheckStep({ keytool, keystore, alias }) {
  return { id: 'keystoreOpen', title: 'Open the keystore (password from the environment)', cmd: keytool, args: ['-list', '-keystore', keystore, '-alias', alias, `-storepass:env`, ANDROID_PASSWORD_VARIABLE] }
}

/**
 * The publish order: a draft first, the APK, a read-back, and only then the release is published as a pre-release.
 * Every step that creates or changes the release says `--prerelease` and `--latest=false`: this release is never the
 * "latest" one the desktop updater and the download link read.
 * @param {{ tag: string, title: string, notesFile: string, apk: string, sha: string }} input
 */
export function publishSteps({ tag, title, notesFile, apk, sha }) {
  return [
    { id: 'draft', title: 'Create the draft pre-release', cmd: 'gh', args: ['release', 'create', tag, '--repo', REPO, '--draft', '--prerelease', '--latest=false', '--target', sha, '--title', title, '--notes-file', notesFile] },
    { id: 'upload', title: 'Upload the APK', cmd: 'gh', args: ['release', 'upload', tag, '--repo', REPO, apk] },
    { id: 'publish', title: 'Publish the pre-release (never latest)', cmd: 'gh', args: ['release', 'edit', tag, '--repo', REPO, '--draft=false', '--prerelease', '--latest=false'] },
    { id: 'url', title: 'Read the published release URL', cmd: 'gh', args: ['release', 'view', tag, '--repo', REPO, '--json', 'url', '--jq', '.url'] },
  ]
}

/**
 * `apksigner verify --verbose --print-certs` output.
 * @param {string} output
 */
export function parseApksignerVerify(output) {
  const scheme = name => new RegExp(`^Verified using ${name}[^:\\n]*: true`, 'm').test(output)
  const digest = /^Signer #1 certificate SHA-256 digest: *([0-9a-f]{64})\s*$/im.exec(output)?.[1] ?? null
  return {
    verified: /^Verifies\s*$/m.test(output),
    v2: scheme('v2 scheme'),
    v3: scheme('v3 scheme'),
    signers: Number(/^Number of signers: *(\d+)/m.exec(output)?.[1] ?? 0),
    sha256: digest,
    debugCertificate: /^Signer #1 certificate DN:.*Android Debug/im.test(output),
  }
}

/** What stops a signed APK from shipping; an empty list is a pass. @param {ReturnType<typeof parseApksignerVerify>} result */
export function signatureProblems(result) {
  const problems = []
  if (!result.verified) problems.push('apksigner does not verify the APK')
  if (!result.v2 && !result.v3) problems.push('the APK has no v2 or v3 signature (Android 11 and newer need one)')
  if (result.signers !== 1) problems.push(`expected one signer, found ${result.signers}`)
  if (result.debugCertificate) problems.push('the APK is signed with the debug certificate, not the release key')
  if (!result.sha256) problems.push('no certificate digest in the apksigner output')
  return problems
}

/** `aapt2 dump badging` output: package, versionCode, versionName and the native ABIs. @param {string} output */
export function parseBadging(output) {
  const pkg = /^package: name='([^']*)' versionCode='(\d+)' versionName='([^']*)'/m.exec(output)
  return {
    name: pkg?.[1] ?? null,
    versionCode: pkg ? Number(pkg[2]) : null,
    versionName: pkg?.[3] ?? null,
    abis: [...(/^native-code: (.*)$/m.exec(output)?.[1] ?? '').matchAll(/'([^']+)'/g)].map(match => match[1]),
  }
}

/** The built APK must carry exactly what the scheme says. @param {ReturnType<typeof parseBadging>} badging */
export function badgingProblems(badging, { code, versionName }) {
  const problems = []
  if (badging.name !== ANDROID_APPLICATION_ID) problems.push(`application id ${badging.name ?? 'unknown'}, expected ${ANDROID_APPLICATION_ID}`)
  if (badging.versionCode !== code) problems.push(`versionCode ${badging.versionCode ?? 'unknown'}, expected ${code} (the build ignored the override)`)
  if (badging.versionName !== versionName) problems.push(`versionName ${badging.versionName ?? 'unknown'}, expected ${versionName}`)
  if (badging.abis.length !== 1 || badging.abis[0] !== 'arm64-v8a') problems.push(`native code ${badging.abis.join(', ') || 'none'}, expected arm64-v8a only`)
  return problems
}

/** The newest `build-tools/<x.y.z>` directory name of a list, by version; null for an empty list. @param {string[]} names */
export function newestBuildTools(names) {
  const versions = names.filter(isPlainSemver).sort(compareSemver)
  return versions.length ? versions[versions.length - 1] : null
}

/** The release body: the notes verbatim plus the two public digests that identify the file and its signer. */
export function releaseBody(notes, { apkSha256, certSha256 }) {
  return `${notes.replace(/\s+$/, '')}\n\nAPK SHA-256: ${apkSha256}\nSigning certificate SHA-256: ${certSha256}\n`
}
