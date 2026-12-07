import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import { computed } from 'vue'
import TaskPriorityBadge from '~/components/task/TaskPriorityBadge.vue'

// The badge relies on Nuxt auto-imports
;(globalThis as unknown as { computed: typeof computed }).computed = computed

const STUBS = {
  UTooltip: { props: ['text'], template: '<div :data-tooltip="text"><slot /></div>' },
  UBadge: { props: ['icon'], template: '<span :data-icon="icon"><slot /></span>' },
}

function render(priority: number | string) {
  return mount(TaskPriorityBadge, { props: { priority }, global: { stubs: STUBS } })
}

describe('TaskPriorityBadge (#617)', () => {
  it('only High carries the tint, by level alone (whatever else is on the board)', () => {
    expect(render(3).find('.priority').classes()).toContain('priority-high')
    for (const level of [1, 2]) expect(render(level).find('.priority').classes()).not.toContain('priority-high')
  })

  it('a stored 4 (the former urgent) reads as High: label, icon and tint', () => {
    const badge = render(4)
    expect(badge.find('.priority').classes()).toContain('priority-high')
    expect(badge.text()).toBe('Hoch')
    expect(badge.find('.priority').attributes('data-icon')).toBe(render(3).find('.priority').attributes('data-icon'))
  })

  it('names Low and Regular; no priority reads as Normal (#653)', () => {
    expect(render(1).text()).toBe('Niedrig')
    expect(render(2).text()).toBe('Normal')
    expect(render(0).text()).toBe('Normal')
  })

  it('names the level in the tooltip and the accessible name, so the icon-only footer look still says which (#1055)', () => {
    const high = render(3)
    expect(high.find('[data-tooltip]').attributes('data-tooltip')).toBe('Priorität: Hoch')
    expect(high.find('.priority').attributes('aria-label')).toBe('Priorität: Hoch')
    expect(render(1).find('.priority').attributes('aria-label')).toBe('Priorität: Niedrig')
    expect(render(2).find('.priority').attributes('aria-label')).toBe('Priorität: Normal')
    expect(render(0).find('.priority').attributes('aria-label')).toBe('Priorität: Normal')
  })

  it('keeps the label in its own span, the hook of the grey footer look that shows the icon alone', () => {
    expect(render(3).find('.priority-label').text()).toBe('Hoch')
  })
})
