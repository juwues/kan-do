import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, getActivePinia, setActivePinia } from 'pinia'
import { defineComponent, h, type Component } from 'vue'
import UiCatalogBoardHost from '~/dev-tools/ui-catalog/BoardSampleHost.vue'
import UiCatalogSample from '~/dev-tools/ui-catalog/CatalogSample.vue'
import type { CatalogFixture } from '~/dev-tools/ui-catalog/useCatalog'
import type { CatalogEntry } from '~/catalog/types'
import { entryExamples } from '~/dev-tools/ui-catalog/catalogModel'
import { useDataFolder } from '~/composables/useDataFolder'
import { conflictOpen, resetConflictFlow } from '~/composables/useDataConflictFlow'
import { appStorage, dataState, initDataStorage, resetDataStorage } from '~/lib/dataStorage'
import { createFakeDataBackend } from '../../helpers/fakeDataBackend'
import { useTasksStore } from '~/store/tasks'
import { useStackExpansion } from '~/composables/useStackExpansion'
import { TaskStatus } from '~/types/taskStatus'

// The drag-and-drop provider is not under test: a plain box keeps jsdom out of dnd-kit's DOM measuring.
vi.mock('@dnd-kit/vue', () => ({ DragDropProvider: { name: 'DragDropProvider', template: '<div><slot /></div>' } }))

// What a store-bound block does in `setup`: read a store, and report what that store holds.
const seen = { open: -1, progress: -1, forOpen: -1, forDone: -1 }
const Probe = defineComponent({
  props: { tasksFor: { type: Function, required: true } },
  setup(props) {
    const tasks = useTasksStore()
    seen.open = tasks.tasksOpen.length
    seen.progress = tasks.tasksProgress.length
    seen.forOpen = (props.tasksFor as (kind: string) => unknown[])('open').length
    seen.forDone = (props.tasksFor as (kind: string) => unknown[])('done').length
    return () => h('i')
  },
})

describe('the board sample host of /ui (#77, D2)', () => {
  afterEach(() => vi.restoreAllMocks())

  it('seeds a store of its own with the demo board and leaves the app\'s store and storage alone', () => {
    const appPinia = createPinia()
    setActivePinia(appPinia)
    const appTasks = useTasksStore(appPinia)
    appTasks.setTasks([])
    const setItem = vi.spyOn(Storage.prototype, 'setItem')

    const wrapper = mount(UiCatalogBoardHost, {
      slots: { default: ({ tasksFor }: { tasksFor: unknown }) => h(Probe, { tasksFor: tasksFor as never }) },
      global: { plugins: [appPinia] },
    })

    // the block read the sample's store: the demo board, one card in Jetzt, the open cards, today's done cards
    expect(seen.open).toBeGreaterThan(1)
    expect(seen.progress).toBe(1)
    expect(seen.forOpen).toBe(seen.open)
    expect(seen.forDone).toBeGreaterThan(0)
    // the app's store did not move, and nothing reached storage
    expect(appTasks.tasksOpen).toHaveLength(0)
    expect(setItem).not.toHaveBeenCalled()
    expect(appTasks.tasksProgress).toHaveLength(0)
    expect(appTasks.tasksDoneToday).toHaveLength(0)

    // unmounting hands the app's Pinia back as the active one
    wrapper.unmount()
    expect(getActivePinia()).toBe(appPinia)
  })

  it('leaves the real board\'s expanded stacks intact: a column pruning or clearing inside a sample touches the sample\'s own state', () => {
    const shared = useStackExpansion()
    shared.reset()
    shared.expand(TaskStatus.Open, 'Garden', 'keyboard')
    shared.expand(TaskStatus.Waiting, 'Office', 'keyboard')

    // What BoardColumn does on mount (prune to the stacks it has) and on a grouping change (collapse all)
    const sample: { expanded: string[] } = { expanded: [] }
    const Column = defineComponent({
      setup() {
        const stacks = useStackExpansion()
        stacks.expand(TaskStatus.Open, 'Sample', 'keyboard')
        stacks.prune(TaskStatus.Open, [])
        stacks.prune(TaskStatus.Waiting, [])
        stacks.collapseAll(TaskStatus.Open)
        stacks.expand(TaskStatus.Open, 'Sample', 'keyboard')
        sample.expanded = [...stacks.expandedKeys(TaskStatus.Open)]
        return () => h('i')
      },
    })
    const wrapper = mount(UiCatalogBoardHost, {
      slots: { default: () => h(Column) },
      global: { plugins: [createPinia()] },
    })

    expect(sample.expanded).toEqual(['Sample'])
    expect(shared.expandedKeys(TaskStatus.Open)).toEqual(['Garden'])
    expect(shared.expandedKeys(TaskStatus.Waiting)).toEqual(['Office'])
    wrapper.unmount()
    expect(shared.expandedKeys(TaskStatus.Open)).toEqual(['Garden'])
    shared.reset()
  })
})

