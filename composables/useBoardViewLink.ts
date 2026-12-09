/**
 * @composable useBoardViewLink
 * @description The link of the views of Heute and Alle (#1131, D2 3A): turning it on makes the other place take the view
 * of the place that shows at once and raises a toast whose Rückgängig puts both places and the link back; turning it off
 * leaves both places with the shared view.
 * @responsibility The link switch's action and its undo toast; the state is the board store's `views`
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useToast } from '#imports'
import { useBoardStore } from '~/store/board'
import { useBoardView } from '~/composables/useBoardView'
import { useBoardGlide } from '~/composables/useBoardGlide'
import { cloneViews, type ViewPlace } from '~/types/boardGrouping'

/** How long the link toast offers Rückgängig */
export const LINK_TOAST_MS = 6000

export function useBoardViewLink() {
  const boardStore = useBoardStore()
  const { place, otherPlace, linked, unlink } = useBoardView()
  const { around } = useBoardGlide()
  const toast = useToast()
  const { t } = useI18n()

  const placeName = (p: ViewPlace) => t(p === 'all' ? 'board.view.placeAll' : 'board.view.placeToday')
  const otherName = computed(() => placeName(otherPlace.value))

  function setLinked(on: boolean) {
    if (on === linked.value) return
    if (!on) {
      unlink()
      return
    }
    const snapshot = cloneViews(boardStore.boardViews)
    const from = place.value
    boardStore.setViewsLinked(from, true)
    toast.add({
      id: 'board-view-link',
      title: t('board.view.linkedToast', { place: placeName(otherPlace.value), from: placeName(from) }),
      color: 'neutral',
      duration: LINK_TOAST_MS,
      actions: [{
        label: t('common.undo'),
        color: 'neutral',
        variant: 'soft',
        onClick: () => { void around(() => boardStore.restoreViews(snapshot)) },
      }],
    })
  }

  return { linked, otherName, setLinked }
}
