/**
 * @composable useTaskTimerDriver
 * @description App-level driver of the task timers (#352): a task in Jetzt is timed by exactly one running
 * timer per page for exactly as long as it is in Jetzt, whichever page is open. The task's status decides, not a card:
 * `start()` arms every Jetzt task and watches the Jetzt ids, arming a task that enters Jetzt and disarming one
 * that leaves it or is removed. Called once from `app.vue`.
 * @responsibility
 * - Own the arm/disarm decisions; the intervals live in `lib/taskTimers`
 * - Keep `task.timerId` equal to the registry's handle (a persisted `timerId` of an earlier page load is
 *   never cleared, only overwritten: the number may equal a live interval of this page)
 * - Tell the work-session tracker (#600) where a timer is armed and stopped; the tick itself never touches it
 * - Wall-clock time (#1053): a tick counts the seconds that passed since the timer's previous tick (`advance`), never
 *   "one second per tick": a hidden or backgrounded page is throttled (WebKit, App Nap: a tick a minute or none) and a
 *   sleeping Mac fires no tick at all, and the time still counts. The milliseconds left over carry to the next tick; a
 *   clock set back counts nothing for that tick. A stretch longer than the away grace in which no tick fired counts as
 *   away (the user was not working in a page that did not run). Every write (checkpoint, stop, `pagehide`, page hidden)
 *   first adds the time since the last tick
 * - A tick writes no store (#286): the seconds are collected in `lib/liveTime` and written into the store every
 *   `LIVE_CHECKPOINT_SECONDS`, when a timer stops, on `pagehide` and when the page turns hidden
 * - Midnight (#356): each tick knows its local day. The first count of a timer on a later day than its previous one
 *   means the timer ran across midnight: its stretch is split at the midnight that starts the current day, the part up
 *   to it is written with the seconds collected so far (they belong to the day before, the crossing second included),
 *   and from then on, the rest of the stretch first, the store notes what the timer counts while the user is away
 *   from the window (`lib/appPresence`, `beginAfterMidnight`), for the new day's check to ask the user about (`useNewDay().check`; it removes nothing itself). Each tick
 *   is tagged away or present; a second counted with the user in the window is never noted. The wall-clock stretch of the away ticks (`lib/liveTime` spans) goes to the store with the seconds, for the Statistik work sessions to be cut by it. A task that enters Jetzt anew starts without such a note
 * - One device writes a running timer (#1343): when devices share the data file, only the device that put the task into
 *   Jetzt writes its seconds (its stamp in `tasks-store.timerWriters`, renewed with each write); another device counts
 *   for its display only (`lib/timerWriter`). Once the stamp is `TIMER_HANDOVER_MS` old, that device takes the timer
 *   over, after one fresh look at the file answers `ok`, and writes from then on what it counted since its page armed the
 *   timer. The writing device itself, after a silence that long (sleep, throttled page), makes the same look before its
 *   next write. The passive writes (checkpoint, midnight, `pagehide`, page hidden) follow this; a stop writes the count
 *   on any device except one that only shows the timer while its writer is active (that device counted it). Work sessions open only where this device writes the timer
 * - `stopTaskTimer` is the one explicit stop (day close, delete, disconnect); `resumeTaskTimer` undoes it for a
 *   task that stayed in Jetzt because the operation that stopped it failed
 */
import { watch, type WatchStopHandle } from 'vue'
import { armTaskTimer, disarmAllTaskTimers, disarmTaskTimer, isResumeEntry, isTaskTimerArmed } from '~/lib/taskTimers'
import { LIVE_CHECKPOINT_SECONDS, addLiveSeconds, discardLiveSeconds, forgetLiveAwaySpans, liveAwaySecondsOf, liveAwaySpansOf, liveSecondsOf, liveTimeSpent, settleLiveAwaySpans, unsavedLiveSecondsIds } from '~/lib/liveTime'
import { AWAY_GRACE_MS, isAway, startPresence, stopPresence } from '~/lib/appPresence'
import { useTasksStore } from '~/store/tasks'
import { applyDataStatus, dataState, getDataBackend } from '~/lib/dataStorage'
import { TIMER_HANDOVER_MS, pendingTimerLooks, timerWriteDecision } from '~/lib/timerWriter'
import { beginWorkSession, endAllWorkSessions, endWorkSession } from '~/composables/useWorkSessionTracking'
import { TaskStatus } from '~/types/taskStatus'
import { dayKey } from '~/utils/recapDay'

/**
 * The clock of each armed timer, runtime only: `at`, the wall-clock time its counting reached (its arming, then each
 * count); `carryMs`, the milliseconds counted after the last whole second; `day`, the local day it last counted on
 * (how a count sees that midnight passed; never moves back with a clock set back).
 */
