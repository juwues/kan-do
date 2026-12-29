// @vitest-environment node
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  buildConfig, buildNumber, bundleProblems, entitlementsFor, parseArgs, parseIdentities, pickIdentities, profileProblems,
  PRIVATE_SELECTORS, REQUIRED_ENTITLEMENTS, RESTRICTED_ENTITLEMENTS,
} from '../../scripts/app-store/core.mjs'

// The Mac App Store build (ADR 025): the decisions of `npm run app-store`, and the contract between its config files, the
// Rust constants and the frontend. A drift here shows up only after an upload, or as a user's data in the wrong container.

const root = resolve(__dirname, '../..')
const read = (path: string) => readFileSync(resolve(root, path), 'utf8')
const template = read('src-tauri/app-store/entitlements.plist')
const keysOf = (plist: string) => [...plist.replace(/<!--[\s\S]*?-->/g, '').matchAll(/<key>([^<]+)<\/key>/g)].map(match => match[1])

const APP = 'Apple Distribution: Some One (ABCDE12345)'
const INSTALLER = '3rd Party Mac Developer Installer: Some One (ABCDE12345)'
const identity = (name: string) => ({ hash: 'A'.repeat(40), name })

describe('arguments and build number', () => {
  it('reads the options and refuses unknown or incomplete ones', () => {
    expect(parseArgs(['--profile', 'x.provisionprofile', '--build', '7'])).toMatchObject({ profile: 'x.provisionprofile', build: '7', local: false })
    expect(() => parseArgs(['--upload'])).toThrow('unknown argument')
    expect(() => parseArgs(['--profile', '--dry-run'])).toThrow('needs a value')
    expect(() => parseArgs(['--debug'])).toThrow('--local')
  })

  it('makes a build number that grows with time and has no leading zero', () => {
    expect(buildNumber(null, new Date('2026-12-29T09:05:00Z'))).toBe('20261229.905')
    expect(buildNumber(null, new Date('2026-12-29T00:05:00Z'))).toBe('20261229.5')
    expect(buildNumber('1.2.3')).toBe('1.2.3')
    for (const bad of ['1.2.3.4', '01', 'beta']) expect(() => buildNumber(bad)).toThrow('--build')
  })
})

describe('certificates', () => {
  it('reads the Keychain list and picks the pair of one team', () => {
    const list = parseIdentities(`  1) ${'A'.repeat(40)} "${APP}"\n  2) ${'B'.repeat(40)} "${INSTALLER}"\n     2 valid identities found`)
    expect(pickIdentities(list)).toEqual({ app: APP, installer: INSTALLER, team: 'ABCDE12345' })
  })

  it('never takes a Developer ID certificate and says what is missing', () => {
    expect(() => pickIdentities([identity('Developer ID Application: Some One (ABCDE12345)')])).toThrow('no app certificate')
    expect(() => pickIdentities([identity(APP)])).toThrow('no installer certificate')
  })

  it('refuses to guess between teams, KANDO_TEAM_ID decides', () => {
    const both = [APP, INSTALLER, APP.replace('ABCDE12345', 'ZZZZZ12345'), INSTALLER.replace('ABCDE12345', 'ZZZZZ12345')].map(identity)
    expect(() => pickIdentities(both)).toThrow('more than one')
    expect(pickIdentities(both, 'ZZZZZ12345').team).toBe('ZZZZZ12345')
  })
})

describe('entitlements', () => {
  it('fills in team and app for the store', () => {
    const plist = entitlementsFor(template, { team: 'ABCDE12345', bundleId: 'a.b', local: false })
    expect(keysOf(plist).sort()).toEqual([...REQUIRED_ENTITLEMENTS, ...RESTRICTED_ENTITLEMENTS].sort())
    expect(plist).toContain('<string>ABCDE12345.a.b</string>')
    expect(plist).not.toMatch(/TEAM_ID|BUNDLE_ID|<!--/)
  })

  it('drops everything that needs a profile from a local build: macOS kills an ad-hoc app that claims it', () => {
    expect(keysOf(entitlementsFor(template, { team: '', bundleId: 'a.b', local: true })).sort()).toEqual([...REQUIRED_ENTITLEMENTS].sort())
  })
})

