/**
 * @module newDayRecapFixture
 * @description The new-day recap fixture of the `/ui` catalog (#1164): a `NewDayRecap` (the return type of
 * `useNewDayRecap`) open on a fixed snapshot of the demo board's day before `FIXTURE_NOW`, provided under
 * `NEW_DAY_RECAP_OVERRIDE_KEY` to the sample below it. NewDayRecap renders from it in place on its stage; the app's recap
 * state, its marker and the board stay untouched, and `useRecapOpen()` below it reads the fixture too (the app bar, #1165).
 * @responsibility
 * - The snapshot is the demo board built for the day before `FIXTURE_NOW`: its done tasks are "Gestern erledigt", its Jetzt,
 *   Offen and Wartet tasks the still-open deck; `when` comes from the app's own `recapWhen`
 * - Every action is inert: `check`, `leave` and `finishLeave` do nothing, `listenForReturn` adds no listener; `inPlace`
 *   keeps the stage where it is mounted and <html> unmarked
 * - Call inside a component setup only (a fixture runs in the sample's setup): `provide` needs one
 *
 * Dev only, like everything under `dev-tools/ui-catalog/`.
 */
import { computed, provide, readonly, ref } from 'vue'
import { buildDemoBoard } from '~/lib/demo-board'
import { NEW_DAY_RECAP_OVERRIDE_KEY, type NewDayRecap, type RecapSnapshot } from '~/composables/useNewDayRecap'
import { dayKey, recapWhen } from '~/utils/recapDay'
import { newestCompletedAt } from '~/utils/doneDayLabel'
import { TaskStatus } from '~/types/taskStatus'
import type { Task } from '~/types/task'
import { FIXTURE_NOW } from './fixtureData'

/** The demo board's day before `FIXTURE_NOW` as the recap shows it; `allDone` drops the still-open deck. */
export function fixtureRecapSnapshot({ allDone = false }: { allDone?: boolean } = {}): RecapSnapshot {
  const yesterday = new Date(FIXTURE_NOW.getFullYear(), FIXTURE_NOW.getMonth(), FIXTURE_NOW.getDate() - 1, 17, 30)
  const { tasks } = buildDemoBoard(yesterday, 'catalog-recap')
  const time = (task: Task) => new Date(task.completedAt ?? 0).getTime()
  const done = tasks.filter(task => task.status === TaskStatus.Done).sort((a, b) => time(a) - time(b))
  const order = [TaskStatus.Progress, TaskStatus.Open, TaskStatus.Waiting]
  const undone = allDone ? [] : order.flatMap(status => tasks.filter(task => task.status === status && !task.notPlanned))
  return {
    done,
    undone,
    when: recapWhen(newestCompletedAt(done) ?? yesterday, FIXTURE_NOW),
    dayKey: dayKey(FIXTURE_NOW),
  }
}

/** Builds the fixture's `NewDayRecap` (exported for its tests; samples use `provideNewDayRecapFixture`). */
export function createNewDayRecapFixture(snapshot: RecapSnapshot): NewDayRecap {
  return {
    isOpen: readonly(ref(true)),
    snapshot: computed(() => snapshot),
    check: () => {},
    listenForReturn: () => () => {},
    leave: () => {},
    finishLeave: () => {},
    inPlace: true,
  }
}

/** Provides a recap fixture to the sample below the calling setup (a catalog fixture's body). */
export function provideNewDayRecapFixture(snapshot: RecapSnapshot = fixtureRecapSnapshot()): NewDayRecap {
  const recap = createNewDayRecapFixture(snapshot)
  provide(NEW_DAY_RECAP_OVERRIDE_KEY, recap)
  return recap
}