const clocks = new Map<string, { at: number; carryMs: number; day: string }>()

function startOfLocalDay(now: number): number {
  const date = new Date(now)
  date.setHours(0, 0, 0, 0)
  return date.getTime()
}

/** How long a look at the data file that did not answer `ok` keeps this device from asking again (#1343). */
const LOOK_AGAIN_MS = 15_000

/** The timers whose next write waits for a look at the data file: the device's own, after a long silence (#1343). */
const needsLook = new Set<string>()

/** Per timer, when a look that did not answer `ok` may be asked again (#1343). */
const lookAgainAt = new Map<string, number>()

/** This device's id on the shared data file; empty on web, where no other device writes the same data. */
function thisDevice(): string {
  return dataState.available ? dataState.deviceId : ''
}

/**
 * Whether this device writes the timer of `taskId` now (#1343): `write`, `view` (another device does) or `wait` (a
 * look at the data file has to answer first: a hand-over, or this device's first write after a long silence).
 * `startLook`: ask for that look now (not from `pagehide`, where nothing asynchronous finishes).
 */
function writerState(taskId: string, now: number = Date.now(), startLook = true): 'write' | 'view' | 'wait' {
  const device = thisDevice()
  if (!device) return 'write'
  if (pendingTimerLooks.has(taskId)) return 'wait'
  const decision = timerWriteDecision(useTasksStore().timerWriterOf(taskId), device, now)
  if (decision === 'view') return 'view'
  if (decision === 'write' && !needsLook.has(taskId)) return 'write'
  // A look that did not answer ok: a hand-over stays a viewer's, while this device's own timer still waits (its
  // midnight split and its seconds are held for the next look, never handled as a viewer's)
  if ((lookAgainAt.get(taskId) ?? 0) > now) return decision === 'write' ? 'wait' : 'view'
  if (startLook) lookAtDataFile(taskId)
  return 'wait'
}

/**
 * One fresh look at the data file before this device writes a timer it may not own any more (#1343): a write of
 * another device since this page loaded turns the status into `conflict`, and then this device writes nothing for the
 * timer (the user reloads). On `ok` it takes the timer (stamps itself) and writes what it collected.
 */
function lookAtDataFile(taskId: string): void {
  const backend = getDataBackend()
  if (!backend) {
    settleLook(taskId, dataState.status === 'ok')
    return
  }
  pendingTimerLooks.add(taskId)
  backend.retry().then(
    (payload) => {
      applyDataStatus(payload)
      settleLook(taskId, payload.status === 'ok')
    },
    () => settleLook(taskId, false),
  )
}

function settleLook(taskId: string, ok: boolean): void {
  pendingTimerLooks.delete(taskId)
  // The timer stopped meanwhile (the task left Jetzt, the driver stopped): nothing to take
  if (!clocks.has(taskId)) return
  const now = Date.now()
  if (!ok) {
    lookAgainAt.set(taskId, now + LOOK_AGAIN_MS)
    return
  }
  needsLook.delete(taskId)
  lookAgainAt.delete(taskId)
  const device = thisDevice()
  const tasksStore = useTasksStore()
  if (!device || timerWriteDecision(tasksStore.timerWriterOf(taskId), device, now) === 'view') return
  tasksStore.stampTimerWriter(taskId, { device, at: now })
  beginWorkSession(taskId)
  advance(taskId, now)
  commitLiveTime(taskId)
}

/**
 * Writes the seconds a task's timer has collected into the store. A task that is gone has nothing to write them
 * to: they go with it. Whatever the task's status is now (a stop after a move out of Jetzt still counts what
 * the timer ran). `how`: `stop` writes on any device but one whose writer is still active (#1343, D5); `tick` and
 * `flush` only where this device writes the timer, and only `tick` may ask for the look a hand-over needs.
 */
function commitLiveTime(taskId: string, how: 'tick' | 'flush' | 'stop' = 'tick'): void {
  const seconds = liveSecondsOf(taskId)
  if (seconds <= 0) return
  const tasksStore = useTasksStore()
  if (!tasksStore.task(taskId)) {
    discardLiveSeconds(taskId)
    return
  }
  const device = thisDevice()
  if (how === 'stop') {
    // A device that only shows the timer while its writer is active (a pull or a store replace moved the task out of
    // Jetzt here, or the user did within 2 minutes of the writer's last save): the writer counted this time, so this
    // device's display count is not added (#1343, D5)
    if (device && timerWriteDecision(tasksStore.timerWriterOf(taskId), device, Date.now()) === 'view') {
      discardLiveSeconds(taskId)
      return
    }
  } else if (writerState(taskId, Date.now(), how === 'tick') !== 'write') return
  const writer = device ? { device, at: Date.now() } : undefined
  if (tasksStore.addTrackedSeconds(taskId, seconds, liveAwaySecondsOf(taskId), liveAwaySpansOf(taskId), writer)) {
    discardLiveSeconds(taskId)
    settleLiveAwaySpans(taskId)
  }
}

