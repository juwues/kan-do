// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { FLOATING_NOW_STYLES, OVERLAY_ACTIONS } from '../../lib/nowWindow'

// Drift guard for the focus timer's Live Activity (ADR 026): one state and one set of names in TypeScript, Rust and
// Swift, none of which can import another.
const read = (path: string) => readFileSync(resolve(__dirname, '../..', path), 'utf8')
const rust = read('src-tauri/src/live_activity.rs')
const shared = read('src-tauri/live-activity/Shared.swift')
const widget = read('src-tauri/live-activity/Widget.swift')
const bridge = read('src-tauri/live-activity/Bridge.swift')

describe('live activity contract', () => {
  it('Rust writes exactly the fields Swift reads', () => {
    const struct = /pub struct Content \{([\s\S]*?)\n\}/.exec(rust)![1]!
    const written = [...struct.matchAll(/pub (\w+):/g)].map(m => m[1]!.replace(/_(\w)/g, (_, c: string) => c.toUpperCase()))
    const state = /struct ContentState[^{]*\{([\s\S]*?)\n\n/.exec(shared)![1]!
    expect(written.sort()).toEqual([...state.matchAll(/^\s+var (\w+): \w+\??$/gm)].map(m => m[1]!).sort())
    expect(written.length).toBeGreaterThan(5)
  })

  it('the buttons ask only for actions the app carries out', () => {
    const kinds = [...shared.matchAll(/NowActionHandler\.run\?\("([^"]+)"/g)].map(m => m[1])
    expect(kinds).toEqual(['toggle-pause', 'done'])
    for (const kind of kinds) expect(OVERLAY_ACTIONS).toContain(kind)
  })

  it('the styles of the setting are the ones Rust reads', () => {
    const variants = /pub enum Style \{([\s\S]*?)\n\}/.exec(read('src-tauri/src/overlay.rs'))![1]!
    const names = [...variants.matchAll(/^\s+([A-Z]\w+),$/gm)].map(m => m[1]!.replace(/(?!^)([A-Z])/g, '-$1').toLowerCase())
    expect(names).toEqual([...FLOATING_NOW_STYLES])
  })

  it('the extension says what the app says', () => {
    for (const locale of ['de', 'en']) {
      const { pause, resume, done, paused } = (JSON.parse(read(`i18n/locales/${locale}.json`)) as { nowWindow: Record<string, string> }).nowWindow
      expect(widget).toContain(`static let ${locale} = Copy(pause: "${pause}", resume: "${resume}", done: "${done}", paused: "${paused}")`)
    }
  })

  it('app and extension share one module name and one bundle name', () => {
    expect(read('src-tauri/build.rs')).toContain('"-module-name", "KandoLiveActivity"')
    expect(read('scripts/live-activity.mjs')).toContain('\'-module-name\', \'KandoLiveActivity\'')
    expect(bridge).toContain('"KandoLiveActivity.appex"')
  })

  it('the direct app carries the extension, and the Mac App Store build leaves it out for now', () => {
    const files = JSON.parse(read('src-tauri/tauri.conf.json')).bundle.macOS.files
    const store = JSON.parse(read('src-tauri/app-store/tauri.conf.json'))
    for (const key of ['PlugIns', 'Resources/Metadata.appintents']) {
      expect(files[key]).toMatch(/^target\/live-activity\//)
      expect(store.bundle.macOS.files[key]).toBeNull()
    }
    expect(store.build.beforeBundleCommand).toBe('')
    expect(read('src-tauri/Info.plist')).toMatch(/<key>NSSupportsLiveActivities<\/key>\s*<true\/>/)
  })
})