describe('profile and bundle checks', () => {
  const container = 'iCloud.x'
  const good = { Entitlements: { 'com.apple.application-identifier': 'T.a.b', 'com.apple.developer.icloud-container-identifiers': [container] }, ExpirationDate: '2027-12-01T00:00:00Z' }
  const want = { team: 'T', bundleId: 'a.b', container, now: new Date('2026-12-29') }

  it('accepts a fitting profile and names each misfit', () => {
    expect(profileProblems(good, want)).toEqual([])
    expect(profileProblems({ ...good, Entitlements: {} }, want)).toHaveLength(2)
    expect(profileProblems({ ...good, ProvisionedDevices: true }, want)[0]).toContain('not a Mac App Store')
    expect(profileProblems({ ...good, ExpirationDate: '2026-01-01T00:00:00Z' }, want)[0]).toContain('expired')
  })

  it('accepts a clean bundle and names private selectors, missing entitlements and quarantine', () => {
    const bundle = {
      entitlements: entitlementsFor(template, { team: 'T', bundleId: 'a.b', local: false }), binary: Buffer.from('clean'), local: false, bundleId: 'a.b', build: '1', quarantined: false,
      info: { CFBundleIdentifier: 'a.b', CFBundleVersion: '1', LSApplicationCategoryType: 'x', NSUbiquitousContainers: {} },
    }
    expect(bundleProblems(bundle)).toEqual([])
    expect(bundleProblems({ ...bundle, binary: Buffer.from(`..${PRIVATE_SELECTORS[0]}..`) })[0]).toContain('private selector')
    expect(bundleProblems({ ...bundle, entitlements: '' })).toHaveLength(REQUIRED_ENTITLEMENTS.length + RESTRICTED_ENTITLEMENTS.length)
    expect(bundleProblems({ ...bundle, quarantined: true })[0]).toContain('quarantine')
  })

  it('hands the profile to the bundler only when there is one', () => {
    expect(buildConfig({ build: '1', entitlements: 'e', profile: null, identity: '-' }).bundle.macOS).not.toHaveProperty('files')
    expect(buildConfig({ build: '1', entitlements: 'e', profile: 'p', identity: APP }).bundle.macOS.files).toEqual({ 'embedded.provisionprofile': 'p' })
  })
})

describe('contract of the store files', () => {
  const config = JSON.parse(read('src-tauri/app-store/tauri.conf.json'))
  const container = /ICLOUD_CONTAINER: &str = "([^"]+)"/.exec(read('src-tauri/src/mac_folder.rs'))![1]!

  it('names one iCloud container in Rust, the entitlements, the Info.plist and the frontend', () => {
    expect(container).toBe('iCloud.io.github.jaylouiz.kando')
    expect(template.split(`<string>${container}</string>`)).toHaveLength(3)
    expect(keysOf(read('src-tauri/app-store/Info.plist'))).toContain(container)
    expect(read('utils/appStore.ts')).toContain(container.replaceAll('.', '~'))
  })

  it('has its own bundle id, no updater and a category', () => {
    expect(config.identifier).not.toBe(JSON.parse(read('src-tauri/tauri.conf.json')).identifier)
    expect(config.bundle.createUpdaterArtifacts).toBe(false)
    expect(config.plugins.updater.pubkey).toBe('')
    expect(config.bundle.category).toBe('Productivity')
  })

  it('keeps the updater, single instance and devtools behind the `direct` feature, on by default', () => {
    const cargo = read('src-tauri/Cargo.toml')
    expect(cargo).toMatch(/default = \["direct"\]/)
    expect(cargo).toMatch(/direct = \["dep:tauri-plugin-updater", "dep:tauri-plugin-single-instance", "tauri\/devtools"\]/)
    expect(read('scripts/app-store.mjs')).toContain('\'--no-default-features\'')
  })
})
