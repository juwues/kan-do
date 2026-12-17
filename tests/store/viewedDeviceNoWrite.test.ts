/**
 * #1328: a device that is only looked at writes nothing to the shared data file. Each write would be a "changed
 * elsewhere" prompt or a conflict on every other device on the file (the cause of #1278). The stores load yesterday's
 * board through the desktop storage, then everything a start, a return to the window and a sync do without the user
 * runs: carry-over and day-end tracking, the new day's check, a sync stamp, a successful and a failed source sync.
 * None of it may reach Rust; the first real edit then saves it together with the bookkeeping.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, nextTick } from 'vue'
import type { Store } from 'pinia'

vi.mock('~/composables/useStatisticsBackfill', () => ({
  useStatisticsBackfill: () => ({ runConfigChangeBackfill: vi.fn().mockResolvedValue(undefined) }),
}))

const sets = (calls: string[]) => calls.filter(c => c.startsWith('set:'))

const TODAY = new Date(2026, 11, 16, 9, 0)
const YESTERDAY = new Date(2026, 11, 15, 18, 0)

async function boot(stores: Record<string, unknown>) {
  vi.resetModules()
  ;(window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {}
  const { createFakeDataBackend } = await import('../helpers/fakeDataBackend')
  const { CURRENT_SCHEMA_VERSION } = await import('~/utils/dataFile/envelope')
  const backend = createFakeDataBackend({
    envelope: { schemaVersion: CURRENT_SCHEMA_VERSION, writtenAt: YESTERDAY.toISOString(), writtenBy: 'mac', appVersion: '0.26.0', stores },
  })
  const { createPinia, setActivePinia } = await import('pinia')
  const { createPersistedState } = await import('pinia-plugin-persistedstate')
  const { appStorage, initDataStorage } = await import('~/lib/dataStorage')
  await initDataStorage({ backend, source: null })
  const pinia = createPinia()
  pinia.use(createPersistedState({ storage: appStorage }))
  const { createApp } = await import('vue')
  createApp({}).use(pinia)
  setActivePinia(pinia)
  return backend
}

/** Every store of the app, created (and hydrated). */
async function instantiateAll() {
  const modules = import.meta.glob('../../store/*.ts') as Record<string, () => Promise<Record<string, unknown>>>
  const created: Store[] = []
  for (const load of Object.values(modules)) {
    for (const [name, value] of Object.entries(await load())) {
      if (/^use\w+Store$/.test(name) && typeof value === 'function') created.push((value as () => Store)())
    }
  }
  return created
}

/**
 * The data file as the Mac left it last evening: the seeded board, loaded and saved once by the app itself, so every
 * store holds the full shape the app writes (a hand-made blob would differ in defaults and turn the first save into a
 * real change). Then a second device opens that file.
 */
async function yesterdaysBoard(patch: (file: Record<string, unknown>) => void = () => {}) {
  const { localSeedTasks, seedTasksStore, seedBoardStore } = await import('~/lib/seedBoard')
  const list = localSeedTasks(YESTERDAY)
  const seed = {
    'tasks-store': seedTasksStore('local', list, { lastSyncTimestamp: YESTERDAY.toISOString() }, YESTERDAY),
    'board-store': seedBoardStore('local', list),
    'taskStatistics': { completionRecords: [], dayEndInFlight: { '2026-12-15': 4 }, discardedTime: [], workSessions: [] },
    'integration-health-store': { sources: { notion: { status: 'healthy', lastError: null, lastSuccessfulSync: YESTERDAY.getTime() } } },
    'day-recap-store': { lastShownDay: '2026-12-15', lastNewDay: '2026-12-15' },
  }
  const mac = await boot(seed)
  const { mount } = await import('@vue/test-utils')
  const { useCarryOverTracking } = await import('~/composables/useCarryOver')
  const { useDayEndTracking } = await import('~/composables/useDayEndTracking')
  const stores = await instantiateAll()
  const board = mount(defineComponent({
    setup() {
      useCarryOverTracking(() => YESTERDAY)
      useDayEndTracking(() => YESTERDAY)
      return () => null
    },
  }))
  for (const store of stores) (store as unknown as { $persist: () => void }).$persist()
  await nextTick()
  board.unmount()
  const file = JSON.parse(JSON.stringify({ ...seed, ...mac.sets })) as Record<string, unknown>
  patch(file)
  return boot(file)
}

