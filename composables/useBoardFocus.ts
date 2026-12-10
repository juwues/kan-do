/**
 * @composable useBoardFocus
 * @description The board's filter as the columns and the drag order apply it (#161, since #1131 the view's filters of the
 * place that shows, `useBoardView`): hide the cards that do not match in Offen, Wartet and Erledigt, and on "Alle" in
 * "Alle Aufgaben" and Offen.
 * - A card in Jetzt is never hidden, whatever the filter (the user wants to see that Jetzt is occupied)
 * - Only the board's column lists and the drag order are filtered; the store's getters, statistics, day close, the
 *   recap and the WIP rule keep seeing every task
 * @responsibility Filter column lists; never mutates tasks
 */
import { useBoardView } from '~/composables/useBoardView'
import type { Task } from '~/types/task'
import type { ViewPlace } from '~/types/boardGrouping'

export function useBoardFocus() {
  const { applyFilter, applyFilterOf } = useBoardView()

  /** Applies the place's filters to one column's tasks (Jetzt's list passes through unchanged because its task is never hidden) */
  function applyFocus<T extends Pick<Task, 'status' | 'topic' | 'priority'>>(tasks: readonly T[]): T[] {
    return applyFilter(tasks)
  }

  /** Applies one given place's filters, e.g. "Alle"'s to a count Heute shows about the tasks under "Alle" */
  function applyFocusOf<T extends Pick<Task, 'status' | 'topic' | 'priority'>>(at: ViewPlace, tasks: readonly T[]): T[] {
    return applyFilterOf(at, tasks)
  }

  return { applyFocus, applyFocusOf }
}