// ── #1162: the desktop data parts render from data-folder fixtures and leave the app's data folder alone ──────────────
// Nuxt UI needs its runtime: buttons, alerts and the dialog shell render as plain elements that keep their click handlers.
const ButtonStub = defineComponent({ name: 'UButton', setup: (_, { slots }) => () => h('button', slots.default?.()) })
const AlertStub = defineComponent({
  name: 'UAlert',
  props: { actions: { type: Array, default: () => [] }, title: { type: String, default: '' }, description: { type: String, default: '' } },
  setup: props => () => h('div', [props.title, props.description, ...(props.actions as { label: string, onClick?: () => void }[]).map(a => h('button', { onClick: a.onClick }, a.label))]),
})
const DialogStub = defineComponent({ name: 'AppDialog', setup: (_, { slots }) => () => h('div', [slots.body?.(), slots.footer?.()]) })
const Plain = (name: string) => defineComponent({ name, setup: (_, { slots }) => () => h('span', slots.default?.()) })
const dataStubs = { UButton: ButtonStub, UAlert: AlertStub, AppDialog: DialogStub, ULink: Plain('ULink'), UIcon: Plain('UIcon'), URadioGroup: Plain('URadioGroup'), NuxtLink: Plain('NuxtLink') }

describe('the data-folder fixtures of /ui (#1162)', () => {
  afterEach(() => {
    resetDataStorage()
    resetConflictFlow()
  })

  it('every data part renders from its fixtures; clicking every button leaves the real data folder, backups and storage as they were', async () => {
    setActivePinia(createPinia())
    const backend = createFakeDataBackend({ backups: [{ name: 'real.json', kind: 'daily', ts: '2026-11-01T08:00:00.000Z', device6: 'aaaaaa', ownDevice: true, taskCount: 7, schemaVersion: 1, readable: true }] })
    await initDataStorage({ backend })
    const appFolder = useDataFolder()
    await appFolder.refreshBackups()
    const before = JSON.stringify({ state: dataState, backups: appFolder.backups.value, load: appFolder.backupsLoad.value })
    backend.calls.length = 0
    const setItem = vi.spyOn(Storage.prototype, 'setItem')
    const getItem = vi.spyOn(Storage.prototype, 'getItem')
    // the web export reads the app's persisted stores through `appStorage` (the file mirror here)
    const appRead = vi.spyOn(appStorage, 'getItem')
    const appWrite = vi.spyOn(appStorage, 'setItem')
    const fixtures = import.meta.glob<{ default: CatalogFixture }>('~/dev-tools/ui-catalog/fixtures/data*.ts', { eager: true })
    const entries = import.meta.glob<{ default: CatalogEntry }>('~/catalog/*/Data{ExportImport,BackupList,ConflictCopies,StorageNotice,ConflictModal,FolderChangeModal}.catalog.ts', { eager: true })
    const components = import.meta.glob<{ default: Component }>('~/components/settings/{Data*,LocalStorageDetails}.vue', { eager: true })
    const localEntry = (await import('~/catalog/display/LocalStorageDetails.catalog')).default
    const all: CatalogEntry[] = [...Object.values(entries).map(m => m.default), localEntry]
    expect(all).toHaveLength(7)

    let rendered = 0
    for (const entry of all) {
      const component = Object.entries(components).find(([path]) => path.endsWith(`/${entry.component}.vue`))![1].default
      for (const example of entryExamples(entry)) {
        const fixture = Object.entries(fixtures).find(([path]) => path.endsWith(`/${example.fixture}.ts`))![1].default
        // An inline entry renders the way /ui renders it (the sample, its host, its click guard); a staged one bare below
        // its fixture (the stage's activation guard is covered by overlayStage.test.ts): its own buttons reach only the fixture.
        const wrapper = entry.stage
          ? mount(defineComponent({ setup: () => { const props = fixture({ t: (key: string) => key, locale: 'de' } as never); return () => h(component, { ...props, open: true }) } }), { global: { stubs: dataStubs } })
          : mount(UiCatalogSample, { props: { component, sampleKey: `${entry.component}:${example.id}`, fixture, host: entry.host, inertActions: entry.inertActions }, global: { stubs: dataStubs } })
        await flushPromises()
        expect(wrapper.text(), `${entry.component}:${example.id}`).not.toBe('')
        for (const button of wrapper.findAll('button')) await button.trigger('click')
        // "Lösen" would open the app's one conflict modal (a later sample's "Später" would hide that again): checked per sample
        expect(conflictOpen.value, `${entry.component}:${example.id}`).toBe(false)
        await flushPromises()
        wrapper.unmount()
        rendered += 1
      }
    }

    expect(rendered).toBeGreaterThanOrEqual(14)
    expect(backend.calls).toEqual([])
    expect(JSON.stringify({ state: dataState, backups: appFolder.backups.value, load: appFolder.backupsLoad.value })).toBe(before)
    expect(conflictOpen.value).toBe(false)
    expect(setItem).not.toHaveBeenCalled()
    expect(getItem).not.toHaveBeenCalled()
    expect(appRead).not.toHaveBeenCalled()
    expect(appWrite).not.toHaveBeenCalled()
  })
})
