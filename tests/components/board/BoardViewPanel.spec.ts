/**
 * The view panel (#1131): topic and priority chips toggle with their state announced, more than 6 topics give way to a
 * sub page, Gruppieren and Karten stapeln are one choice each with Aus among the options (round 2), and the link switch
 * links with an undo toast.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import { setActivePinia, createPinia } from 'pinia'
import BoardViewPanel from '~/components/board/BoardViewPanel.vue'
import { useBoardStore } from '~/store/board'
import { useTasksStore } from '~/store/tasks'
import { TaskStatus } from '~/types/taskStatus'
import type { Task } from '~/types/task'
import { setCurrentBoardPath } from '~/lib/boardPlace'

const toastAdd = vi.fn()
vi.mock('#imports', () => ({ useToast: () => ({ add: toastAdd }) }))

const stubs = {
  UButton: {
    props: ['icon', 'trailingIcon', 'color', 'variant', 'block'],
    inheritAttrs: false,
    template: '<button :data-icon="icon" v-bind="$attrs"><slot /></button>',
  },
  USwitch: { props: ['modelValue', 'label', 'description'], emits: ['update:modelValue'], template: '<button role="switch" :aria-checked="modelValue" v-bind="$attrs" @click="$emit(\'update:modelValue\', !modelValue)">{{ label }} {{ description }}</button>' },
  UCheckbox: { props: ['modelValue'], emits: ['update:modelValue'], template: '<button role="checkbox" :aria-checked="modelValue" v-bind="$attrs" @click="$emit(\'update:modelValue\', !modelValue)"><slot name="label" /></button>' },
  USeparator: true,
  UIcon: true,
}

const task = (id: string, topic: string | null, priority = 2): Task =>
  ({ id, source: 'local', externalId: null, title: id, status: TaskStatus.Open, topic, activity: null, topicColorCode: null, priority, notes: null, timeSpentSeconds: 0, timeBoxSeconds: null, timerId: null }) as unknown as Task

const render = (): VueWrapper => mount(BoardViewPanel, { global: { stubs }, attachTo: document.body })
const pressed = (w: VueWrapper, testid: string) => w.findAll(`[data-testid="${testid}"]`).map(c => c.attributes('aria-pressed'))

describe('BoardViewPanel (#1131)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    useBoardStore().setSingleSource('local')
    toastAdd.mockClear()
    ;['Angebote', 'Angebote', 'Zahlen'].forEach((topic, i) => useTasksStore().addTask(task(`t${i}`, topic, i === 0 ? 3 : 2)))
  })
  afterEach(() => {
    setCurrentBoardPath('/tasks')
    document.body.innerHTML = ''
  })

  it('topic and priority chips toggle several values and announce their state; Filter entfernen clears them', async () => {
    const w = render()
    expect(w.find('[data-testid="view-clear-filters"]').exists()).toBe(false)
    const topics = w.findAll('[data-testid="view-topic-chip"]')
    expect(topics.map(c => c.attributes('aria-label'))).toEqual(['Angebote, 2 Aufgaben', 'Zahlen, 1 Aufgabe'])
    await topics[0]!.trigger('click')
    await topics[1]!.trigger('click')
    expect(pressed(w, 'view-topic-chip')).toEqual(['true', 'true'])
    await w.findAll('[data-testid="view-priority-chip"]')[0]!.trigger('click')
    expect(pressed(w, 'view-priority-chip')).toEqual(['true', 'false', 'false'])
    expect(useBoardStore().activeFilterOf('today')).toEqual({ topics: ['Angebote', 'Zahlen'], priorities: [3] })
    await w.find('[data-testid="view-clear-filters"]').trigger('click')
    expect(useBoardStore().activeFilterOf('today')).toEqual({ topics: [], priorities: [] })
  })

  it('Karten stapeln is one choice with Aus as an option: a key turns it on, Aus turns it off and keeps the key; this place only', async () => {
    const w = render()
    const group = w.find('[data-testid="view-stack-by"]')
    expect(group.attributes('role')).toBe('radiogroup')
    expect(group.attributes('aria-label')).toBe('Karten stapeln')
    expect(group.findAll('[role="radio"]').map(c => c.text())).toEqual(['Aus', 'Thema', 'Aktivität', 'Priorität'])
    expect(w.find('[data-testid="view-stack-off"]').attributes('aria-checked')).toBe('true')
    await w.find('[data-testid="view-stack-priority"]').trigger('click')
    expect(useBoardStore().viewOf('today').stack).toEqual({ enabled: true, key: 'priority' })
    expect(w.find('[data-testid="view-stack-priority"]').attributes('aria-checked')).toBe('true')
    expect(useBoardStore().viewOf('all').stack.enabled).toBe(false)
    await w.find('[data-testid="view-stack-off"]').trigger('click')
    expect(useBoardStore().viewOf('today').stack).toEqual({ enabled: false, key: 'priority' })
    expect(w.find('[data-testid="view-stack-off"]').attributes('aria-checked')).toBe('true')
  })

  it('Gruppieren is one choice named the same on both places, with no column suffix; no Speicherort on a one-source board', async () => {
    const w = render()
    const group = w.find('[data-testid="view-lanes"]')
    expect(group.attributes('role')).toBe('radiogroup')
    expect(group.attributes('aria-label')).toBe('Gruppieren')
    expect(group.findAll('[role="radio"]').map(c => c.text())).toEqual(['Aus', 'Thema', 'Aktivität', 'Priorität'])
    expect(w.text()).not.toContain('Bahnen')
    expect(w.find('[data-testid="view-lane-source"]').exists()).toBe(false)
    await w.find('[data-testid="view-lane-topic"]').trigger('click')
    expect(useBoardStore().viewOf('today').lanes).toBe('topic')
    setCurrentBoardPath('/all')
    await nextTick()
    expect(w.find('[data-testid="view-lanes"]').attributes('aria-label')).toBe('Gruppieren')
    expect(w.find('[data-testid="view-lane-off"]').attributes('aria-checked')).toBe('true')
  })

  it('with more than 6 topics a Thema row opens the sub page; its back row returns', async () => {
    ;['B', 'C', 'D', 'E', 'F'].forEach((topic, i) => useTasksStore().addTask(task(`x${i}`, topic)))
    const w = render()
    expect(w.find('[data-testid="view-topic-chip"]').exists()).toBe(false)
    const row = w.find('[data-testid="view-topic-row"]')
    expect(row.text()).toContain('Alle Themen')
    await row.trigger('click')
    await nextTick()
    expect(w.find('[data-testid="view-topic-page"]').exists()).toBe(true)
    expect(document.activeElement?.getAttribute('data-testid')).toBe('view-topic-back')
    const checks = w.findAll('[data-testid="view-topic-check"]')
    expect(checks).toHaveLength(7)
    await checks[0]!.trigger('click')
    await w.find('[data-testid="view-topic-back"]').trigger('click')
    await nextTick()
    expect(w.find('[data-testid="view-topic-row"]').text()).toContain('Angebote')
    expect(document.activeElement?.getAttribute('data-testid')).toBe('view-topic-row')
  })

  it('linking makes Alle take this view with a toast whose Rückgängig restores both; unlinking keeps the view', async () => {
    const board = useBoardStore()
    board.updateView('all', v => ({ ...v, lanes: 'priority' }))
    const w = render()
    await w.find('[data-testid="view-lane-topic"]').trigger('click')
    const link = w.find('[data-testid="view-link"]')
    expect(link.text()).toContain('Mit Alle verknüpfen')
    await link.trigger('click')
    expect(board.boardViews.linked).toBe(true)
    expect(board.viewOf('all').lanes).toBe('topic')
    expect(w.find('[data-testid="view-link"]').text()).toContain('Heute und Alle verknüpft')
    // The name follows the label (reka reads the label text only once)
    expect(w.find('[data-testid="view-link"]').attributes('aria-label')).toBe('Heute und Alle verknüpft')
    const toast = toastAdd.mock.calls[0]![0]
    expect(toast.title).toBe('Alle zeigt jetzt dieselbe Ansicht wie Heute.')
    toast.actions[0].onClick()
    expect(board.boardViews.linked).toBe(false)
    expect(board.viewOf('all').lanes).toBe('priority')
    expect(board.viewOf('today').lanes).toBe('topic')
  })
})