describe('a device that is only viewed writes nothing (#1328)', () => {
  beforeEach(() => localStorage.clear())
  afterEach(() => {
    vi.useRealTimers()
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__
  })

  it('start, return and sync on a new day stay off the file; the first edit saves them with it', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(TODAY)
    const backend = await yesterdaysBoard()
    const { mount } = await import('@vue/test-utils')
    const { useCarryOverTracking } = await import('~/composables/useCarryOver')
    const { useDayEndTracking } = await import('~/composables/useDayEndTracking')
    const { useNewDay } = await import('~/composables/useNewDay')
    const { useTasksStore } = await import('~/store/tasks')
    const { useIntegrationHealthStore } = await import('~/store/integrationHealth')
    const { useTaskStatisticsStore } = await import('~/store/taskStatistics')
    const { TaskStatus } = await import('~/types/taskStatus')

    const tasks = useTasksStore()
    const health = useIntegrationHealthStore()
    const statistics = useTaskStatisticsStore()

    // The board mounts: the carry-over and day-end counts of today, then the new day's check
    const board = mount(defineComponent({
      setup() {
        useCarryOverTracking(() => TODAY)
        useDayEndTracking(() => TODAY)
        return () => null
      },
    }))
    useNewDay().check(TODAY)
    // A sync with nothing new upstream, then one that cannot reach the source, then the window comes back
    tasks.updateLastSyncTimestamp()
    health.recordSuccessfulSync('notion', TODAY.getTime())
    health.recordFailure('notion', Object.assign(new Error('fetch failed'), { name: 'TypeError' }))
    document.dispatchEvent(new Event('visibilitychange'))
    await nextTick()
    await nextTick()

    // The bookkeeping did change in memory ...
    expect(tasks.carryOverByTaskId['seed-open-1']?.lastOn).toBe('2026-12-16')
    expect(statistics.dayEndInFlight['2026-12-16']).toBe(4)
    expect(health.statusOf('notion')).toBe('offline')
    // ... and nothing of it reached the file
    expect(sets(backend.calls)).toEqual([])

    // The first real edit saves itself and the held bookkeeping
    tasks.updateTask('seed-open-2', { status: TaskStatus.Waiting })
    await nextTick()
    await nextTick()
    const written = sets(backend.calls)
    expect(written).toContain('set:tasks-store')
    expect(written).toContain('set:taskStatistics')
    expect(written).toContain('set:integration-health-store')
    expect((backend.sets['tasks-store'] as { carryOverByTaskId: Record<string, { lastOn: string }> }).carryOverByTaskId['seed-open-1']?.lastOn).toBe('2026-12-16')
    expect((backend.sets['taskStatistics'] as { dayEndInFlight: Record<string, number> }).dayEndInFlight['2026-12-16']).toBeDefined()
    board.unmount()
  })

  it('a Jetzt timer the other device writes is shown, not written: arming and 90 s of ticks stay off the file (#1343)', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
    vi.setSystemTime(YESTERDAY)
    // The Mac wrote the running timer of the Jetzt task 5 s ago
    const backend = await yesterdaysBoard((file) => {
      (file['tasks-store'] as Record<string, unknown>).timerWriters = { 'seed-progress-1': { device: 'mac', at: YESTERDAY.getTime() - 5000 } }
    })
    const { useTaskTimerDriver } = await import('~/composables/useTaskTimerDriver')
    const { useTasksStore } = await import('~/store/tasks')
    const { liveTimeSpent } = await import('~/lib/liveTime')
    const tasks = useTasksStore()
    const driver = useTaskTimerDriver()
    driver.start()
    vi.advanceTimersByTime(90_000)
    await nextTick()
    await nextTick()

    expect(tasks.task('seed-progress-1')!.timerId).not.toBeNull()
    expect(liveTimeSpent(tasks.task('seed-progress-1')!)).toBe(1800 + 90)
    expect(sets(backend.calls)).toEqual([])
    driver.stop()
    await nextTick()
    expect(sets(backend.calls)).toEqual([])
  })

  it('reopening on the same day writes nothing either', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(YESTERDAY)
    const backend = await yesterdaysBoard()
    const { mount } = await import('@vue/test-utils')
    const { useCarryOverTracking } = await import('~/composables/useCarryOver')
    const { useDayEndTracking } = await import('~/composables/useDayEndTracking')
    const { useNewDay } = await import('~/composables/useNewDay')
    const board = mount(defineComponent({
      setup() {
        useCarryOverTracking(() => YESTERDAY)
        useDayEndTracking(() => YESTERDAY)
        return () => null
      },
    }))
    useNewDay().check(YESTERDAY)
    await nextTick()
    await nextTick()
    expect(sets(backend.calls)).toEqual([])
    board.unmount()
  })
})
