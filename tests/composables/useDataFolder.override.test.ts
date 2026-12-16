import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, h, type Component } from 'vue'

// Counts every backend lookup: a fixture action must never reach one, the app's actions do.
vi.mock('~/lib/dataStorage', async (importOriginal) => {
  const actual = await importOriginal<typeof import('~/lib/dataStorage')>()
  return { ...actual, getDataBackend: vi.fn(actual.getDataBackend) }
})

const { dataState, getDataBackend, resetDataStorage } = await import('~/lib/dataStorage')
const { useDataFolder, resetCloudNoticeDismissal } = await import('~/composables/useDataFolder')
const { conflictOpen, resetConflictFlow, useConflictAutoOpen } = await import('~/composables/useDataConflictFlow')
const { createDataFolderFixture, fixtureBackup, provideDataFolderFixture, FIXTURE_FOLDER } = await import('~/dev-tools/ui-catalog/dataFolderFixture')

type Folder = ReturnType<typeof useDataFolder>

/** Mounts `child` below a component whose setup runs `provider` (a catalog fixture's place). */
function mountBelow(provider: () => void, child: Component) {
  const Provider = defineComponent({
    setup() {
      provider()
      return () => h(child)
    },
  })
  return mount(Provider)
}

function captureFolder(): { folder: Folder | null, Reader: Component } {
  const seen: { folder: Folder | null } = { folder: null }
  const Reader = defineComponent({
    setup() {
      seen.folder = useDataFolder()
      return () => h('i')
    },
  })
  return { get folder() { return seen.folder }, Reader }
}

beforeEach(() => {
  resetDataStorage()
  resetCloudNoticeDismissal()
  resetConflictFlow()
  vi.mocked(getDataBackend).mockClear()
})
afterEach(() => {
  resetDataStorage()
  resetConflictFlow()
})

describe('useDataFolder override (#1162, the /ui module-state seam)', () => {
  it('reads the module state outside a component and in a component without a provider', () => {
    expect(useDataFolder().state).toBe(dataState)

    const probe = captureFolder()
    const wrapper = mountBelow(() => {}, probe.Reader)
    expect(probe.folder?.state).toBe(dataState)
    expect(probe.folder?.available.value).toBe(false)
    wrapper.unmount()
  })

  it('reads the fixture below a provider, and the module state is left as it was', () => {
    const before = JSON.stringify(dataState)
    const probe = captureFolder()
    const wrapper = mountBelow(() => {
      provideDataFolderFixture({ status: { status: 'folder-unavailable', error: 'Volume not mounted' }, backups: [fixtureBackup(60, 'daily')] })
    }, probe.Reader)

    expect(probe.folder?.state).not.toBe(dataState)
    expect(probe.folder?.available.value).toBe(true)
    expect(probe.folder?.status.value).toBe('folder-unavailable')
    expect(probe.folder?.state.folder).toBe(FIXTURE_FOLDER)
    expect(probe.folder?.backups.value).toHaveLength(1)
    expect(probe.folder?.needsAttention.value).toBe(true)
    expect(probe.folder?.isReadOnly.value).toBe(true)
    expect(probe.folder?.restoreBlock.value).not.toBeNull()
    expect(JSON.stringify(dataState)).toBe(before)
    wrapper.unmount()
    expect(JSON.stringify(dataState)).toBe(before)
  })

  it('a fixture action never calls getDataBackend(); the app\'s own does', async () => {
    await useDataFolder().refresh()
    expect(getDataBackend).toHaveBeenCalled()
    vi.mocked(getDataBackend).mockClear()

    const folder = createDataFolderFixture({ status: { status: 'conflict' } })
    await expect(folder.chooseFolder()).resolves.toBeNull()
    await folder.applyFolder('/elsewhere', 'use')
    await folder.startFresh()
    await folder.revealInFinder()
    await folder.flushNow()
    await folder.refresh()
    await folder.refreshBackups()
    await folder.backupNow('manual')
    await folder.restore('backup.json')
    await folder.resolveConflict('theirs')
    await folder.retry()
    await folder.fileToBackups('copy.json')
    await expect(folder.exportData()).resolves.toBe('cancelled')
    await expect(folder.pickImport()).resolves.toEqual({ kind: 'cancelled' })
    await folder.applyImport({ text: '{}', fileName: 'x.json', taskCount: 1, schemaVersion: 1, writtenAt: null })

    expect(getDataBackend).not.toHaveBeenCalled()
    expect(folder.status.value).toBe('conflict')
  })

  it('hiding a fixture\'s cloud notice hides only the sample\'s', () => {
    const cloudSync = { state: 'pending' as const, message: null, since: '2026-11-09T13:00:00.000Z', visible: true }
    const folder = createDataFolderFixture({ status: { cloudSync } })
    expect(folder.cloudNotice.value).toEqual(cloudSync)
    folder.dismissCloudNotice()
    expect(folder.cloudNotice.value).toBeNull()
    expect(createDataFolderFixture({ status: { cloudSync } }).cloudNotice.value).toEqual(cloudSync)
  })

  it('a fixture conflict never opens the app\'s conflict modal; without a provider the conflict still opens it', () => {
    const conflict = { theirs: { readable: true, writtenAt: null, writtenBy: 'other', taskCount: 3, schemaVersion: 1 }, localChanges: true, theirsLacksMine: false, mineTaskCount: 4, autoReload: false }
    const AutoOpen = defineComponent({
      setup() {
        useConflictAutoOpen()
        return () => h('i')
      },
    })

    const staged = mountBelow(() => provideDataFolderFixture({ status: { status: 'conflict', conflict } }), AutoOpen)
    expect(conflictOpen.value).toBe(false)
    staged.unmount()

    // The app path: the module state in conflict opens the modal once
    dataState.available = true
    dataState.status = 'conflict'
    dataState.conflict = conflict
    const app = mountBelow(() => {}, AutoOpen)
    expect(conflictOpen.value).toBe(true)
    app.unmount()
  })
})
