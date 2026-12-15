// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { buildManifest, catalogFiles, loadCatalogEntries } from '../../../scripts/ui-manifest.mjs'
import type { CatalogEntry } from '~/catalog/types'
import { entryProblems, missingEntries } from '~/dev-tools/ui-catalog/validateEntry'
import { entryExamples, type ManifestRow } from '~/dev-tools/ui-catalog/catalogModel'
import de from '~/i18n/locales/de.json'
import en from '~/i18n/locales/en.json'

const ROOT = resolve(__dirname, '../../..')
const manifest = buildManifest() as ManifestRow[]
const loaded = loadCatalogEntries() as { path: string, entry: CatalogEntry }[]

function keysOf(messages: Record<string, unknown>, prefix = ''): string[] {
  return Object.entries(messages).flatMap(([key, value]) =>
    value && typeof value === 'object' ? keysOf(value as Record<string, unknown>, `${prefix}${key}.`) : [`${prefix}${key}`])
}
const locales = { de: new Set(keysOf(de)), en: new Set(keysOf(en)) }
const fixtureNames = readdirSync(join(ROOT, 'dev-tools/ui-catalog/fixtures')).filter(name => name.endsWith('.ts')).map(name => name.replace(/\.ts$/, ''))
const sampleNames = readdirSync(join(ROOT, 'dev-tools/ui-catalog/samples')).filter(name => name.endsWith('.vue')).map(name => name.replace(/\.vue$/, ''))

function files(dir: string, accept: (name: string) => boolean): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (name === 'node_modules' || name.startsWith('.')) return []
    return statSync(path).isDirectory() ? files(path, accept) : accept(name) ? [path] : []
  })
}

describe('content labels describe their sample (#1202)', () => {
  const entryOf = (name: string) => loaded.find(l => l.entry.component === name)!.entry

  it('a sample that is no stress case is a variant, not a content case', () => {
    expect(entryOf('UKbd').content ?? []).toEqual([])
    expect(entryOf('TaskCarryOverDots').content ?? []).toEqual([])
    expect((entryOf('UAlert').content ?? []).map(example => `${example.id}:${example.case}`)).toEqual(['long-text:long-text'])
    expect(entryOf('UKbd').variants?.map(example => example.id)).toContain('combo')
    expect(entryOf('TaskCarryOverDots').variants?.map(example => example.id)).toContain('over-cap')
    expect(entryOf('UAlert').variants?.map(example => example.id)).toContain('actions')
  })
})