/**
 * Writes what the timer of `taskId` has collected into the store now and lets it run on (#387): the new day's check
 * reads the stored time and the note of the time after midnight of a task that stays in Jetzt.
 */
export function checkpointTaskTimer(taskId: string): void {
  advance(taskId)
  commitLiveTime(taskId)
}

/**
 * The exact total of a task now, without writing anything: stored time, the collected seconds and the whole seconds
 * since its timer last counted (#1053). What a stop would write; `liveTimeSpent` (the display) lags it until the next
 * tick, which in a throttled page can be a minute. For a task without a running timer it is `liveTimeSpent`.
 */
export function exactTimeSpent(task: { id: string; timeSpentSeconds?: number | null }): number {
  const clock = clocks.get(task.id)
  const pendingMs = clock ? Date.now() - clock.at + clock.carryMs : 0
  return liveTimeSpent(task) + (pendingMs > 0 ? Math.floor(pendingMs / 1000) : 0)
}

/** Writes the collected seconds of every task: before the page can go away and before anything reads the stored time. */
function flushLiveTime(): void {
  for (const taskId of clocks.keys()) advance(taskId)
  for (const taskId of unsavedLiveSecondsIds()) commitLiveTime(taskId, 'flush')
}

function onPageHide(): void {
  flushLiveTime()
}

function onVisibilityChange(): void {
  if (document.visibilityState === 'hidden') flushLiveTime()
}

/**
 * Stops the timer of a task (registry and `timerId`). Does not re-arm while the task stays in Jetzt:
 * the driver arms only on entering Jetzt and at start.
 * @returns whether a timer was running
 */
export function stopTaskTimer(taskId: string): boolean {
  // The time since the last tick counts too: in a throttled page that can be a minute or more (#1053)
  advance(taskId)
  return endTimer(taskId)
}

/** `stopTaskTimer` without counting the time since the last tick: for a tick that finds its task gone or out of Jetzt. */
function endTimer(taskId: string): boolean {
  commitLiveTime(taskId, 'stop')
  const wasArmed = disarmTaskTimer(taskId)
  clocks.delete(taskId)
  forgetTimerLook(taskId)
  forgetLiveAwaySpans(taskId)
  endWorkSession(taskId)
  const tasksStore = useTasksStore()
  tasksStore.dropTimerWriter(taskId)
  const task = tasksStore.task(taskId)
  if (task && task.timerId !== null) {
    tasksStore.updateTask(taskId, { timerId: null })
    return true
  }
  return wasArmed
}

let stopWatching: WatchStopHandle | null = null

function forgetTimerLook(taskId: string): void {
  needsLook.delete(taskId)
  lookAgainAt.delete(taskId)
}

/**
 * Arms the timer of a Jetzt task. `entered`: the task just entered Jetzt on this device, which makes this device the
 * one that writes its timer (#1343); arming at page load stamps nothing (a device that is only looked at writes nothing).
 */
function armJetztTask(taskId: string, entered = false): void {
  const tasksStore = useTasksStore()
  const handle = armTaskTimer(taskId, () => tick(taskId))
  const now = Date.now()
  clocks.set(taskId, { at: now, carryMs: 0, day: dayKey(new Date(now)) })
  forgetTimerLook(taskId)
  tasksStore.updateTask(taskId, { timerId: handle })
  const device = thisDevice()
  if (entered && device) tasksStore.stampTimerWriter(taskId, { device, at: now })
  // Work sessions are written where the timer is (#1343); a hand-over opens one when it takes the timer
  if (writerState(taskId, now) === 'write') beginWorkSession(taskId)
}

/**
 * Restarts the timer of a task that is still in Jetzt after an explicit stop whose operation then failed
 * (a fail-closed disconnect, a refused day close). No-op when the task left Jetzt or is already timed.
 * @returns whether a timer was started
 */
export function resumeTaskTimer(taskId: string): boolean {
  const task = useTasksStore().task(taskId)
  if (!task || task.status !== TaskStatus.Progress || isTaskTimerArmed(taskId)) return false
  armJetztTask(taskId, true)
  return true
}

/**
 * Collects the wall-clock time since the timer of `taskId` last counted (#1053), with the midnight split (#356).
 * No-op for a task without a running timer.
 */
