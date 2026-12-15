// @vitest-environment node
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  ANDROID_PASSWORD_VARIABLE, androidAssetName, androidNotesPath, androidTag, androidTitle, androidVersionCode, badgingProblems,
  buildOverlay, buildStep, keystoreCheckStep, loadAndroidNotes, newestBuildTools, parseAndroidVersion, parseApksignerVerify,
  parseBadging, publishedCodes, publishSteps, releaseBody, runAndroidChecks, signatureProblems, signSteps, versionFromAndroidTag,
} from '../../scripts/release/android.mjs'
import { parseArgs } from '../../scripts/android-release.mjs'
import { loadReleaseNotes } from '../../scripts/release/notes.mjs'
import { neutralEnv } from '../../scripts/release/signing.mjs'

const root = resolve(__dirname, '../..')

function parsed(version: string) {
  const result = parseAndroidVersion(version)
  if (!result.ok) throw new Error(result.reason)
  return result
}

const NOTES = `## Highlights
### de
- **Titel.** Satz.
### en
- **Title.** Sentence.

## Fixes
- x
Stage: beta
`

type NotesFacts = { ok: boolean, body?: string, reason?: string, summary?: string, stage?: string | null }

const goodFacts = () => ({
  version: '0.27.0-beta.2',
  appVersions: { packageJson: '0.27.0', tauriConf: '0.27.0' },
  branch: 'main',
  dirtyFiles: [] as string[],
  behind: 0,
  release: { exists: false, draft: false },
  tagTaken: false,
  existingCodes: [2700031],
  ghAuthenticated: true,
  notes: { ok: true, body: NOTES, summary: '1 highlight (de + en)', stage: 'beta' } as NotesFacts,
  missingTools: [] as string[],
  keystore: { path: '/home/me/.android/kan-do-release.keystore', file: true, password: true },
})

const refusedIds = (facts: ReturnType<typeof goodFacts>, options = {}) => runAndroidChecks(facts, options).filter(check => !check.ok).map(check => check.id)
const messageOf = (facts: ReturnType<typeof goodFacts>, id: string) => runAndroidChecks(facts).find(check => check.id === id)?.message ?? ''

describe('parseAndroidVersion', () => {
  it('reads beta, alpha and stable versions', () => {
    expect(parsed('0.27.0-beta.1')).toMatchObject({ base: '0.27.0', stage: 'beta', n: 1, major: 0, minor: 27, patch: 0 })
    expect(parsed('1.2.3-alpha.12')).toMatchObject({ stage: 'alpha', n: 12 })
    expect(parsed('0.27.0')).toMatchObject({ stage: 'stable', n: 0 })
  })

  it.each(['', 'v0.27.0', '0.27', '0.27.0-beta', '0.27.0-beta.0', '0.27.0-beta.01', '0.27.0-rc.1', '0.27.0-beta.1+x', '00.27.0-beta.1', '0.27.0-beta.61', '0.27.0-alpha.30'])(
    'refuses "%s"', (text) => {
      expect(parseAndroidVersion(text).ok).toBe(false)
    })
})

describe('androidVersionCode', () => {
  it('is Tauri\'s rule times 100 plus a stage slot', () => {
    expect(androidVersionCode(parsed('0.27.0-beta.1'))).toEqual({ ok: true, code: 2700031 })
    expect(androidVersionCode(parsed('0.27.0-alpha.1'))).toEqual({ ok: true, code: 2700001 })
    expect(androidVersionCode(parsed('0.27.0'))).toEqual({ ok: true, code: 2700099 })
    expect(androidVersionCode(parsed('1.0.0-beta.60'))).toEqual({ ok: true, code: 100000090 })
  })

  it('keeps the order alpha < beta < stable, beta.N < beta.N+1, and every later app version above every stage of an earlier one', () => {
    const code = (version: string) => {
      const result = androidVersionCode(parsed(version))
      return result.ok ? result.code : -1
    }
    const ascending = ['0.27.0-alpha.1', '0.27.0-alpha.29', '0.27.0-beta.1', '0.27.0-beta.2', '0.27.0-beta.60', '0.27.0', '0.27.1-alpha.1', '0.27.1-beta.1', '0.27.1', '0.28.0-beta.1', '0.28.0', '1.0.0-beta.1', '1.0.0']
    const codes = ascending.map(code)
    expect(codes).toEqual([...codes].sort((a, b) => a - b))
    expect(new Set(codes).size).toBe(codes.length)
  })

  it('stays above what an unconfigured Tauri build gets (major * 1000000 + minor * 1000 + patch, 26000 for 0.26.0)', () => {
    expect(androidVersionCode(parsed('0.26.0-beta.1'))).toMatchObject({ code: 2600031 })
    expect(2600031).toBeGreaterThan(26000)
  })

  it('refuses what Android cannot hold', () => {
    expect(androidVersionCode({ ...parsed('0.27.0-beta.1'), minor: 1000 }).ok).toBe(false)
    expect(androidVersionCode({ ...parsed('0.27.0-beta.1'), major: 21 }).ok).toBe(false)
    expect(androidVersionCode(parsed('20.999.999')).ok).toBe(true)
  })
})

