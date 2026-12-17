/**
 * #1343: one device writes a running Jetzt timer. The device that put the task into Jetzt writes it; another device on
 * the same data file only shows it, and takes it over once the stamp is 2 minutes old and a fresh look at the file
 * answers `ok`. The writing device itself looks at the file before its first write after a long silence.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import type { DataStatusPayload } from '~/types/dataFile'
import { emptyDataStatus } from '~/lib/dataStatus'
import type { Task } from '~/types/task'

const retry = vi.fn<() => Promise<DataStatusPayload>>()
vi.mock('~/lib/dataStorage', async (importOriginal) => {
  const actual = await importOriginal<typeof import('~/lib/dataStorage')>()
  return { ...actual, getDataBackend: () => ({ retry }) }
})

const { useTaskTimerDriver, stopTaskTimer } = await import('~/composables/useTaskTimerDriver')
const { endAllWorkSessions } = await import('~/composables/useWorkSessionTracking')
const { useTasksStore } = await import('~/store/tasks')
const { useBoardStore } = await import('~/store/board')
const { useTaskStatisticsStore } = await import('~/store/taskStatistics')
const { disarmAllTaskTimers } = await import('~/lib/taskTimers')
const { clearAllLiveSeconds, liveTimeSpent } = await import('~/lib/liveTime')
const { dataState } = await import('~/lib/dataStorage')
const { TIMER_HANDOVER_MS, pendingTimerLooks } = await import('~/lib/timerWriter')
const { TaskStatus } = await import('~/types/taskStatus')

const T0 = new Date(2026, 11, 17, 9, 0, 0).getTime()
const SEC = 1000
const MIN = 60 * SEC

function makeTask(id: string, extra: Partial<Task> = {}): Task {
  return {
    id, source: 'local', externalId: null, title: `Task ${id}`, status: TaskStatus.Open, activity: null, topic: null,
    topicColorCode: null, priority: 1, notes: null, timeBoxSeconds: null, timeSpentSeconds: 0, timerId: null, ...extra,
  }
}

function answer(status: DataStatusPayload['status']): Promise<DataStatusPayload> {
  return Promise.resolve(emptyDataStatus({ status, deviceId: 'mac' }))
}

describe('one device writes a running timer (#1343)', () => {
  let tasks: ReturnType<typeof useTasksStore>
  let stats: ReturnType<typeof useTaskStatisticsStore>
  let driver: ReturnType<typeof useTaskTimerDriver>

  const stored = (id: string) => tasks.task(id)!.timeSpentSeconds
  const shown = (id: string) => liveTimeSpent(tasks.task(id)!)

  /** This device is the Mac; the board holds task `a` in Jetzt with 100 s, its timer stamped by `writer`. */
  function board(writer: { device: string; at: number } | null, extra: Partial<Task> = {}) {
    tasks.setTasks([makeTask('a', { status: TaskStatus.Progress, timeSpentSeconds: 100, ...extra }), makeTask('b')])
    tasks.timerWriters = writer ? { a: writer } : {}
  }

  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())
    vi.useFakeTimers()
    vi.setSystemTime(T0)
    retry.mockReset()
    retry.mockImplementation(() => answer('ok'))
    dataState.available = true
    dataState.deviceId = 'mac'
    dataState.status = 'ok'
    useBoardStore().setSources({ connected: [], default: 'local' })
    tasks = useTasksStore()
    stats = useTaskStatisticsStore()
    driver = useTaskTimerDriver()
  })

  afterEach(() => {
    driver.stop()
    endAllWorkSessions()
    disarmAllTaskTimers()
    clearAllLiveSeconds()
    pendingTimerLooks.clear()
    dataState.available = false
    dataState.deviceId = ''
    dataState.status = 'ok'
    vi.useRealTimers()
  })

  it('a device that only shows a timer another device writes counts for its display and writes nothing', () => {
    board({ device: 'android', at: T0 })
    driver.start()
    vi.advanceTimersByTime(90 * SEC)

    expect(shown('a')).toBe(190)
    expect(stored('a')).toBe(100)
    expect(tasks.timerWriterOf('a')).toEqual({ device: 'android', at: T0 })
    expect(stats.workSessions).toEqual([])
    expect(retry).not.toHaveBeenCalled()

    // Neither the page going away nor turning hidden writes it
    window.dispatchEvent(new Event('pagehide'))
    expect(stored('a')).toBe(100)
  })

  it('takes the timer over 2 minutes after the other device last wrote, after one look at the file answers ok', async () => {
    board({ device: 'android', at: T0 - 30 * SEC })
    driver.start()
    vi.advanceTimersByTime(TIMER_HANDOVER_MS - 31 * SEC)
    expect(retry).not.toHaveBeenCalled()
    expect(stored('a')).toBe(100)

    let resolve!: (payload: DataStatusPayload) => void
    retry.mockImplementationOnce(() => new Promise((done) => { resolve = done }))
    vi.advanceTimersByTime(1 * SEC)
    expect(retry).toHaveBeenCalledTimes(1)
    // Nothing is written while the look is out, and no second look is asked
    vi.advanceTimersByTime(5 * SEC)
    expect(retry).toHaveBeenCalledTimes(1)
    expect(stored('a')).toBe(100)

    resolve(emptyDataStatus({ status: 'ok', deviceId: 'mac' }))
    await vi.advanceTimersByTimeAsync(0)
    // What this page counted since it armed the timer (D2), stamped as this device's
    expect(stored('a')).toBe(100 + 95)
    expect(tasks.timerWriterOf('a')).toEqual({ device: 'mac', at: Date.now() })
    expect(stats.workSessions).toEqual([{ start: Date.now(), end: Date.now() }])

    // From here on it writes at every checkpoint, without another look
    vi.advanceTimersByTime(20 * SEC)
    expect(stored('a')).toBe(100 + 115)
    expect(retry).toHaveBeenCalledTimes(1)
  })

  it('a look that finds a foreign write (conflict) takes nothing over and is asked again only after a pause', async () => {
    board({ device: 'android', at: T0 - TIMER_HANDOVER_MS })
    retry.mockImplementation(() => answer('conflict'))
    driver.start()
    await vi.advanceTimersByTimeAsync(0)
    expect(retry).toHaveBeenCalledTimes(1)
    expect(dataState.status).toBe('conflict')
    await vi.advanceTimersByTimeAsync(14 * SEC)
    expect(retry).toHaveBeenCalledTimes(1)
    expect(stored('a')).toBe(100)
    expect(tasks.timerWriterOf('a')?.device).toBe('android')
    expect(stats.workSessions).toEqual([])
    // The display goes on
    expect(shown('a')).toBe(114)

    await vi.advanceTimersByTimeAsync(2 * SEC)
    expect(retry).toHaveBeenCalledTimes(2)
    expect(stored('a')).toBe(100)
  })

  it('a rejected look takes nothing over', async () => {
    board({ device: 'android', at: T0 - 10 * MIN })
    retry.mockImplementation(() => Promise.reject(new Error('ipc')))
    driver.start()
    await vi.advanceTimersByTimeAsync(12 * SEC)
    expect(stored('a')).toBe(100)
    expect(tasks.timerWriterOf('a')?.device).toBe('android')
  })

  it('the writing device looks at the file before its first write after a silence of 2 minutes or more', async () => {
    board({ device: 'mac', at: T0 })
    driver.start()
    vi.advanceTimersByTime(20 * SEC)
    expect(stored('a')).toBe(120)
    expect(retry).not.toHaveBeenCalled()

    // The Mac sleeps 5 minutes; meanwhile Android took the timer over and wrote the file
    retry.mockImplementation(() => answer('conflict'))
    vi.setSystemTime(Date.now() + 5 * MIN)
    vi.advanceTimersByTime(1 * SEC)
    expect(retry).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(10 * SEC)
    // Its count since the hand-over is not written: the reload ("Neu laden") brings the other device's total
    expect(stored('a')).toBe(120)
    expect(stats.workSessions.at(-1)?.end).toBeLessThanOrEqual(T0 + 20 * SEC)
  })

  it('the writing device writes on after its look answers ok', async () => {
    board({ device: 'mac', at: T0 })
    driver.start()
    vi.advanceTimersByTime(20 * SEC)
    vi.setSystemTime(Date.now() + 3 * MIN)
    vi.advanceTimersByTime(1 * SEC)
    expect(retry).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(0)
    expect(stored('a')).toBe(120 + 3 * 60 + 1)
    expect(tasks.timerWriterOf('a')).toEqual({ device: 'mac', at: Date.now() })
  })

  it('a stop on the device that only shows the timer adds no count (the other device counted it) and drops the stamp', () => {
    board({ device: 'android', at: T0 })
    driver.start()
    vi.advanceTimersByTime(40 * SEC)
    // A pull or a store replace that moves the task out of Jetzt here: the writing device already stored this time
    tasks.updateTask('a', { status: TaskStatus.Waiting })
    expect(stored('a')).toBe(100)
    expect(shown('a')).toBe(100)
    expect(tasks.timerWriterOf('a')).toBeNull()

    tasks.updateTask('b', { status: TaskStatus.Progress })
    vi.advanceTimersByTime(5 * SEC)
    expect(stopTaskTimer('b')).toBe(true)
    expect(tasks.timerWriterOf('b')).toBeNull()
  })

  it('entering Jetzt makes this device the writer; arming at page load stamps nothing', () => {
    board({ device: 'android', at: T0 })
    driver.start()
    expect(tasks.timerWriterOf('a')).toEqual({ device: 'android', at: T0 })
    expect(tasks.timerWriterOf('b')).toBeNull()

    vi.advanceTimersByTime(3 * SEC)
    tasks.updateTask('b', { status: TaskStatus.Progress })
    expect(tasks.timerWriterOf('b')).toEqual({ device: 'mac', at: T0 + 3 * SEC })
    expect(stats.workSessions).toEqual([{ start: T0 + 3 * SEC, end: T0 + 3 * SEC }])
    vi.advanceTimersByTime(10 * SEC)
    expect(stored('b')).toBe(10)
  })

  it('a task without a stamp (data from before) is written as before, and gets this device\'s stamp', () => {
    board(null)
    driver.start()
    expect(tasks.timerWriterOf('a')).toBeNull()
    vi.advanceTimersByTime(10 * SEC)
    expect(stored('a')).toBe(110)
    expect(tasks.timerWriterOf('a')).toEqual({ device: 'mac', at: T0 + 10 * SEC })
    expect(retry).not.toHaveBeenCalled()
  })

  it('without a device id (web) every page writes its timer and stamps nothing', () => {
    dataState.available = false
    dataState.deviceId = ''
    board({ device: 'android', at: T0 })
    driver.start()
    vi.advanceTimersByTime(10 * SEC)
    expect(stored('a')).toBe(110)
    expect(tasks.timerWriterOf('a')).toEqual({ device: 'android', at: T0 })
    expect(retry).not.toHaveBeenCalled()
  })

  it('a stop after the other device went quiet writes what this device counted', () => {
    board({ device: 'android', at: T0 - 5 * MIN })
    retry.mockImplementation(() => new Promise(() => {}))
    driver.start()
    vi.advanceTimersByTime(40 * SEC)
    expect(stored('a')).toBe(100)
    tasks.updateTask('a', { status: TaskStatus.Waiting })
    expect(stored('a')).toBe(140)
  })

  it('the writing device keeps the midnight split while a rejected look holds its write back', async () => {
    const evening = new Date(2026, 11, 17, 23, 50, 0).getTime()
    vi.setSystemTime(evening)
    board({ device: 'mac', at: evening })
    driver.start()
    vi.advanceTimersByTime(10 * SEC)
    expect(stored('a')).toBe(110)
    // The Mac sleeps over midnight; the first look after it fails, the next one answers ok
    retry.mockImplementationOnce(() => Promise.reject(new Error('ipc')))
    vi.setSystemTime(new Date(2026, 11, 18, 0, 20, 0).getTime())
    await vi.advanceTimersByTimeAsync(1 * SEC)
    expect(stored('a')).toBe(110)
    expect(tasks.afterMidnight).toBeNull()
    await vi.advanceTimersByTimeAsync(16 * SEC)
    // Up to midnight to the day before, the rest noted for the new day's check, as on one device
    // 23:50:10 to 00:20:17, written up to the last checkpoint
    expect(shown('a')).toBe(110 + 1790 + 17)
    expect(stored('a')).toBeGreaterThanOrEqual(110 + 1790 + 17 - 10)
    expect(tasks.afterMidnight?.day).toBe('2026-12-18')
    expect(tasks.afterMidnight!.seconds).toBeGreaterThan(19 * 60)
  })

  it('a midnight on the device that only shows the timer writes nothing and starts no note', () => {
    vi.setSystemTime(new Date(2026, 11, 17, 23, 59, 30).getTime())
    board({ device: 'android', at: Date.now() })
    driver.start()
    vi.advanceTimersByTime(60 * SEC)
    expect(stored('a')).toBe(100)
    expect(tasks.afterMidnight).toBeNull()
    expect(shown('a')).toBe(160)
  })

  it('a hand-over across midnight writes the day before and notes the time after it, as on one device', async () => {
    const late = new Date(2026, 11, 17, 23, 58, 0).getTime()
    vi.setSystemTime(late)
    board({ device: 'android', at: late - 3 * MIN })
    driver.start()
    // The look at arming answers ok before midnight: this device writes from here on
    await vi.advanceTimersByTimeAsync(0)
    expect(tasks.timerWriterOf('a')?.device).toBe('mac')
    await vi.advanceTimersByTimeAsync(3 * MIN)
    expect(stored('a')).toBe(100 + 180)
    expect(tasks.afterMidnight?.day).toBe('2026-12-18')
  })
})