function advance(taskId: string, now: number = Date.now()): void {
  const clock = clocks.get(taskId)
  if (!clock) return
  const elapsedMs = now - clock.at + clock.carryMs
  // The wall-clock silence since the last count, without the carry (a held midnight stretch is no silence)
  const silentMs = now - clock.at
  clock.at = now
  // A clock set back: nothing passed that can be told, count on from here
  if (elapsedMs < 0) {
    clock.carryMs = 0
    return
  }
  const seconds = Math.floor(elapsedMs / 1000)
  clock.carryMs = elapsedMs - seconds * 1000
  // Silent this long (sleep, a throttled page): another device may have taken the timer over meanwhile (#1343)
  if (silentMs >= TIMER_HANDOVER_MS && thisDevice()) needsLook.add(taskId)
  // A page that ran no tick for longer than the grace was not one the user worked in
  const away = isAway(now) || elapsedMs > AWAY_GRACE_MS
  let after = seconds
  const today = dayKey(new Date(now))
  // Another device writes this timer (#1343): its midnight is that device's to note; here only the day moves on
  if (today > clock.day && writerState(taskId, now) === 'view') clock.day = today
  if (today > clock.day) {
    // Across midnight (also after a sleep, over several midnights): the stretch up to the midnight that starts today,
    // the crossing second included, and everything collected belong to the day before. Only once they are written
    // does the note for the new day start, so none of them is ever counted as "after midnight"; a write that is held
    // (a batch move) is tried again with the next count, the rest of the stretch waiting in the carry
    const from = now - seconds * 1000
    const before = Math.min(seconds, Math.max(0, Math.ceil((startOfLocalDay(now) - from) / 1000)))
    after = seconds - before
    addLiveSeconds(taskId, before, away, now - after * 1000)
    commitLiveTime(taskId)
    if (liveSecondsOf(taskId) > 0) {
      clock.carryMs += after * 1000
      return
    }
    useTasksStore().beginAfterMidnight(taskId, today)
    clock.day = today
  }
  addLiveSeconds(taskId, after, away, now)
}

/**
 * A tick of the timer: collects the time since the last one (outside the store, #286) and writes it at the
 * checkpoint; a task that is gone or no longer in Jetzt disarms itself.
 */
function tick(taskId: string): void {
  const task = useTasksStore().task(taskId)
  if (!task || task.status !== TaskStatus.Progress) {
    endTimer(taskId)
    return
  }
  advance(taskId)
  if (liveSecondsOf(taskId) >= LIVE_CHECKPOINT_SECONDS) commitLiveTime(taskId)
}

export function useTaskTimerDriver() {
  const tasksStore = useTasksStore()

  function stop(): void {
    flushLiveTime()
    window.removeEventListener('pagehide', onPageHide)
    document.removeEventListener('visibilitychange', onVisibilityChange)
    stopWatching?.()
    stopWatching = null
    disarmAllTaskTimers()
    clocks.clear()
    needsLook.clear()
    lookAgainAt.clear()
    stopPresence()
    endAllWorkSessions()
  }

  /** Arms every Jetzt task and follows the Jetzt column from here on. Idempotent (a re-run disarms first). */
  function start(): void {
    stop()
    startPresence()
    window.addEventListener('pagehide', onPageHide)
    document.addEventListener('visibilitychange', onVisibilityChange)

    // A persisted handle belongs to an earlier page load and may equal a live interval of this one
    // (app.vue, pages/tasks.vue): overwrite it, never clearInterval it.
    for (const task of tasksStore.tasks) {
      if (task.timerId !== null) tasksStore.updateTask(task.id, { timerId: null })
    }
    for (const task of tasksStore.tasksProgress) armJetztTask(task.id)

    // flush 'sync': a status change cannot produce one more write on a task that already left Jetzt
    stopWatching = watch(
      () => tasksStore.tasksProgress.map((task) => task.id),
      (ids, previous) => {
        const now = new Set(ids)
        const before = new Set(previous)
        for (const id of before) if (!now.has(id)) stopTaskTimer(id)
        // Compared with the previous ids, not the registry: an explicit stop of a task that stays in Jetzt stays stopped
        for (const id of now) {
          if (before.has(id)) continue
          // Entered Jetzt by the user's hand: whatever an earlier run counted after midnight is no longer asked about (#356).
          // A resume of the Now window's pause (#405) is the same run going on: its note stays
          if (!isResumeEntry(id)) tasksStore.clearAfterMidnight(id)
          armJetztTask(id, true)
        }
      },
      { flush: 'sync' },
    )
  }

  return { start, stop }
}