describe('tag and asset names', () => {
  it('never produces a v* tag, so release.yml and release.mjs ignore it', () => {
    for (const version of ['0.27.0-beta.1', '0.27.0-alpha.3', '0.27.0']) {
      const tag = androidTag(version)
      expect(tag).toBe(`android-v${version}`)
      expect(tag.startsWith('v')).toBe(false)
      expect(/^v\d+\.\d+\.\d+/.test(tag)).toBe(false)
    }
    const workflow = readFileSync(resolve(root, '.github/workflows/release.yml'), 'utf8')
    expect(workflow).toContain("tags: ['v*.*.*']")
  })

  it('names the asset and the title by stage', () => {
    expect(androidAssetName(parsed('0.27.0-beta.1'))).toBe('kan-do_0.27.0_android-beta1.apk')
    expect(androidAssetName(parsed('0.27.0-alpha.3'))).toBe('kan-do_0.27.0_android-alpha3.apk')
    expect(androidAssetName(parsed('0.27.0'))).toBe('kan-do_0.27.0_android.apk')
    expect(androidTitle(parsed('0.27.0-beta.1'))).toBe('Kan-do Android 0.27.0 beta 1')
    expect(androidNotesPath('0.27.0-beta.1')).toBe('release-notes/android/0.27.0-beta.1.md')
  })

  it('maps a tag back to its version, and only an Android tag', () => {
    expect(versionFromAndroidTag('android-v0.27.0-beta.1')).toBe('0.27.0-beta.1')
    expect(versionFromAndroidTag('v0.27.0')).toBeNull()
  })

  it('collects the versionCodes of the published Android releases and skips everything else', () => {
    expect(publishedCodes(['v0.27.0', 'android-v0.27.0-beta.1', 'android-v0.27.0-beta.2', 'android-vnonsense', 'nightly'])).toEqual([2700031, 2700032])
  })
})

describe('Android release notes', () => {
  it('reads release-notes/android/<version>.md and records its stage', () => {
    const seen: string[] = []
    const result = loadAndroidNotes('0.27.0-beta.1', { readFile: (path: string) => { seen.push(path); return NOTES } })
    expect(seen).toEqual(['release-notes/android/0.27.0-beta.1.md'])
    expect(result).toMatchObject({ ok: true, stage: 'beta', body: NOTES })
  })

  it('reports a missing, an empty and a malformed file', () => {
    expect(loadAndroidNotes('0.27.0-beta.1', { readFile: () => { throw new Error('no') } })).toMatchObject({ ok: false, reason: 'release-notes/android/0.27.0-beta.1.md is missing' })
    expect(loadAndroidNotes('0.27.0-beta.1', { readFile: () => '  \n' })).toMatchObject({ ok: false })
    expect(loadAndroidNotes('0.27.0-beta.1', { readFile: () => '## Fixes\n- x\n' }).reason).toContain('release-notes/android/0.27.0-beta.1.md:')
  })

  it('the Android notes of the repo parse like the desktop ones and never sit where the app bundles notes', () => {
    const file = loadAndroidNotes('0.27.0-beta.1', { readFile: relative => readFileSync(resolve(root, relative), 'utf8') })
    expect(file).toMatchObject({ ok: true, stage: 'beta' })
    expect(loadReleaseNotes('0.27.0-beta.1', { root }).ok).toBe(false) // no such desktop file
  })

  it('appends the two public digests to the body', () => {
    expect(releaseBody('text\n\n', { apkSha256: 'a'.repeat(64), certSha256: 'b'.repeat(64) })).toBe(`text\n\nAPK SHA-256: ${'a'.repeat(64)}\nSigning certificate SHA-256: ${'b'.repeat(64)}\n`)
  })
})

