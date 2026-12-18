/**
 * #1343: the stamp of the device that writes a running Jetzt timer (`tasks-store.timerWriters`). Additive: older data
 * has none, a malformed record or entry reads as none (this device writes, as before), hydrating writes nothing, and
 * a write of the record drops malformed entries and those of tasks that are gone.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, nextTick } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { createPersistedState } from 'pinia-plugin-persistedstate'
import { useTasksStore } from '~/store/tasks'
import { TaskStatus } from '~/types/taskStatus'
import type { Task } from '~/types/task'

vi.mock('~/store/taskStatistics', () => ({
  useTaskStatisticsStore: () => ({ syncExistingDoneTasks: vi.fn(), updateTaskRecord: vi.fn() }),
}))

const AT = 1_800_000_000_000
const task = (id: string, extra: Partial<Task> = {}): Task => ({
  id, source: 'local', externalId: null, title: id, status: TaskStatus.Progress, activity: null, topic: null, topicColorCode: null,
  priority: 1, notes: null, timeBoxSeconds: null, timeSpentSeconds: 1000, timerId: null, ...extra,
})

function freshPinia() {
  const pinia = createPinia()
  pinia.use(createPersistedState({ storage: localStorage }))
  createApp({}).use(pinia)
  setActivePinia(pinia)
}

/** A stored tasks-store blob, then a fresh store that hydrates it. */
function hydrate(extra: Record<string, unknown>) {
  localStorage.clear()
  localStorage.setItem('tasks-store', JSON.stringify({ tasks: [task('a'), task('b', { status: TaskStatus.Open })], ...extra }))
  freshPinia()
  return useTasksStore()
}

describe('timer writer stamps (#1343)', () => {
  beforeEach(() => {
    localStorage.clear()
    freshPinia()
  })

  // That hydrating writes nothing holds for every store in tests/store/hydrationNoWrite.test.ts
  it('data from before has none: every task reads as unstamped', () => {
    const store = hydrate({})
    expect(store.timerWriters).toEqual({})
    expect(store.timerWriterOf('a')).toBeNull()
  })

  it.each([null, 'x', 3, [], [{ device: 'mac', at: AT }]])('a malformed record (%j) reads as none', (raw) => {
    const store = hydrate({ timerWriters: raw })
    expect(store.timerWriterOf('a')).toBeNull()
    // A write of a stamp replaces it with a clean record
    store.stampTimerWriter('a', { device: 'mac', at: AT })
    expect(store.timerWriters).toEqual({ a: { device: 'mac', at: AT } })
  })

  it('a stored stamp comes back; a malformed entry reads as none and goes with the next write, so do gone tasks', () => {
    const store = hydrate({ timerWriters: { a: { device: 'android', at: AT }, b: { device: 7, at: AT }, gone: { device: 'mac', at: AT } } })
    expect(store.timerWriterOf('a')).toEqual({ device: 'android', at: AT })
    expect(store.timerWriterOf('b')).toBeNull()
    expect(store.timerWriterOf('toString')).toBeNull()

    store.stampTimerWriter('b', { device: 'mac', at: AT + 1 })
    expect(store.timerWriters).toEqual({ a: { device: 'android', at: AT }, b: { device: 'mac', at: AT + 1 } })
  })

  it('a timer write stamps its writer with the seconds; without a writer it stamps nothing', () => {
    const store = useTasksStore()
    store.setTasks([task('a')])
    expect(store.addTrackedSeconds('a', 10)).toBe(true)
    expect(store.timerWriters).toEqual({})
    expect(store.addTrackedSeconds('a', 10, 0, [], { device: 'mac', at: AT })).toBe(true)
    expect(store.task('a')!.timeSpentSeconds).toBe(1020)
    expect(store.timerWriterOf('a')).toEqual({ device: 'mac', at: AT })
    // A write that is refused stamps nothing either
    expect(store.addTrackedSeconds('a', 0, 0, [], { device: 'android', at: AT + 5 })).toBe(false)
    expect(store.timerWriterOf('a')).toEqual({ device: 'mac', at: AT })
  })

  it('stamps no unknown task and no malformed writer; dropping a stamp that is not there changes nothing', () => {
    const store = useTasksStore()
    store.setTasks([task('a')])
    store.stampTimerWriter('nope', { device: 'mac', at: AT })
    store.stampTimerWriter('a', { device: '', at: AT })
    expect(store.timerWriters).toEqual({})
    const before = store.timerWriters
    store.dropTimerWriter('a')
    expect(store.timerWriters).toBe(before)

    store.stampTimerWriter('a', { device: 'mac', at: AT })
    store.dropTimerWriter('a')
    expect(store.timerWriters).toEqual({})
  })

  it('persists the stamp with the store', async () => {
    const store = useTasksStore()
    store.setTasks([task('a')])
    store.stampTimerWriter('a', { device: 'mac', at: AT })
    await nextTick()
    expect(JSON.parse(localStorage.getItem('tasks-store')!).timerWriters).toEqual({ a: { device: 'mac', at: AT } })
  })
})
