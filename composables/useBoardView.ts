/**
 * @composable useBoardView
 * @description The view of the board place that shows (#1131): what it filters (topics, priorities), how it stacks cards
 * and what its lanes split by, and the link of Heute and Alle. State lives in the board store (`views`, D6); this is the one
 * read and write side the view panel, the filter pill, the columns, stacks and the drag go through.
 * - Filters: several topics and several priorities (the board shows one pill per filtered property, each cleared on its own); within one property any picked value shows a card, across the two all
 *   must match. A card in Jetzt is never hidden. Filters end with the day they were set on (D3), stacking and lanes stay
 * - Counts (chips, hidden) cover the cards the place shows, Jetzt left out: on Heute Offen, Wartet and today's Erledigt, on
 *   "Alle" "Alle Aufgaben" and Offen (#354)
 * - Every change applies to this place only; while linked, to both (the store writes both copies)
 * - Linking (`useBoardViewLink`) makes the other place take this view at once, with a toast whose Rückgängig puts both places back
 * - A change that re-lays the columns runs through `useBoardGlide` (#642)
 * @responsibility Read and change the current place's view; never mutates tasks
 */
import { computed } from 'vue'
import { useBoardStore } from '~/store/board'
import { useTasksStore } from '~/store/tasks'
import { useBoardPlace } from '~/composables/useBoardPlace'
import { useBoardGlide } from '~/composables/useBoardGlide'
import { useToday } from '~/composables/useToday'
import { TaskStatus } from '~/types/taskStatus'
import type { Task } from '~/types/task'
import type { BoardView, LaneKey, ViewPlace } from '~/types/boardGrouping'
import { HIGH, LOW, REGULAR, normalizePriority } from '~/lib/priority'
import { dayKey } from '~/utils/recapDay'
import { effectiveLaneKey, laneChoices as lanesOffered } from '~/utils/taskGrouping'

/** With more topics than this the topic chips give way to one Thema row and its sub page (D4) */
export const TOPIC_CHIP_LIMIT = 6

export interface TopicChoice {
  topic: string
  count: number
}

export interface PriorityChoice {
  value: number
  count: number
}

type FilterTask = Pick<Task, 'status' | 'topic' | 'priority'>

/** Pure filter: a task stays when it runs in Jetzt, or matches any picked topic and any picked priority */
export function passesFilter(task: FilterTask, filter: { topics: readonly string[], priorities: readonly number[] }): boolean {
  if (task.status === TaskStatus.Progress) return true
  if (filter.topics.length > 0 && !filter.topics.includes(task.topic ?? '')) return false
  if (filter.priorities.length > 0 && !filter.priorities.includes(normalizePriority(task.priority))) return false
  return true
}

