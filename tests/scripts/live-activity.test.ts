// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { atLeast, bundleFacts, plistFor, skipReason } from '../../scripts/live-activity/core.mjs'

const read = (path: string) => readFileSync(resolve(__dirname, '../..', path), 'utf8')
const base = { identifier: 'app.id', version: '1.2.3', bundle: { macOS: { signingIdentity: '-' } } }

describe('the Live Activity extension build (ADR 026)', () => {
  it('compares SDK versions by number', () => {
    expect(['27.3', '27.3.1', '27.10', '28.0'].map(v => atLeast(v, [27, 3]))).toEqual([true, true, true, true])
    expect(['27.2', '26.5', '27', ''].map(v => atLeast(v, [27, 3]))).toEqual([false, false, false, false])
  })

  it('takes identifier, version and identity from the app that is being bundled', () => {
    expect(bundleFacts(base, {})).toEqual({ identifier: 'app.id', version: '1.2.3', build: '1.2.3', arch: 'arm64', identity: '-' })
    const env = { TAURI_CONFIG: JSON.stringify({ identifier: 'app.id.next', bundle: { macOS: { bundleVersion: '7' } } }), APPLE_SIGNING_IDENTITY: 'Developer ID Application: X (T)', TAURI_ENV_ARCH: 'aarch64' }
    expect(bundleFacts(base, env)).toEqual({ identifier: 'app.id.next', version: '1.2.3', build: '7', arch: 'arm64', identity: 'Developer ID Application: X (T)' })
  })

  it('fills in the whole Info.plist', () => {
    const plist = plistFor(read('src-tauri/live-activity/Info.plist'), { identifier: 'app.id', version: '1.2.3', build: '7' })
    expect(plist).toContain('<string>app.id.live-activity</string>')
    expect(plist).not.toMatch(/BUNDLE_ID|SHORT_VERSION|BUILD_VERSION|<!--/)
  })

  it('names the reason when it cannot build, so a bundle never fails over it', () => {
    const mac = { platform: 'darwin', sdkOk: true, sdkVersion: '27.3', env: {} as Record<string, string> }
    expect(skipReason(mac)).toBeNull()
    expect(skipReason({ ...mac, platform: 'linux' })).toContain('Mac')
    expect(skipReason({ ...mac, sdkOk: false, sdkVersion: '26.5' })).toContain('26.5')
    expect(skipReason({ ...mac, env: { APPLE_CERTIFICATE: 'x' } })).toContain('APPLE_CERTIFICATE')
  })
})