describe('preflight', () => {
  it('passes a clean beta on main', () => {
    expect(refusedIds(goodFacts())).toEqual([])
  })

  it('refuses a stable version (only alpha and beta are published) with a reason', () => {
    const facts = { ...goodFacts(), version: '0.27.0', notes: { ...goodFacts().notes, stage: 'stable' } }
    expect(refusedIds(facts)).toEqual(['stage'])
    expect(messageOf(facts, 'stage')).toContain('stable')
  })

  it('refuses a malformed version before anything else is derived', () => {
    const facts = { ...goodFacts(), version: 'v0.27.0' }
    expect(refusedIds(facts)).toContain('version')
    expect(runAndroidChecks(facts).some(check => check.id === 'versionCode')).toBe(false)
  })

  it('names each refusal: branch, tree, behind, tag, gh, notes, stage line, tools', () => {
    const facts = {
      ...goodFacts(),
      branch: 'feature',
      dirtyFiles: ['a', 'b', 'c', 'd'],
      behind: 3,
      tagTaken: true,
      ghAuthenticated: false,
      notes: { ok: false, reason: 'release-notes/android/0.27.0-beta.2.md is missing', stage: null },
      missingTools: ['apksigner', 'aapt2'],
    }
    expect(refusedIds(facts)).toEqual(['branch', 'clean', 'behind', 'tag', 'gh', 'notes', 'notesStage', 'tools'])
    expect(messageOf(facts, 'branch')).toBe('Releases are cut from main (you are on "feature").')
    expect(messageOf(facts, 'clean')).toContain('a, b, c, ...')
    expect(messageOf(facts, 'behind')).toContain('3 commit(s)')
    expect(messageOf(facts, 'tag')).toContain('android-v0.27.0-beta.2')
    expect(messageOf(facts, 'notes')).toContain('is missing')
    expect(messageOf(facts, 'notesStage')).toContain('Stage: beta')
    expect(messageOf(facts, 'tools')).toBe('Not found: apksigner, aapt2. Install the toolchain of scripts/android-env.sh (docs/features/android-boox-spike.md).')
  })

  it('refuses a version that differs from the app version, since no version file is bumped', () => {
    const facts = { ...goodFacts(), appVersions: { packageJson: '0.26.0', tauriConf: '0.26.0' } }
    expect(refusedIds(facts)).toEqual(['appVersion'])
    expect(messageOf(facts, 'appVersion')).toContain('0.26.0-beta.N')
    expect(refusedIds({ ...goodFacts(), appVersions: { packageJson: '0.27.0', tauriConf: '0.26.0' } })).toEqual(['appVersion'])
  })

  it('refuses a versionCode that is not higher than a published one (a downgrade would not install)', () => {
    const facts = { ...goodFacts(), version: '0.27.0-beta.1', existingCodes: [2700031] }
    expect(refusedIds(facts)).toEqual(['codeGreater'])
    expect(messageOf(facts, 'codeGreater')).toContain('2700031')
    expect(refusedIds({ ...goodFacts(), version: '0.27.0-beta.2', existingCodes: [2700031, 2600099] })).toEqual([])
  })

  it('lets a stale draft of the same tag be replaced, but not a published release or an existing tag', () => {
    expect(refusedIds({ ...goodFacts(), release: { exists: true, draft: true } })).toEqual([])
    expect(refusedIds({ ...goodFacts(), release: { exists: true, draft: false } })).toEqual(['tag'])
  })

  it('refuses a missing keystore and a missing password with the way to fix them, and says an agent never creates it', () => {
    const facts = { ...goodFacts(), keystore: { path: '/k/store', file: false, password: false } }
    expect(refusedIds(facts)).toEqual(['keystore', 'keystorePassword'])
    expect(messageOf(facts, 'keystore')).toContain('/k/store')
    expect(messageOf(facts, 'keystore')).toContain('An agent never creates it')
    expect(messageOf(facts, 'keystorePassword')).toContain('kan-do-android-keystore-password')
    expect(messageOf(facts, 'keystorePassword')).toContain(ANDROID_PASSWORD_VARIABLE)
  })

  it('a dry run adds the note that the keystore is never opened', () => {
    expect(runAndroidChecks(goodFacts(), { dryRun: true }).some(check => check.id === 'dryRun')).toBe(true)
    expect(runAndroidChecks(goodFacts()).some(check => check.id === 'dryRun')).toBe(false)
  })
})

