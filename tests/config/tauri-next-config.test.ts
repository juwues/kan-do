// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

// Kan-do Next (#953): the overlay `src-tauri/tauri.next.conf.json`, merged over `tauri.conf.json` by
// `cargo tauri build --config`, must give the internal test app its own identity and keep it away from every release path.

const root = resolve(__dirname, '../..')
const read = (path: string) => JSON.parse(readFileSync(resolve(root, path), 'utf8')) as Record<string, any>
const next = read('src-tauri/tauri.next.conf.json')
const base = read('src-tauri/tauri.conf.json')
const dev = read('src-tauri/tauri.dev.conf.json')
const rust = readFileSync(resolve(root, 'src-tauri/src/identifier_migration.rs'), 'utf8')

describe('Kan-do Next config overlay', () => {
  it('has its own identifier, the one Rust skips in the identifier migration', () => {
    expect(next.identifier).toBe('io.github.jaylouiz.kan-do.next')
    expect(next.identifier).not.toBe(base.identifier)
    expect(next.identifier).not.toBe(dev.identifier)
    expect(rust).toContain(`pub const NEXT_IDENTIFIER: &str = "${next.identifier}";`)
  })

  it('is named Kan-do Next', () => {
    expect(next.productName).toBe('Kan-do Next')
  })

  it('builds no updater artifacts, no DMG and switches the updater off', () => {
    expect(next.bundle.createUpdaterArtifacts).toBe(false)
    expect(next.bundle.targets).toEqual(['app'])
    // An empty key is the placeholder case of `updater::is_placeholder_pubkey`: every check answers `not-configured`
    expect(next.plugins.updater.pubkey).toBe('')
  })

  it('signs ad hoc only', () => {
    expect(next.bundle.macOS.signingIdentity).toBe('-')
    expect(JSON.stringify(next)).not.toMatch(/Developer ID|providerShortName|notar/i)
  })

  it('uses its own icon set, every file present', () => {
    expect(next.bundle.icon.length).toBe(base.bundle.icon.length)
    for (const icon of next.bundle.icon as string[]) {
      expect(icon.startsWith('icons/next/'), icon).toBe(true)
      expect(existsSync(resolve(root, 'src-tauri', icon)), icon).toBe(true)
    }
  })
})
