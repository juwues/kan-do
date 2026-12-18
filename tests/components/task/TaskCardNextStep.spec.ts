import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import TaskCardNextStep from '~/components/task/TaskCardNextStep.vue'

// The card's sub task line (#940; the acknowledged tick and the all-done line: #948 test round 1)
const UButton = { inheritAttrs: false, emits: ['click'], template: '<button v-bind="$attrs" @click="$emit(\'click\', $event)"><slot /></button>' }
const UIcon = { props: ['name'], template: '<i :data-icon="name" />' }

const render = (props: { next: { id: string; title: string } | null; done: number; total: number; static?: boolean }) =>
  mount(TaskCardNextStep, { props, global: { stubs: { UButton, UIcon } } })

describe('TaskCardNextStep', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('a tick emits the step once and holds it checked and struck through; the next step replaces it after the hold', async () => {
    const wrapper = render({ next: { id: 's1', title: 'Eins' }, done: 0, total: 2 })
    await wrapper.get('[data-testid="task-next-step-tick"]').trigger('click')
    // The host has written the tick: the next open step arrives at once, the line keeps the ticked one
    await wrapper.setProps({ next: { id: 's2', title: 'Zwei' }, done: 1 })
    expect(wrapper.emitted('tick')).toEqual([['s1']])
    expect(wrapper.get('[data-testid="task-next-step-title"]').text()).toBe('Eins')
    expect(wrapper.get('[data-testid="task-next-step-title"]').classes()).toContain('line-through')
    expect(wrapper.get('[data-icon]').attributes('data-icon')).toBe('i-lucide-circle-check')
    expect(wrapper.get('[data-testid="task-next-step-count"]').text()).toContain('1/2')

    // A second press during the hold does nothing
    await wrapper.get('[data-testid="task-next-step-tick"]').trigger('click')
    expect(wrapper.emitted('tick')).toHaveLength(1)

    vi.runAllTimers()
    await wrapper.vm.$nextTick()
    expect(wrapper.get('[data-testid="task-next-step-title"]').text()).toBe('Zwei')
    expect(wrapper.get('[data-testid="task-next-step-title"]').classes()).not.toContain('line-through')
  })

  it('announces the tick in a polite live region, which is empty before (#990 hardening)', async () => {
    const wrapper = render({ next: { id: 's1', title: 'Eins' }, done: 0, total: 2 })
    const live = () => wrapper.get('[data-testid="task-next-step-live"]')
    expect(live().attributes('aria-live')).toBe('polite')
    expect(live().text()).toBe('')
    await wrapper.get('[data-testid="task-next-step-tick"]').trigger('click')
    expect(live().text()).toBe('„Eins“ abgehakt')
  })

  it('the last tick leaves the all-done line with the count and nothing to press', async () => {
    const wrapper = render({ next: { id: 's1', title: 'Eins' }, done: 1, total: 2 })
    await wrapper.get('[data-testid="task-next-step-tick"]').trigger('click')
    await wrapper.setProps({ next: null, done: 2 })
    vi.runAllTimers()
    await wrapper.vm.$nextTick()
    expect(wrapper.get('[data-testid="task-next-step-all-done"]').text()).toBe('Alle Teilaufgaben erledigt')
    // No visible text label (test round 2): the meaning is hidden text next to the icon, the count follows
    expect(wrapper.get('[data-testid="task-next-step-all-done"] .sr-only').text()).toBe('Alle Teilaufgaben erledigt')
    expect(wrapper.find('.truncate').exists()).toBe(false)
    expect(wrapper.find('[data-testid="task-next-step-tick"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="task-next-step-count"]').text()).toContain('2/2')
  })

  it('static: a plain ring, nothing to press', () => {
    const wrapper = render({ next: { id: 's1', title: 'Eins' }, done: 0, total: 1, static: true })
    expect(wrapper.find('button').exists()).toBe(false)
    expect(wrapper.get('[data-testid="task-next-step-title"]').text()).toBe('Eins')
  })
})