describe('catalog entries (#66)', () => {
  it('ships entries for the proofs (UButton, ExternalLink), the Aktion slice (#71), the Darstellung slice (#76) and the feedback slice (#74), library components included', () => {
    const names = loaded.map(l => l.entry.component)
    expect(names).toEqual(expect.arrayContaining([
      'ExternalLink', 'UButton', 'ListRow', 'UBadge', 'UCard', 'UTable', 'UCollapsible', 'TaskCard', 'UAlert', 'EmptyNote',
      'AddTaskSlot', 'ColumnSortingControl', 'DataExportImport', 'TaskCardContextMenu', 'TaskCarryOverTriage', 'TaskTimeboxNudge', 'UDropdownMenu', 'ULink',
    ]))
  })

  it.each(loaded.map(l => [l.path, l.entry] as const))('%s validates against the manifest', (path, entry) => {
    expect(entryProblems(path, entry, manifest, locales, fixtureNames, sampleNames)).toEqual([])
  })

  it('the manifest rows of the entries carry their variant, state and content names (#1197)', () => {
    const button = manifest.find(r => r.name === 'UButton')!
    expect(button.source).toBe('nuxt-ui')
    expect(button.variants).toEqual(['color', 'variant', 'size'])
    expect(button.states).toEqual(['disabled', 'loading', 'focus'])
    expect(button.content).toEqual(['icon-only', 'long-text'])
    expect(manifest.find(r => r.name === 'ExternalLink')!.content).toContain('long-text')
  })

  it('keeps states and content cases apart: a content label in states, a state label in content and an id in both are caught (#1197)', () => {
    const entry = loaded.find(l => l.entry.component === 'ChoiceChip')!.entry
    const bad = {
      ...entry,
      states: [{ id: 'a', state: 'long-text' }, { id: 'b', state: 'focus' }],
      content: [{ id: 'b', case: 'disabled' }, { id: 'c', case: 'wobbly' }, { id: 'd', case: 'empty', fixture: 'noSuchFixture' }],
    } as unknown as CatalogEntry
    const problems = entryProblems('catalog/input/ChoiceChip.catalog.ts', bad, manifest, locales, fixtureNames)
    expect(problems).toEqual(expect.arrayContaining([
      expect.stringContaining('"long-text" is a content case: move example "a" to `content`'),
      expect.stringContaining('"disabled" is a state: move example "b" to `states`'),
      expect.stringContaining('unknown content case "wobbly"'),
      expect.stringContaining('"b" is used twice'),
      expect.stringContaining('no fixture "noSuchFixture"'),
    ]))
  })

  it('no entry lists a content label under states, and every content case of the sheet comes from `content` (#1197)', () => {
    for (const { entry } of loaded) {
      expect(entry.states.filter(example => ['long-text', 'icon-only', 'empty'].includes(example.state)).map(example => example.id), entry.component).toEqual([])
    }
    const chip = loaded.find(l => l.entry.component === 'ChoiceChip')!.entry
    // "icon only" is a variant of the chip; a second copy under the content cases would show it twice
    expect([...chip.states, ...(chip.content ?? [])].map(example => example.id)).not.toContain('icon-only')
  })

  it('fails on an entry whose component has no manifest row', () => {
    const { path, entry } = loaded[0]!
    expect(entryProblems(path, { ...entry, component: 'Nope' }, manifest)).toEqual(expect.arrayContaining([expect.stringContaining('Nope has no manifest row')]))
  })

  it('fails on an unknown state label, a repeated id, a wrong folder and a missing translation', () => {
    const entry = loaded.find(l => l.entry.component === 'UButton')!.entry
    const bad = { ...entry, states: [{ id: 'a', state: 'wobbly' }, { id: 'a', state: 'disabled', slot: { $t: 'no.such.key' } }] } as unknown as CatalogEntry
    const problems = entryProblems('catalog/input/UButton.catalog.ts', bad, manifest, locales)
    expect(problems).toEqual(expect.arrayContaining([
      expect.stringContaining('unknown state "wobbly"'),
      expect.stringContaining('"a" is used twice'),
      expect.stringContaining('folder must be catalog/action/'),
      expect.stringContaining('no.such.key is missing in de'),
    ]))
  })

  it('an entry without samples says why, and one with samples does not (#71)', () => {
    const base = { component: 'TaskTimeboxNudge', source: 'app', alternatives: [], states: [] } as CatalogEntry
    const path = 'catalog/action/TaskTimeboxNudge.catalog.ts'
    expect(entryProblems(path, base, manifest)).toEqual(expect.arrayContaining([expect.stringContaining('sampleNote')]))
    expect(entryProblems(path, { ...base, sampleNote: 'needs the board store' }, manifest)).toEqual([])
    const withSamples = { ...base, sampleNote: 'x', states: [{ id: 'focus', state: 'focus' }] } as CatalogEntry
    expect(entryProblems(path, withSamples, manifest)).toEqual(expect.arrayContaining([expect.stringContaining('has samples')]))
  })

  it('a scene needs a fixture and the board host, and does not combine with a stage (#1155)', () => {
    const base = { component: 'TaskTimeboxNudge', source: 'app', alternatives: [], states: [], host: 'board' } as CatalogEntry
    const path = 'catalog/action/TaskTimeboxNudge.catalog.ts'
    const withScene = (over: Partial<CatalogEntry>, example = {}) => ({ ...base, variants: [{ id: 'a', scene: 'card-layer', fixture: 'timeboxNudgeCard', ...example }], ...over }) as CatalogEntry
    expect(entryProblems(path, withScene({}), manifest, {}, fixtureNames)).toEqual([])
    expect(entryProblems(path, withScene({}, { fixture: undefined }), manifest)).toEqual(expect.arrayContaining([expect.stringContaining('takes its card from a fixture')]))
    expect(entryProblems(path, withScene({ host: undefined }), manifest)).toEqual(expect.arrayContaining([expect.stringContaining("host: 'board'")]))
    expect(entryProblems(path, withScene({}, { scene: 'wobbly' }), manifest)).toEqual(expect.arrayContaining([expect.stringContaining('unknown scene "wobbly"')]))
    expect(entryProblems(path, withScene({ host: undefined }, { scene: undefined, replay: true }), manifest)).toEqual(expect.arrayContaining([expect.stringContaining('Replay mounts the board host')]))
    expect(entryProblems(path, withScene({ stage: 'menu' }), manifest)).toEqual(expect.arrayContaining([expect.stringContaining('do not combine')]))
  })

  it('a trigger example without a slot is rejected, as it would render nothing (#75)', () => {
    const entry = { component: 'UCollapsible', source: 'nuxt-ui', theme: 'collapsible', alternatives: [], states: [], variants: [{ id: 'trigger', trigger: true }] } as CatalogEntry
    expect(entryProblems('catalog/display/UCollapsible.catalog.ts', entry, manifest)).toEqual(expect.arrayContaining([expect.stringContaining('no slot')]))
  })

  it('a sample host belongs to an app component and demoTasks to an entry with a host (#77)', () => {
    const path = 'catalog/layout/BoardColumn.catalog.ts'
    const column = { component: 'BoardColumn', source: 'app', alternatives: [], host: 'board', states: [], content: [{ id: 'e', case: 'empty', demoTasks: 'none' }] } as CatalogEntry
    expect(entryProblems(path, column, manifest)).toEqual([])
    const noHost = { ...column, host: undefined } as CatalogEntry
    expect(entryProblems(path, noHost, manifest)).toEqual(expect.arrayContaining([expect.stringContaining('has no host')]))
    const badTasks = { ...column, content: [{ id: 'e', case: 'empty', demoTasks: 'wobbly' }] } as unknown as CatalogEntry
    expect(entryProblems(path, badTasks, manifest)).toEqual(expect.arrayContaining([expect.stringContaining('unknown demoTasks')]))
    const library = { component: 'USeparator', source: 'nuxt-ui', theme: 'separator', alternatives: [], host: 'board', states: [{ id: 'x', state: 'focus' }] } as CatalogEntry
    expect(entryProblems('catalog/layout/USeparator.catalog.ts', library, manifest)).toEqual(expect.arrayContaining([expect.stringContaining('`host` is for an app component')]))
  })

  it('a fixture must exist and a screen is a route (kd#127)', () => {
    const path = 'catalog/display/StatsTrendBars.catalog.ts'
    const base = { component: 'StatsTrendBars', source: 'app', alternatives: [], states: [], variants: [{ id: 'weeks', fixture: 'statsWeeks' }] } as CatalogEntry
    expect(entryProblems(path, base, manifest, {}, fixtureNames)).toEqual([])
    expect(entryProblems(path, { ...base, variants: [{ id: 'weeks', fixture: 'nope' }] }, manifest, {}, fixtureNames)).toEqual([expect.stringContaining('no fixture "nope"')])
    expect(entryProblems(path, { ...base, screen: 'statistics' }, manifest, {}, fixtureNames)).toEqual([expect.stringContaining('starts with "/"')])
  })

  describe('the overlay stage (#1154)', () => {
    const menuPath = 'catalog/action/UDropdownMenu.catalog.ts'
    const menu = { component: 'UDropdownMenu', source: 'nuxt-ui', theme: 'dropdown-menu', alternatives: [], stage: 'menu', states: [], variants: [{ id: 'actions', ground: 'trigger' }] } as CatalogEntry
    const windowPath = 'catalog/overlay/UModal.catalog.ts'
    const dialog = { component: 'UModal', source: 'nuxt-ui', theme: 'modal', alternatives: [], stage: 'window', states: [], variants: [{ id: 'md', slots: { body: 'Text' }, actions: ['OK'] }] } as CatalogEntry

    it('accepts a menu and a window stage with named examples', () => {
      expect(entryProblems(menuPath, menu, manifest)).toEqual([])
      expect(entryProblems(windowPath, dialog, manifest)).toEqual([])
    })

    it('rejects a stage without samples: the entry keeps a sampleNote instead, never an empty stage', () => {
      const empty = { ...menu, variants: [] } as CatalogEntry
      expect(entryProblems(menuPath, empty, manifest)).toEqual(expect.arrayContaining([
        expect.stringContaining('an entry with a stage has samples'),
        expect.stringContaining('says why in `sampleNote`'),
      ]))
    })

    it('rejects a stage together with a matrix', () => {
      const withMatrix = { ...menu, matrix: { axes: ['size'] } } as CatalogEntry
      expect(entryProblems(menuPath, withMatrix, manifest)).toEqual(expect.arrayContaining([expect.stringContaining('cannot be combined with a matrix')]))
    })

    it('rejects a ground outside a menu stage and on an entry without stage, and an unknown ground', () => {
      const onWindow = { ...dialog, variants: [{ id: 'md', ground: 'card' }] } as CatalogEntry
      expect(entryProblems(windowPath, onWindow, manifest)).toEqual(expect.arrayContaining([expect.stringContaining('no menu stage')]))
      const noStage = { ...menu, stage: undefined } as CatalogEntry
      expect(entryProblems(menuPath, noStage, manifest)).toEqual(expect.arrayContaining([expect.stringContaining('no menu stage')]))
      const unknown = { ...menu, variants: [{ id: 'actions', ground: 'floor' }] } as unknown as CatalogEntry
      expect(entryProblems(menuPath, unknown, manifest)).toEqual(expect.arrayContaining([expect.stringContaining('unknown ground "floor"')]))
      // the tap card (#1303) is a menu-stage ground like the others
      const tap = { ...menu, variants: [{ id: 'actions', ground: 'card-tap' }] } as CatalogEntry
      expect(entryProblems(menuPath, tap, manifest).filter(problem => problem.includes('ground'))).toEqual([])
      const tapOnWindow = { ...dialog, variants: [{ id: 'md', ground: 'card-tap' }] } as CatalogEntry
      expect(entryProblems(windowPath, tapOnWindow, manifest)).toEqual(expect.arrayContaining([expect.stringContaining('no menu stage')]))
    })

    it('rejects the stage-only fields without a stage and the old open and trigger fields on one', () => {
      const plain = { ...dialog, stage: undefined, opens: 'mount' } as CatalogEntry
      expect(entryProblems(windowPath, plain, manifest)).toEqual(expect.arrayContaining([
        expect.stringContaining('the entry has no `stage`'),
        expect.stringContaining('`opens` says how a stage opens'),
      ]))
      const old = { ...dialog, variants: [{ id: 'md', open: true, trigger: true, slot: 'Open' }] } as CatalogEntry
      expect(entryProblems(windowPath, old, manifest)).toEqual(expect.arrayContaining([
        expect.stringContaining('drop `open`'),
        expect.stringContaining('drop `trigger`'),
      ]))
    })

    it('scrollEnd belongs to a window stage (#1165)', () => {
      const end = { ...dialog, variants: [{ id: 'md', scrollEnd: true }] } as CatalogEntry
      expect(entryProblems(windowPath, end, manifest)).toEqual([])
      const plain = { ...end, stage: undefined } as CatalogEntry
      expect(entryProblems(windowPath, plain, manifest)).toEqual(expect.arrayContaining([expect.stringContaining('`scrollEnd` scrolls the body of a dialog')]))
      const menuWithEnd = { ...menu, variants: [{ id: 'a', scrollEnd: true }] } as CatalogEntry
      expect(entryProblems(menuPath, menuWithEnd, manifest)).toEqual(expect.arrayContaining([expect.stringContaining('`scrollEnd`')]))
    })

    it('checks the i18n keys of slots and actions', () => {
      const keyed = { ...dialog, variants: [{ id: 'md', slots: { body: { $t: 'no.such.body' } }, actions: [{ $t: 'no.such.action' }] }] } as CatalogEntry
      expect(entryProblems(windowPath, keyed, manifest, locales)).toEqual(expect.arrayContaining([
        expect.stringContaining('no.such.body is missing in de'),
        expect.stringContaining('no.such.action is missing in de'),
      ]))
    })

    it('every overlay of this issue is on a stage', () => {
      const staged = Object.fromEntries(loaded.filter(l => l.entry.stage).map(l => [l.entry.component, l.entry.stage]))
      expect(staged).toEqual({
        TaskCardContextMenu: 'menu', UContextMenu: 'menu', UDropdownMenu: 'menu', UPopover: 'menu', UTooltip: 'menu', UCommandPalette: 'menu',
        AppDialog: 'window', UModal: 'window', USlideover: 'window', UDrawer: 'window', ResponsiveOverlay: 'window', TaskSheet: 'window',
        SyncWarningModal: 'window', DataRestoreModal: 'window', DisconnectSourceDialog: 'window', TopicEditorHost: 'window',
        DataConflictModal: 'window', DataFolderChangeModal: 'window', UpdateDialog: 'window', WhatsNewDialog: 'window',
        // the board's covering moments (#1164)
        FocusOverlay: 'window', NewCardFlow: 'menu', AddTargetSwitch: 'menu', NewDayRecap: 'window', ToastLayer: 'window', CommandPalette: 'window',
        // the feedback tool (#1165)
        FeedbackDialog: 'window', ElementPickerBar: 'window',
      })
    })
  })

  it('the desktop data parts render live samples from data-folder fixtures, no note (#1162)', () => {
    const parts = ['DataExportImport', 'DataBackupList', 'DataConflictCopies', 'LocalStorageDetails', 'DataStorageNotice', 'DataConflictModal', 'DataFolderChangeModal']
    for (const name of parts) {
      const entry = loaded.find(l => l.entry.component === name)!.entry
      const examples = entryExamples(entry)
      expect(entry.sampleNote, name).toBeUndefined()
      expect(examples.length, name).toBeGreaterThan(0)
      // every sample gets its own fixture: a data part without one would read the module state of the running app
      expect(examples.every(example => /^data(Folder|Transfer)/.test(example.fixture ?? '')), name).toBe(true)
    }
  })

  it('the update and What\'s new dialogs, the GitHub token row and the Notion setup flow render live samples from fixtures, no note (#1163)', () => {
    const fixtureFamily: Record<string, RegExp> = {
      UpdateDialog: /^update/, WhatsNewDialog: /^whatsNew/, GithubTokenRow: /^github/, WizardController: /^notionSetup/, NotionSetupFlow: /^notionSetup/,
    }
    for (const [name, family] of Object.entries(fixtureFamily)) {
      const entry = loaded.find(l => l.entry.component === name)!.entry
      const examples = entryExamples(entry)
      expect(entry.sampleNote, name).toBeUndefined()
      expect(examples.length, name).toBeGreaterThan(0)
      // every sample gets its own fixture: without one the block would read the module state of the running app (or call Notion)
      expect(examples.every(example => family.test(example.fixture ?? '')), name).toBe(true)
    }
    // the setup flow runs in the board host (its stores are the sample's own) and every button of it and of the token row does nothing
    for (const name of ['WizardController', 'NotionSetupFlow']) {
      const entry = loaded.find(l => l.entry.component === name)!.entry
      expect(entry.host, name).toBe('board')
      expect(entry.inertActions, name).toBe(true)
    }
    expect(loaded.find(l => l.entry.component === 'GithubTokenRow')!.entry.inertActions).toBe(true)
  })

  it('the board\'s covering moments render live samples, no note (#1164); each module-bound one from its own fixture or stand-in', () => {
    const moments = ['FocusOverlay', 'NewCardFlow', 'AddTargetSwitch', 'NewDayRecap', 'ToastLayer', 'CommandPalette']
    for (const name of moments) {
      const entry = loaded.find(l => l.entry.component === name)!.entry
      const examples = entryExamples(entry)
      expect(entry.sampleNote, name).toBeUndefined()
      expect(examples.length, name).toBeGreaterThan(1)
    }
    // a sample of these reads module state of the running app unless every example brings its fixture
    for (const name of ['NewCardFlow', 'AddTargetSwitch', 'NewDayRecap', 'CommandPalette']) {
      const entry = loaded.find(l => l.entry.component === name)!.entry
      expect(entryExamples(entry).every(example => !!example.fixture), name).toBe(true)
    }
  })

  it('the feedback dialog, annotator, picker bar and the app nav render live samples, no note (#1165); each from its own fixture or stand-in', () => {
    const parts = ['FeedbackDialog', 'FeedbackAnnotator', 'ElementPickerBar', 'AppNav']
    for (const name of parts) {
      const entry = loaded.find(l => l.entry.component === name)!.entry
      expect(entry.sampleNote, name).toBeUndefined()
      expect(entryExamples(entry).length, name).toBeGreaterThan(0)
    }
    // a sample of the dialog, the annotator and the bar reads the app's draft or picker unless every example brings its fixture or stand-in
    const feedback = ['FeedbackDialog', 'FeedbackAnnotator'].flatMap(name => loaded.find(l => l.entry.component === name)!.entry.variants ?? [])
    expect(feedback.every(example => /^feedback/.test(example.fixture ?? ''))).toBe(true)
    expect(loaded.find(l => l.entry.component === 'ElementPickerBar')!.entry.sample).toBe('ElementPickerBarOnPage')
    // the app bar: a fixture route per example, in the board host (its stores are the sample's own), every button and link inert
    const nav = loaded.find(l => l.entry.component === 'AppNav')!.entry
    expect(nav.sample).toBe('AppNavOnPage')
    expect(nav.host).toBe('board')
    expect(nav.inertActions).toBe(true)
    expect((nav.variants ?? []).every(example => /^appNav/.test(example.fixture ?? ''))).toBe(true)
  })

  it('the phone-only page dots render in a stand-in frame, never as a blank tile or a note (#1171)', () => {
    const entry = loaded.find(l => l.entry.component === 'BoardPageDots')!.entry
    expect(entry.sample).toBe('BoardPageDotsOnPage')
    expect(entry.sampleNote).toBeUndefined()
    expect(entryExamples(entry).length).toBeGreaterThan(0)
  })

  it('a stand-in sample (#1164) is for an app component, needs examples and must exist; every stand-in is used', () => {
    const path = 'catalog/overlay/ToastLayer.catalog.ts'
    const entry = loaded.find(l => l.entry.component === 'ToastLayer')!.entry
    expect(entryProblems(path, { ...entry, sample: 'Nope' }, manifest, {}, undefined, sampleNames)).toEqual([expect.stringContaining('no stand-in "Nope"')])
    expect(entryProblems(path, { ...entry, variants: [], stage: undefined, sampleNote: 'x' }, manifest)).toEqual([expect.stringContaining('`sample` renders examples')])
    const button = loaded.find(l => l.entry.component === 'UButton')!
    expect(entryProblems(button.path, { ...button.entry, sample: 'ToastLayerInDialog' }, manifest)).toEqual(expect.arrayContaining([expect.stringContaining('stand-in for an app component')]))
    const used = new Set(loaded.map(l => l.entry.sample).filter(Boolean))
    expect(sampleNames.filter(name => !used.has(name))).toEqual([])
  })

  it('every fixture file is used by an entry', () => {
    const used = new Set(loaded.flatMap(l => entryExamples(l.entry).map(example => example.fixture).filter(Boolean)))
    expect(fixtureNames.filter(name => !used.has(name))).toEqual([])
  })

  it('every kit component needs an entry; a feature part may go without', () => {
    const entries = loaded.map(l => l.entry)
    expect(missingEntries(manifest, entries)).toEqual([])
    expect(missingEntries(manifest, entries.filter(entry => entry.component !== 'PageHeader'))).toEqual(['PageHeader'])
    const featurePart = manifest.find(row => row.tier === 'feature')!
    expect(missingEntries(manifest, entries.filter(entry => entry.component !== featurePart.name))).toEqual([])
  })

  it('app entries leave their text to the doc block, so no description string is typed twice', () => {
    const sources = [
      'pages/ui.vue',
      ...files(join(ROOT, 'dev-tools/ui-catalog'), name => /\.(vue|ts)$/.test(name)).map(path => relative(ROOT, path)),
      ...catalogFiles(),
    ]
    const texts = new Map(sources.map(path => [path, readFileSync(join(ROOT, path), 'utf8').replace(/\s+/g, ' ')]))
    const offenders: string[] = []
    for (const row of manifest) {
      for (const field of ['description', 'usage', 'avoid'] as const) {
        const text = row[field]
        if (text.length < 20) continue
        for (const [path, source] of texts) {
          // a library entry is the one place its own text lives
          if (row.source === 'nuxt-ui' && path === row.path) continue
          if (source.includes(text)) offenders.push(`${row.name}.${field} also sits in ${path}`)
        }
      }
    }
    expect(offenders).toEqual([])
    // and a library entry's text is no doc block's
    const docBlocks = files(join(ROOT, 'components'), name => name.endsWith('.vue')).map(path => readFileSync(path, 'utf8').replace(/\s+/g, ' '))
    for (const row of manifest.filter(r => r.source === 'nuxt-ui')) {
      for (const field of ['description', 'usage', 'avoid'] as const) {
        expect(docBlocks.filter(block => block.includes(row[field])), `${row.name}.${field}`).toEqual([])
      }
    }
  })

  it('catalog/ is imported only from dev-tools/ui-catalog/ (the dev-only guarantee of #65 covers it through pages/ui.vue)', () => {
    const importsCatalog = /['"`](?:~|@|(?:\.\.?\/)+)\/?(?:\.\.\/)*catalog\//
    const roots = ['components', 'composables', 'layouts', 'lib', 'middleware', 'pages', 'plugins', 'store', 'types', 'utils', 'integrations', 'server', 'i18n']
    const offenders = [
      ...roots.flatMap(dir => (existsSync(join(ROOT, dir)) ? files(join(ROOT, dir), name => /\.(vue|ts)$/.test(name)) : [])),
      join(ROOT, 'app.vue'),
      join(ROOT, 'nuxt.config.ts'),
    ].filter(path => importsCatalog.test(readFileSync(path, 'utf8')))
    expect(offenders.map(path => relative(ROOT, path))).toEqual([])
    expect(readFileSync(join(ROOT, 'pages/ui.vue'), 'utf8')).toContain('dev-tools/ui-catalog/ComponentsPart.vue')
  })
})
