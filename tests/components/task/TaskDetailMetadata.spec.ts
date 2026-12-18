import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import TaskDetailMetadata from '~/components/task/TaskDetailMetadata.vue'
import { setTestLocale } from '../../helpers/i18n'

const UTooltip = { props: ['text'], template: '<span class="tooltip"><slot /></span>' }
const render = (props: Record<string, unknown> = {}) =>
  mount(TaskDetailMetadata, {
    props: { icon: 'i-lucide-house', createdAt: '25.11.2026', ...props },
    global: { stubs: { UTooltip, UIcon: true, UBadge: true } },
  })

describe('TaskDetailMetadata: the planned-days line (#1130)', () => {
  it('shows "An 3 Tagen eingeplant" with its dots in the footer line from day 2', () => {
    setTestLocale('de')
    const w = render({ carryOverDay: 3 })
    const line = w.get('[data-testid="carry-over-line"]')
    expect(line.text()).toContain('An 3 Tagen eingeplant')
    expect(line.findAll('.carry-over-dot')).toHaveLength(3)
    expect(w.get('[data-testid="task-metadata"]').element.contains(line.element)).toBe(true)
  })

  it.each([undefined, 0])('shows nothing for %s', (day) => {
    expect(render({ carryOverDay: day }).find('[data-testid="carry-over-line"]').exists()).toBe(false)
  })
})