export function useBoardView() {
  const boardStore = useBoardStore()
  const tasksStore = useTasksStore()
  const { place: boardPlace } = useBoardPlace()
  const { around } = useBoardGlide()
  const { today } = useToday()

  const place = computed<ViewPlace>(() => boardPlace.value)
  const otherPlace = computed<ViewPlace>(() => (place.value === 'all' ? 'today' : 'all'))
  const view = computed<BoardView>(() => boardStore.viewOf(place.value))
  const linked = computed(() => boardStore.boardViews.linked)
  /** The filters that apply now (an earlier day's are gone) */
  const filter = computed(() => boardStore.activeFilterOf(place.value))
  const filterCount = computed(() => filter.value.topics.length + filter.value.priorities.length)

  /** The lanes this board offers and the key the place renders with (Speicherort only with several storage locations) */
  const laneChoices = computed(() => lanesOffered(tasksStore.hasMultipleSources))
  const laneKey = computed<LaneKey>(() => effectiveLaneKey(view.value.lanes, tasksStore.hasMultipleSources))

  /** Not the plain view: a filter, stacking or lanes are on (the trigger's dot) */
  const changed = computed(() => filterCount.value > 0 || view.value.stack.enabled || laneKey.value !== 'off')

  /** The cards the filter can keep or hide: the cards the place shows, Jetzt left out */
  const filterable = computed(() => (place.value === 'all'
    ? [...tasksStore.tasksNotPlanned, ...tasksStore.tasksOpen]
    : [...tasksStore.tasksOpen, ...tasksStore.tasksWaiting, ...tasksStore.tasksDoneToday]))

  /** The topics on those cards with their count, most cards first, then by name; a picked topic stays offered at 0 */
  const topicChoices = computed<TopicChoice[]>(() => {
    const counts = new Map<string, number>()
    for (const task of filterable.value) {
      if (task.topic) counts.set(task.topic, (counts.get(task.topic) ?? 0) + 1)
    }
    for (const topic of filter.value.topics) {
      if (!counts.has(topic)) counts.set(topic, 0)
    }
    return [...counts]
      .map(([topic, count]) => ({ topic, count }))
      .sort((a, b) => b.count - a.count || a.topic.localeCompare(b.topic))
  })

  /** The three levels, high to low, with their counts */
  const priorityChoices = computed<PriorityChoice[]>(() => [HIGH, REGULAR, LOW].map(value => ({
    value,
    count: filterable.value.filter(task => normalizePriority(task.priority) === value).length,
  })))

  function passes(task: FilterTask): boolean {
    return passesFilter(task, filter.value)
  }

  /** Applies the place's filters to one column's tasks */
  function applyFilter<T extends FilterTask>(tasks: readonly T[]): T[] {
    return filterCount.value === 0 ? [...tasks] : tasks.filter(passes)
  }

  /** The filters of a given place, whichever shows: a count about "Alle" on Heute counts what "Alle" would show */
  function applyFilterOf<T extends FilterTask>(at: ViewPlace, tasks: readonly T[]): T[] {
    const own = boardStore.activeFilterOf(at)
    return own.topics.length + own.priorities.length === 0 ? [...tasks] : tasks.filter(task => passesFilter(task, own))
  }

  /** Cards the filters hide right now (Jetzt excluded) */
  const hiddenCount = computed(() => (filterCount.value === 0 ? 0 : filterable.value.filter(task => !passes(task)).length))

  /** A filter change starts from the filters that apply now (an earlier day's are dropped) and dates them today */
  function changeFilter(change: (topics: string[], priorities: number[]) => { topics: string[], priorities: number[] }) {
    const now = filter.value
    const next = change([...now.topics], [...now.priorities])
    void around(() => boardStore.updateView(place.value, current => ({
      ...current,
      ...next,
      filterDay: next.topics.length + next.priorities.length > 0 ? dayKey(today.value) : null,
    })))
  }

  const toggled = <T>(list: T[], value: T): T[] => (list.includes(value) ? list.filter(v => v !== value) : [...list, value])

  function toggleTopic(topic: string) {
    changeFilter((topics, priorities) => ({ topics: toggled(topics, topic), priorities }))
  }

  function togglePriority(level: number) {
    changeFilter((topics, priorities) => ({ topics, priorities: toggled(priorities, level) }))
  }

  /** Removes every filter of this place (both, while linked) */
  function clearFilters() {
    changeFilter(() => ({ topics: [], priorities: [] }))
  }

  /** Removes the topic filter only (its pill's ✕) */
  function clearTopics() {
    changeFilter((_topics, priorities) => ({ topics: [], priorities }))
  }

  /** Removes the priority filter only (its pill's ✕) */
  function clearPriorities() {
    changeFilter(topics => ({ topics, priorities: [] }))
  }

  function setLanes(key: LaneKey) {
    void around(() => boardStore.updateView(place.value, current => ({ ...current, lanes: key })))
  }

  /** Unlinks: both places keep the shared view. Linking goes through `useBoardViewLink` (it raises the undo toast) */
  function unlink() {
    boardStore.setViewsLinked(place.value, false)
  }

  return {
    place, otherPlace, view, linked, filter, filterCount, laneChoices, laneKey, changed,
    topicChoices, priorityChoices, hiddenCount, passes, applyFilter, applyFilterOf,
    toggleTopic, togglePriority, clearFilters, clearTopics, clearPriorities, setLanes, unlink,
  }
}
