/**
 * The filter pills above the board (#1131 round 2): one pill per filtered property, each with its own ✕ that clears only
 * that property, the values as an "or" list, and the hidden count as a status after the pills.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import { setActivePinia, createPinia } from 'pinia'
import BoardFocusBar from '~/components/board/BoardFocusBar.vue'
import { useBoardStore } from '~/store/board'
import { useTasksStore } from '~/store/tasks'
import { useBoardView } from '~/composables/useBoardView'
import { TaskStatus } from '~/types/taskStatus'
import type { Task } from '~/types/task'

const stubs = {
  UButton: { props: ['icon'], inheritAttrs: false, template: '<button v-bind="$attrs" />' },
  UTooltip: { template: '<div><slot /></div>' },
}

const task = (id: string, topic: string | null, priority = 2): Task =>
  ({ id, source: 'local', externalId: null, title: id, status: TaskStatus.Open, topic, activity: null, topicColorCode: null, priority, notes: null, timeSpentSeconds: 0, timeBoxSeconds: null, timerId: null }) as unknown as Task

const render = (): VueWrapper => mount(BoardFocusBar, { global: { stubs }, attachTo: document.body })
const byTestId = (w: VueWrapper, id: string) => w.find(`[data-testid="${id}"]`)

describe('BoardFocusBar (#1131 round 2)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    useBoardStore().setSingleSource('local')
    ;[['a', 'Baustelle', 3], ['b', 'Büro', 2], ['c', 'Garten', 1]].forEach(([id, topic, p]) => useTasksStore().addTask(task(id as string, topic as string, p as number)))
  })
  afterEach(() => { document.body.innerHTML = '' })

  it('shows one pill per property with an "or" list, and each ✕ clears only its property', async () => {
    const view = useBoardView()
    view.toggleTopic('Baustelle')
    view.toggleTopic('Büro')
    view.togglePriority(3)
    const w = render()
    await nextTick()
    expect(byTestId(w, 'focus-pill-text-topic').text()).toBe('Thema: Baustelle oder Büro')
    expect(byTestId(w, 'focus-pill-text-priority').text()).toBe('Priorität: Hoch')
    expect(byTestId(w, 'focus-hidden').text()).toBe('2 ausgeblendet')
    expect(byTestId(w, 'focus-hidden').attributes('role')).toBe('status')
    expect(byTestId(w, 'focus-end-topic').attributes('aria-label')).toBe('Filter „Thema“ entfernen')
    expect(byTestId(w, 'focus-end-priority').attributes('aria-label')).toBe('Filter „Priorität“ entfernen')
    await byTestId(w, 'focus-end-topic').trigger('click')
    await nextTick()
    expect(view.filter.value).toEqual({ topics: [], priorities: [3] })
    expect(byTestId(w, 'focus-pill-topic').exists()).toBe(false)
    expect(byTestId(w, 'focus-pill-priority').exists()).toBe(true)
  })
})
