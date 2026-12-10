import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { defineComponent, h, nextTick } from 'vue'
import UiCatalogBoardHost from '~/dev-tools/ui-catalog/BoardSampleHost.vue'
import { useBoardStore } from '~/store/board'
import { useTasksStore } from '~/store/tasks'
import columnItemCard from '~/dev-tools/ui-catalog/fixtures/columnItemCard'
import columnItemGap from '~/dev-tools/ui-catalog/fixtures/columnItemGap'
import columnItemStack from '~/dev-tools/ui-catalog/fixtures/columnItemStack'
import columnItemStackHeader from '~/dev-tools/ui-catalog/fixtures/columnItemStackHeader'
import completionBurstCard from '~/dev-tools/ui-catalog/fixtures/completionBurstCard'
import timeboxNudgeCard from '~/dev-tools/ui-catalog/fixtures/timeboxNudgeCard'
import calendarMonth, { CALENDAR_MONTH } from '~/dev-tools/ui-catalog/fixtures/calendarMonth'
import { FIXTURE_NOW } from '~/dev-tools/ui-catalog/fixtureData'
import UCalendarEntry from '~/catalog/input/UCalendar.catalog'
import { TaskStatus } from '~/types/taskStatus'
import type { Task } from '~/types/task'
import type { CatalogFixture } from '~/dev-tools/ui-catalog/useCatalog'

// The drag-and-drop provider is not under test: a plain box keeps jsdom out of dnd-kit's DOM measuring.
vi.mock('@dnd-kit/vue', () => ({ DragDropProvider: { name: 'DragDropProvider', template: '<div><slot /></div>' } }))

const context = { t: (key: string) => key, locale: 'de' }

/** Runs a fixture the way the sample does: during setup, below the board host, so it resolves the sample's own stores. */
function runInHost(fixture: CatalogFixture, appPinia = createPinia()) {
  setActivePinia(appPinia)
  const result: { props: Record<string, unknown>, board: ReturnType<typeof useBoardStore>, tasks: ReturnType<typeof useTasksStore> } = {} as never
  const Probe = defineComponent({
    setup() {
      result.props = fixture(context)
      result.board = useBoardStore()
      result.tasks = useTasksStore()
      return () => h('i')
    },
  })
  const wrapper = mount(UiCatalogBoardHost, { slots: { default: () => h(Probe) }, global: { plugins: [appPinia] } })
  return { ...result, wrapper, appPinia }
}

describe('the card samples of /ui (#1155)', () => {
  afterEach(() => vi.restoreAllMocks())

  it('BoardColumnItem: one item of each kind, built from the sample board\'s demo tasks', () => {
    const kinds = [columnItemCard, columnItemStack, columnItemStackHeader, columnItemGap].map(fixture => (runInHost(fixture).props.item as { kind: string }).kind)
    expect(kinds).toEqual(['card', 'stack', 'stack-header', 'gap'])
    const stack = runInHost(columnItemStack).props.item as { tasks: unknown[] }
    expect(stack.tasks).toHaveLength(2)
    const header = runInHost(columnItemStackHeader).props.item as { count: number, firstTask: { topic: string } }
    expect(header).toMatchObject({ count: 2, firstTask: { topic: 'Baustelle Müller' } })
    expect((runInHost(columnItemGap).props.item as { gap: { paused: boolean } }).gap.paused).toBe(true)
  })

  it('the nudge is asked for in the sample\'s board store, never the app\'s, and asked again after an answer or Escape', async () => {
    const appPinia = createPinia()
    const appBoard = useBoardStore(appPinia)
    const sample = runInHost(timeboxNudgeCard, appPinia)
    const task = sample.props.task as Task
    expect(task.status).toBe(TaskStatus.Progress)
    expect(task.timeBoxSeconds).toBeNull()
    expect(sample.props.layer).toEqual({ task })
    expect(sample.board.timeboxNudgeTaskId).toBe(task.id)
    expect(appBoard.timeboxNudgeTaskId).toBeNull()

    // an answer sets the timebox, then the layer ends: the sample forgets the answer and asks again
    sample.tasks.updateTask(task.id, { timeBoxSeconds: 900 })
    sample.board.endTimeboxNudge(task.id)
    await nextTick()
    expect(sample.board.timeboxNudgeTaskId).toBe(task.id)
    expect(sample.tasks.task(task.id)!.timeBoxSeconds).toBeNull()
    expect(appBoard.timeboxNudgeTaskId).toBeNull()
    sample.wrapper.unmount()
  })

  it('the burst sample takes a done card of the sample board', () => {
    expect((runInHost(completionBurstCard).props.task as Task).status).toBe(TaskStatus.Done)
  })
})

describe('the UCalendar sample (#1155)', () => {
  it('shows the month of FIXTURE_NOW with a selected day in it, in a month that is over', () => {
    const props = calendarMonth(context) as { modelValue: { year: number, month: number, day: number }, placeholder: { year: number, month: number } }
    expect([props.placeholder.year, props.placeholder.month]).toEqual([2026, 11])
    expect([FIXTURE_NOW.getFullYear(), FIXTURE_NOW.getMonth() + 1]).toEqual([2026, 11])
    expect([props.modelValue.year, props.modelValue.month]).toEqual([2026, 11])
    expect(props.modelValue.day).toBeGreaterThan(CALENDAR_MONTH.day)
    // November 2026 starts on a Sunday: with no fixed sixth week the next month shows its 1st to 6th at most, so the real today never appears (stable over time)
    expect(UCalendarEntry.variants?.[0]?.props).toMatchObject({ fixedWeeks: false })
    // the month is over: even its last trailing day (Dec 6) lies behind today, so the calendar never marks the real today (stays true from Dec 7 2026 on)
    expect(Date.now()).toBeGreaterThan(new Date(2026, 11, 7).getTime())
  })
})
