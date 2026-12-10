/**
 * @composable useBoardViewLink
 * @description The link of the views of Heute and Alle (#1131, D2 3A): turning it on makes the other place take the view
 * of the place that shows at once; turning it off leaves both places with the shared view. No toast: the link switch's own
 * label and hint line show the state (user, sprint test round 3).
 * @responsibility The link switch's action; the state is the board store's `views`
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useBoardStore } from '~/store/board'
import { useBoardView } from '~/composables/useBoardView'
import type { ViewPlace } from '~/types/boardGrouping'

export function useBoardViewLink() {
  const boardStore = useBoardStore()
  const { place, otherPlace, linked, unlink } = useBoardView()
  const { t } = useI18n()

  const placeName = (p: ViewPlace) => t(p === 'all' ? 'board.view.placeAll' : 'board.view.placeToday')
  const otherName = computed(() => placeName(otherPlace.value))

  function setLinked(on: boolean) {
    if (on === linked.value) return
    if (!on) {
      unlink()
      return
    }
    boardStore.setViewsLinked(place.value, true)
  }

  return { linked, otherName, setLinked }
}
