import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetConflictFlow } from '~/composables/useDataConflictFlow'
import { resetCloudNoticeDismissal, useDataFolder } from '~/composables/useDataFolder'
import { appStorage, initDataStorage, isWritesFrozen, resetDataStorage } from '~/lib/dataStorage'
import { CURRENT_SCHEMA_VERSION } from '~/utils/dataFile/envelope'
import { createFakeDataBackend, type FakeDataBackend, type FakeOptions } from '../helpers/fakeDataBackend'

/**
 * #1349: a whole-state replace (import, restore, "Andere Version laden", folder switch "use") ends in a reload, and a
 * store write from the old page (the Jetzt timer's `pagehide` flush, a deferred save) must not reach Rust after the
 * replace: it would put the old board back over the replaced data.
 */

const envelope = (stores: Record<string, unknown> = {}) => ({
  schemaVersion: CURRENT_SCHEMA_VERSION,
  writtenAt: '2026-01-01T00:00:00.000Z',
  writtenBy: 'device-1',
  appVersion: '0.1.0',
  stores,
})

const OLD_TASKS = { tasks: [{ id: 'old', timeSpentSeconds: 1800 }], lastSyncTimestamp: null }

let backend: FakeDataBackend
let reload: ReturnType<typeof vi.fn>

async function start(options: FakeOptions = {}) {
  backend = createFakeDataBackend({ envelope: envelope({ 'tasks-store': OLD_TASKS }), ...options })
  await initDataStorage({ backend })
  await Promise.resolve()
  return useDataFolder()
}

/** The old page's last writes: a held bookkeeping change, then the timer's flush on `pagehide` (a real edit). */
function oldPageWrites() {
  appStorage.setItem('tasks-store', JSON.stringify({ ...OLD_TASKS, lastSyncTimestamp: 5 }))
  appStorage.setItem('tasks-store', JSON.stringify({ ...OLD_TASKS, tasks: [{ id: 'old', timeSpentSeconds: 1801 }] }))
}

function setsAfterReplace(): string[] {
  return backend.calls.filter(call => call.startsWith('set:'))
}

beforeEach(() => {
  localStorage.clear()
  resetDataStorage()
  resetCloudNoticeDismissal()
  resetConflictFlow()
  reload = vi.fn()
  vi.stubGlobal('location', { ...window.location, reload })
})
afterEach(() => {
  vi.unstubAllGlobals()
  resetDataStorage()
})

describe('whole-state replace freezes writes until the reload (#1349)', () => {
  it('import: the old page writes nothing after the replace', async () => {
    const folder = await start()
    backend.openPath = '/tmp/in.json'
    backend.importText = JSON.stringify(envelope({ 'tasks-store': { tasks: [{ id: 'imported-1' }] } }))
    const picked = await folder.pickImport()
    if (picked.kind !== 'ready') throw new Error('not ready')
    await folder.applyImport(picked.preview)
    backend.calls.length = 0
    oldPageWrites()
    expect(isWritesFrozen()).toBe(true)
    expect(setsAfterReplace()).toEqual([])
    expect(reload).toHaveBeenCalledOnce()
  })

  it('restore: the old page writes nothing after the replace', async () => {
    const folder = await start()
    await folder.restore('20261024T091200Z-daily-aaaaaa.json')
    backend.calls.length = 0
    oldPageWrites()
    expect(setsAfterReplace()).toEqual([])
  })

  it('"Andere Version laden": the old page writes nothing after the replace', async () => {
    const folder = await start()
    backend.emit({ status: 'conflict' })
    await folder.resolveConflict('theirs')
    backend.calls.length = 0
    oldPageWrites()
    expect(setsAfterReplace()).toEqual([])
  })

  it('folder switch "use": the old page writes nothing into the new folder', async () => {
    const folder = await start({ folders: { '/cloud': { envelope: envelope({ 'tasks-store': { tasks: [] } }) } } })
    await folder.applyFolder('/cloud', 'use')
    backend.calls.length = 0
    oldPageWrites()
    expect(setsAfterReplace()).toEqual([])
  })

  it('"Diese Version behalten" and a folder move keep writing (no reload follows)', async () => {
    const folder = await start({ folders: { '/empty': {} } })
    backend.emit({ status: 'conflict' })
    await folder.resolveConflict('mine')
    await folder.applyFolder('/empty', 'move')
    expect(isWritesFrozen()).toBe(false)
    backend.calls.length = 0
    oldPageWrites()
    expect(setsAfterReplace()).toContain('set:tasks-store')
  })

  it.each([
    ['import', { failBackup: true }, async (folder: ReturnType<typeof useDataFolder>) => {
      await folder.applyImport({ text: JSON.stringify(envelope({ 'tasks-store': { tasks: [] } })), fileName: 'in.json', taskCount: 0, schemaVersion: 1, writtenAt: null })
    }],
    ['restore', { failRestore: 'newer_schema' as const }, (folder: ReturnType<typeof useDataFolder>) => folder.restore('x.json')],
    ['conflict "theirs"', { failBackup: true }, async (folder: ReturnType<typeof useDataFolder>) => {
      backend.emit({ status: 'conflict' })
      await folder.resolveConflict('theirs')
    }],
    ['folder "use"', { folders: { '/cloud': { writable: false } } }, (folder: ReturnType<typeof useDataFolder>) => folder.applyFolder('/cloud', 'use')],
  ])('a failed %s lifts the freeze: the next edit reaches Rust', async (_name, options, run) => {
    const folder = await start(options as FakeOptions)
    await expect(run(folder)).rejects.toBeDefined()
    expect(reload).not.toHaveBeenCalled()
    expect(isWritesFrozen()).toBe(false)
    backend.calls.length = 0
    appStorage.setItem('tasks-store', JSON.stringify({ ...OLD_TASKS, tasks: [{ id: 'edited' }] }))
    expect(setsAfterReplace()).toEqual(['set:tasks-store'])
  })
})
