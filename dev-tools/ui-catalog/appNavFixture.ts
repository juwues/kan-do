/**
 * @module appNavFixture
 * @description The app bar fixture of the `/ui` catalog (#1165): what `AppNav` reads from the running app, provided to the
 * sample below it: a fixture route (`useLiveRoute`: `/ui` has no bar of its own and selects no place), a closed day-close
 * state, a closed feedback state and, when asked, the new-day recap open (`useRecapOpen`) and a failing source in the
 * sample's own stores. The app's route, its day-close stage, its feedback draft and its recap stay untouched.
 * @responsibility
 * - The route is a ref of `{ path, fullPath, meta }`: `/tasks` selects Heute, `/statistics` Statistik, `/trash` and `/settings` the
 *   third segment; nothing navigates (the sample's links are inert, `inertActions`)
 * - `openDayClose` and `feedback.open` (the Mehr panel's rows) do nothing; the day-close state is always closed
 * - A problem is `markBroken` on a connected Todoist in the board host's throwaway stores (call under the host): the status dot on ⋯
 * - Call inside a component setup only (a fixture runs in the sample's setup): `provide` needs one
 *
 * Dev only, like everything under `dev-tools/ui-catalog/`.
 */
import { provide, readonly, ref } from 'vue'
import { DAY_CLOSE_OVERRIDE_KEY, type DayClose } from '~/composables/useDayClose'
import { LIVE_ROUTE_OVERRIDE_KEY, type LiveRoute } from '~/composables/useAppNav'
import { useBoardStore } from '~/store/board'
import { useIntegrationHealthStore } from '~/store/integrationHealth'
import { provideFeedbackFixture } from './feedbackFixture'
import { provideNewDayRecapFixture } from './newDayRecapFixture'

export interface AppNavFixtureOptions {
  /** The path the bar is on (default `/tasks`). */
  path?: string
  /** A connected source that cannot sync: the status dot on ⋯. */
  problem?: boolean
  /** The new-day recap is open: Rückblick instead of Alle and Heute. */
  recap?: boolean
}

/** A route of one path with no `appNav: false` meta, as the router's `currentRoute` would hold it on a page with a bar. */
export function createLiveRouteFixture(path: string): LiveRoute {
  return readonly(ref({ path, fullPath: path, meta: {} }))
}

/** A day-close state that is closed and stays closed. */
export function createDayCloseFixture(): DayClose {
  return { isOpen: readonly(ref(false)), open: () => {}, close: () => {}, freeze: () => {}, restoreFocus: () => {} }
}

/** Provides what the bar reads to the sample below the calling setup (a catalog fixture's body, under the board host). */
export function provideAppNavFixture({ path = '/tasks', problem = false, recap = false }: AppNavFixtureOptions = {}): void {
  provide(LIVE_ROUTE_OVERRIDE_KEY, createLiveRouteFixture(path))
  provide(DAY_CLOSE_OVERRIDE_KEY, createDayCloseFixture())
  provideFeedbackFixture()
  if (recap) provideNewDayRecapFixture()
  if (problem) {
    useBoardStore().setSources({ connected: ['todoist'], default: 'local' })
    useIntegrationHealthStore().markBroken('todoist')
  }
}