describe('arguments', () => {
  it('parses the version and flags', () => {
    expect(parseArgs(['0.27.0-beta.1'], {})).toMatchObject({ version: '0.27.0-beta.1', dryRun: false, skipVerify: false, error: '' })
    expect(parseArgs(['0.27.0-beta.1', '--dry-run', '--skip-verify'], {})).toMatchObject({ dryRun: true, skipVerify: true })
  })

  it('treats npm swallowing --dry-run as a dry run, never as a real one', () => {
    expect(parseArgs(['0.27.0-beta.1'], { npm_config_dry_run: 'true' }).dryRun).toBe(true)
  })

  it('refuses a missing version, an unknown option and an extra argument', () => {
    expect(parseArgs([], {}).error).toContain('Usage')
    expect(parseArgs(['0.27.0-beta.1', '--stage', 'beta'], {}).error).toContain('Unknown option')
    expect(parseArgs(['0.27.0-beta.1', '0.27.0'], {}).error).toContain('Unexpected argument')
  })
})

describe('commands', () => {
  const paths = { apksigner: '/bt/apksigner', zipalign: '/bt/zipalign', input: '/in.apk', aligned: '/s/aligned.apk', output: '/s/out.apk', keystore: '/k/store', alias: 'kan-do' }

  it('hands the password to apksigner and keytool by variable name only, never as an argument', () => {
    const steps = [...signSteps(paths), keystoreCheckStep({ keytool: '/jdk/keytool', keystore: '/k/store', alias: 'kan-do' })]
    const sign = steps.find(step => step.id === 'sign')!
    expect(sign.args).toEqual(expect.arrayContaining(['--ks-pass', `env:${ANDROID_PASSWORD_VARIABLE}`, '--key-pass', `env:${ANDROID_PASSWORD_VARIABLE}`]))
    expect(steps.find(step => step.id === 'keystoreOpen')!.args).toEqual(expect.arrayContaining(['-storepass:env', ANDROID_PASSWORD_VARIABLE]))
    for (const step of steps) {
      expect(step.args.join(' ')).not.toMatch(/--ks-pass(?!\s+env:)/)
      expect(step.args).not.toContain('-storepass')
      expect(step.args).not.toContain('--ks-pass-file')
    }
  })

  it('aligns before signing, then checks alignment and the signature of the signed file', () => {
    expect(signSteps(paths).map(step => step.id)).toEqual(['align', 'sign', 'alignCheck', 'verify'])
    expect(signSteps(paths)[0]!.args).toEqual(['-f', '-p', '4', '/in.apk', '/s/aligned.apk'])
    expect(signSteps(paths)[3]!.args).toEqual(['verify', '--verbose', '--print-certs', '/s/out.apk'])
  })

  it('the variable that carries the password is dropped from every other child by the neutral environment', () => {
    const env = neutralEnv({ PATH: '/bin', [ANDROID_PASSWORD_VARIABLE]: 'secret', KANDO_ANDROID_KEYSTORE: '/k/store' })
    expect(env).toEqual({ PATH: '/bin', KANDO_ANDROID_KEYSTORE: '/k/store' })
  })

  it('builds with the existing script and a versionCode override, and no password in it', () => {
    const step = buildStep(2700031)
    expect(step).toMatchObject({ cmd: 'bash', args: ['scripts/android-build.sh', '--config', '{"bundle":{"android":{"versionCode":2700031}}}'] })
    expect(JSON.parse(buildOverlay(2700031)).bundle.android.versionCode).toBe(2700031)
  })

  it('publishes a draft first, then the APK, then a pre-release that is never latest, and runs nothing for the desktop', () => {
    const steps = publishSteps({ tag: 'android-v0.27.0-beta.1', title: 'T', notesFile: '/s/notes.md', apk: '/s/a.apk', sha: 'abc' })
    expect(steps.map(step => step.id)).toEqual(['draft', 'upload', 'publish', 'url'])
    const draft = steps.find(step => step.id === 'draft')!
    const publish = steps.find(step => step.id === 'publish')!
    expect(draft.args).toEqual(expect.arrayContaining(['--draft', '--prerelease', '--latest=false', '--target', 'abc', '--notes-file', '/s/notes.md']))
    expect(publish.args).toEqual(expect.arrayContaining(['--draft=false', '--prerelease', '--latest=false']))
    for (const step of steps) {
      expect(step.cmd).toBe('gh')
      expect(step.args.join(' ')).not.toMatch(/--latest(?!=false)/)
      expect(step.args.join(' ')).not.toContain('web-deploy')
    }
    for (const step of [draft, publish]) expect(step.args.includes('--prerelease')).toBe(true)
  })

  it('the script never calls the web deploy or the desktop release', () => {
    const script = readFileSync(resolve(root, 'scripts/android-release.mjs'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
    expect(script).not.toMatch(/web-deploy/)
    expect(script).not.toMatch(/--latest['"\s]/)
    expect(script).not.toMatch(/(?:run|capture|spawnSync)\([^)]*release\.mjs/)
  })

  it('picks the newest build-tools directory by version', () => {
    expect(newestBuildTools(['35.0.0', '36.0.0', '9.0.0', 'junk'])).toBe('36.0.0')
    expect(newestBuildTools([])).toBeNull()
  })
})

// Real output of `apksigner verify --verbose --print-certs` and `aapt2 dump badging` (the public Android debug certificate).
const VERIFY_OUTPUT = `Verifies
Verified using v1 scheme (JAR signing): false
Verified using v2 scheme (APK Signature Scheme v2): true
Verified using v3 scheme (APK Signature Scheme v3): true
Verified using v3.1 scheme (APK Signature Scheme v3.1): false
Verified using v4 scheme (APK Signature Scheme v4): false
Verified for SourceStamp: false
Number of signers: 1
Signer #1 certificate DN: CN=Android Debug, O=Android, C=US
Signer #1 certificate SHA-256 digest: 0d16e924e4a7abd11b359532649fea11ca9ae32e5b668889b5a19b0577615e29
Signer #1 certificate SHA-1 digest: 88a25b1a0d9753f639aceb88150f3ae19603926c
`
const BADGING_OUTPUT = `package: name='io.github.jaylouiz.kando' versionCode='2700031' versionName='0.27.0-beta.1' platformBuildVersionName='17' platformBuildVersionCode='37' compileSdkVersion='37' compileSdkVersionCodename='17'
sdkVersion:'24'
native-code: 'arm64-v8a'
`

describe('apksigner and aapt2 output', () => {
  it('reads the verdict, the schemes, the signer count and the SHA-256 digest', () => {
    expect(parseApksignerVerify(VERIFY_OUTPUT)).toEqual({
      verified: true, v2: true, v3: true, signers: 1, debugCertificate: true,
      sha256: '0d16e924e4a7abd11b359532649fea11ca9ae32e5b668889b5a19b0577615e29',
    })
  })

  it('refuses the debug certificate, a failed verify, no v2/v3 scheme, two signers and a missing digest', () => {
    const release = parseApksignerVerify(VERIFY_OUTPUT.replace('CN=Android Debug, O=Android, C=US', 'CN=Kan-do'))
    expect(signatureProblems(release)).toEqual([])
    expect(signatureProblems(parseApksignerVerify(VERIFY_OUTPUT))).toEqual(['the APK is signed with the debug certificate, not the release key'])
    expect(signatureProblems(parseApksignerVerify('DOES NOT VERIFY\nERROR: bad'))).toEqual(expect.arrayContaining(['apksigner does not verify the APK']))
    const v1Only = parseApksignerVerify(VERIFY_OUTPUT.replace('v2 scheme (APK Signature Scheme v2): true', 'v2 scheme (APK Signature Scheme v2): false').replace('v3 scheme (APK Signature Scheme v3): true', 'v3 scheme (APK Signature Scheme v3): false').replace('CN=Android Debug', 'CN=K'))
    expect(signatureProblems(v1Only)).toEqual([expect.stringContaining('no v2 or v3 signature')])
    expect(signatureProblems({ ...release, signers: 2 })).toEqual(['expected one signer, found 2'])
    expect(signatureProblems({ ...release, sha256: null })).toEqual(['no certificate digest in the apksigner output'])
  })

  it('reads the badging and checks it against the scheme', () => {
    const badging = parseBadging(BADGING_OUTPUT)
    expect(badging).toEqual({ name: 'io.github.jaylouiz.kando', versionCode: 2700031, versionName: '0.27.0-beta.1', abis: ['arm64-v8a'] })
    expect(badgingProblems(badging, { code: 2700031, versionName: '0.27.0-beta.1' })).toEqual([])
    expect(badgingProblems(badging, { code: 2700032, versionName: '0.27.0-beta.2' })).toEqual([
      expect.stringContaining('versionCode 2700031, expected 2700032'),
      'versionName 0.27.0-beta.1, expected 0.27.0-beta.2',
    ])
    expect(badgingProblems(parseBadging(BADGING_OUTPUT.replace("'arm64-v8a'", "'arm64-v8a' 'x86_64'")), { code: 2700031, versionName: '0.27.0-beta.1' })).toEqual([expect.stringContaining('arm64-v8a only')])
  })
})
