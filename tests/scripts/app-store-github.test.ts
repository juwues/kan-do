// @vitest-environment node
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import { archiveInfo, exportOptions, iosProblems, keyFrom, KEY_VARIABLES, parseArgs, plistXml, publicLog } from '../../scripts/app-store/github.mjs'

// The store build on a GitHub Mac (ADR 027). A mistake shows only in a run that needs the maintainer's key, or as a leaked
// one, so the decisions of the script and the shape of the workflow are pinned here.

const root = resolve(__dirname, '../..')
const read = (path: string) => readFileSync(resolve(root, path), 'utf8')
const PEM = '-----BEGIN PRIVATE KEY-----\r\nabc\r\n-----END PRIVATE KEY-----'
const env = { ASC_KEY: PEM, ASC_KEY_ID: 'KEY1', ASC_ISSUER_ID: 'issuer', APPLE_TEAM_ID: 'ABCDE12345' }

describe('arguments and key', () => {
  it('takes one command and one platform', () => {
    expect(parseArgs(['upload', 'ios'])).toEqual({ command: 'upload', platform: 'ios' })
    for (const bad of [[], ['upload'], ['upload', 'tv'], ['send', 'mac'], ['archive', 'mac', 'x']]) expect(() => parseArgs(bad)).toThrow('usage')
  })

  it('names every missing value at once and refuses a wrong one', () => {
    expect(() => keyFrom({ ...env, ASC_KEY: '', APPLE_TEAM_ID: ' ' })).toThrow('ASC_KEY, APPLE_TEAM_ID')
    expect(() => keyFrom({ ...env, ASC_KEY: 'AuthKey_X.p8' })).toThrow('.p8')
    expect(() => keyFrom({ ...env, APPLE_TEAM_ID: 'Some One' })).toThrow('team ID')
    expect(keyFrom(env)).toMatchObject({ id: 'KEY1', team: 'ABCDE12345', pem: '-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----\n' })
  })
})

describe('files for Xcode', () => {
  it('writes a plist with every type it needs', () => {
    const xml = plistXml({ a: 'x & <y>', b: false, c: 2, d: ['e'], f: new Date('2027-01-01T10:00:00.123Z') })
    for (const part of ['<string>x &amp; &lt;y&gt;</string>', '<false/>', '<integer>2</integer>', '<array><string>e</string></array>', '<date>2027-01-01T10:00:00Z</date>']) expect(xml).toContain(part)
  })

  it('describes the Mac app and asks Apple for the signature', () => {
    const info = { CFBundleIdentifier: 'a.b', CFBundleShortVersionString: '1.0.0', CFBundleVersion: '7' }
    expect(archiveInfo({ name: 'Kan-do', info }).ApplicationProperties).toMatchObject({ ApplicationPath: 'Applications/Kan-do.app', CFBundleVersion: '7' })
    expect(exportOptions({ team: 'T', destination: 'upload' })).toMatchObject({ method: 'app-store-connect', signingStyle: 'automatic', manageAppVersionAndBuildNumber: false })
  })
})

describe('iOS app', () => {
  const good = { info: { CFBundleIdentifier: 'a.b', CFBundleShortVersionString: '1.0.0', CFBundleVersion: '7', ITSAppUsesNonExemptEncryption: false }, bundleId: 'a.b', version: '1.0.0', build: '7', privacyManifest: true }

  it('accepts a fitting app and names each misfit', () => {
    expect(iosProblems(good)).toEqual([])
    expect(iosProblems({ ...good, build: '8', privacyManifest: false })).toHaveLength(2)
    expect(iosProblems({ ...good, info: {} })).toHaveLength(4)
  })

  it('bundles the privacy manifest, and has no entitlement that an unsigned archive would lose', () => {
    expect(read('src-tauri/gen/apple/app.xcodeproj/project.pbxproj')).toContain('PrivacyInfo.xcprivacy in Resources */,')
    expect(read('src-tauri/gen/apple/project.yml')).toContain('path: PrivacyInfo.xcprivacy')
    expect(read('src-tauri/gen/apple/app_iOS/app_iOS.entitlements')).toContain('<dict/>')
  })
})

describe('public log', () => {
  it('keeps the reason and drops names, teams and addresses', () => {
    const log = publicLog([
      'noise', 'error: exportArchive No signing certificate', 'Team "Some One" has no "Apple Distribution: Some One (ABCDE12345)"',
      '3rd Party Mac Developer Installer: Some One (X) error: bad', 'error: some.one@example.org', '** EXPORT FAILED **', '** EXPORT FAILED **',
    ].join('\n'))
    expect(log.join('\n')).not.toMatch(/Some One|example\.org|noise/)
    expect(log[0]).toContain('No signing certificate')
    expect(log.filter(line => line.includes('EXPORT FAILED'))).toHaveLength(1)
  })
})

describe('app-store.yml', () => {
  interface Job { 'if'?: string, 'environment'?: string, 'permissions': Record<string, string>, 'steps': { run?: string, env?: Record<string, string> }[] }
  const text = read('.github/workflows/app-store.yml')
  const doc = parse(text) as { on: Record<string, unknown>, permissions: unknown, env: Record<string, string>, jobs: Record<string, Job> }

  it('starts by hand or by a label, never by a push or a tag', () => {
    expect(Object.keys(doc.on).sort()).toEqual(['pull_request', 'workflow_dispatch'])
    expect(doc.on.pull_request).toEqual({ types: ['labeled'] })
    expect(doc.permissions).toEqual({})
  })

  it('keeps the key in the last step of the approved job, out of reach of a pull request and of npm and cargo', () => {
    const { select, build, upload } = doc.jobs
    expect(upload!.environment).toBe('app-store')
    expect(upload!.if).toBe("github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/main'")
    expect(JSON.stringify([select, build])).not.toContain('secrets.')
    const last = upload!.steps.at(-1)!
    expect(JSON.stringify(upload!.steps.slice(0, -1))).not.toContain('secrets.')
    expect([...JSON.stringify(last).matchAll(/secrets\.([A-Z_]+)/g)].map(match => match[1]).sort()).toEqual([...KEY_VARIABLES].sort())
    expect(upload!.steps.map(step => step.run ?? '').join('\n')).not.toMatch(/npm|cargo/)
    for (const job of [select, build, upload]) expect(Object.values(job!.permissions)).not.toContain('write')
  })

  it('puts no input into shell code', () => {
    for (const job of Object.values(doc.jobs)) for (const step of job.steps) expect(step.run ?? '').not.toContain('${{')
  })

  it('pins the Tauri CLI of the release', () => {
    expect(doc.env.TAURI_CLI_VERSION).toBe((parse(read('.github/workflows/release.yml')) as typeof doc).env.TAURI_CLI_VERSION)
  })
})
