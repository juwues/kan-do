import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useBoardGlide } from '~/composables/useBoardGlide'
import { useBoardStore } from '~/store/board'
import { useBoardView } from '~/composables/useBoardView'
import { useNotionConfigStore } from '~/store/notionConfig'
import { useTasksStore } from '~/store/tasks'
import type { GroupKey, GroupingOption } from '~/types/boardGrouping'
import { buildGroupingOptions } from '~/utils/groupingOptions'

/**
 * The grouping options the board offers and the key it renders with (#323).
 *
 * On a mixed board (tasks from 2+ sources) only the properties every source has are offered. The persisted
 * key is never rewritten for that: while it is not offered the board shows the first option (display only),
 * so a Notion `custom:*` choice is back as soon as the board is single-source again. Only an explicit choice
 * in the menu writes the key. Turning stacking on or off and picking the key glide the cards to their new places (#610).
 * Since #1131 stacking belongs to the view of the place that shows (`useBoardView`): Heute and Alle stack on their own.
 */
export function useBoardGrouping() {
  const { t } = useI18n()
  const boardStore = useBoardStore()
  const tasksStore = useTasksStore()
  const notionConfigStore = useNotionConfigStore()
  const { around } = useBoardGlide()
  const { view, place } = useBoardView()

  /** Stacking of the place that shows: on, and the stored key */
  const grouping = computed(() => view.value.stack)
  const groupingEnabled = computed(() => grouping.value.enabled)

  const groupingOptions = computed<GroupingOption[]>(() =>
    buildGroupingOptions({
      customProperties: notionConfigStore.config?.propertyMapping.customProperties ?? [],
      mixedBoard: tasksStore.hasMultipleSources,
      topicLabel: t('board.grouping.topic'),
      activityLabel: t('board.grouping.activity'),
      priorityLabel: t('board.grouping.priority'),
    }),
  )

  const effectiveGroupKey = computed<GroupKey | null>(() => {
    const key = grouping.value.key
    if (!key) return null
    if (groupingOptions.value.some((option) => option.value === key)) return key
    return groupingOptions.value[0]?.value ?? null
  })

  /** Switching stacking on with no key picks the first offered option (the intro hint's "Karten stapeln", #470, #1131) */
  function setGroupingEnabled(enabled: boolean) {
    const firstOption = groupingOptions.value[0]?.value ?? null
    void around(() => boardStore.updateView(place.value, current => ({
      ...current,
      stack: { enabled, key: enabled && !current.stack.key ? firstOption : current.stack.key },
    })))
  }

  /**
   * Stacking as one choice (#1131 round 2, the panel's "Karten stapeln" segments): a key turns it on with that key and
   * writes it; `null` ("Aus") turns it off and keeps the stored key, so turning it on elsewhere brings it back
   */
  function setStacking(key: GroupKey | null) {
    void around(() => boardStore.updateView(place.value, current => ({
      ...current,
      stack: key ? { enabled: true, key } : { ...current.stack, enabled: false },
    })))
  }

  return { groupingOptions, groupingEnabled, effectiveGroupKey, setGroupingEnabled, setStacking }
}
