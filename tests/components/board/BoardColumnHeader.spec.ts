import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import BoardColumnHeader from '~/components/board/BoardColumnHeader.vue'
import { TaskStatus } from '~/types/taskStatus'

// #248: the Offen header's round add button
const UButton = {
  props: ['disabled'],
  emits: ['click'],
  template: '<button type="button" :disabled="disabled" @click="$emit(\'click\', $event)"><slot /></button>',
}
// Shows its props as attributes so the test reads the tooltip text and its disabled flag
const UTooltip = {
  props: ['text', 'disabled', 'open'],
  emits: ['update:open'],
  template: '<span data-testid="tip" :data-text="text" :data-disabled="String(!!disabled)" :data-open="String(!!open)"><slot /></span>',
}
const render = (props: Record<string, unknown> = {}) =>
  mount(BoardColumnHeader, {
    props: { title: 'Offen', status: TaskStatus.Open, taskCount: 0, ...props },
    global: { stubs: { UButton, UTooltip, UIcon: true } },
  })

describe('BoardColumnHeader add button (#248)', () => {
  it('has no button unless showAdd is set (every other column)', () => {
    expect(render().find('[data-testid="add-task-header-button"]').exists()).toBe(false)
  })

  it('shows one button named "Aufgabe hinzufügen" that emits add on click, outside the title', async () => {
    const w = render({ showAdd: true })
    const button = w.find('[data-testid="add-task-header-button"]')
    expect(button.exists()).toBe(true)
    expect(button.attributes('aria-label')).toBe('Aufgabe hinzufügen')
    expect(w.find('h2').text()).toBe('Offen') // the title stays free of the button
    expect(w.find('h2').find('button').exists()).toBe(false)
    await button.trigger('click')
    expect(w.emitted('add')).toHaveLength(1)
  })

  it('keeps the button in place but disabled while a draft is open: no add event', async () => {
    const w = render({ showAdd: true, addDisabled: true })
    const button = w.find('[data-testid="add-task-header-button"]')
    expect(button.exists()).toBe(true)
    expect(button.attributes('disabled')).toBeDefined()
    await button.trigger('click')
    expect(w.emitted('add')).toBeUndefined()
  })

  it('wraps the button in a tooltip with its name (#264)', () => {
    const tip = render({ showAdd: true }).find('[data-testid="tip"]')
    expect(tip.attributes('data-text')).toBe('Aufgabe hinzufügen')
    expect(tip.find('[data-testid="add-task-header-button"]').exists()).toBe(true)
  })

  // Focus returned by the column after a cancelled draft must not open the tooltip (as AppNav's ⋯, kd#40)
  it('holds the tooltip back on programmatic focus return until the pointer moves or focus leaves', async () => {
    const w = render({ showAdd: true })
    const tip = w.findComponent(UTooltip)
    const button = w.find('[data-testid="add-task-header-button"]')
    ;(w.vm as unknown as { addButtonEl: () => HTMLElement | null }).addButtonEl()
    tip.vm.$emit('update:open', true) // the focus-open the library would ask for
    await w.vm.$nextTick()
    expect(tip.attributes('data-open')).toBe('false')
    await button.trigger('pointermove')
    tip.vm.$emit('update:open', true)
    await w.vm.$nextTick()
    expect(tip.attributes('data-open')).toBe('true')
  })

  it('opens the tooltip on ordinary focus or hover', async () => {
    const w = render({ showAdd: true })
    const tip = w.findComponent(UTooltip)
    tip.vm.$emit('update:open', true)
    await w.vm.$nextTick()
    expect(tip.attributes('data-open')).toBe('true')
  })
})

// #1336: the sort button hangs left of the title, the add button right of it
describe('BoardColumnHeader button placement (#1336)', () => {
  const renderWithSort = (props: Record<string, unknown> = {}) =>
    mount(BoardColumnHeader, {
      props: { title: 'Offen', status: TaskStatus.Open, taskCount: 0, ...props },
      slots: { sort: '<button data-testid="sort-stub" />' },
      global: { stubs: { UButton, UTooltip, UIcon: true } },
    })

  it('puts the sort slot in a row before the title and the add button in one after it', () => {
    const w = renderWithSort({ showAdd: true })
    const order = w.findAll('.column-header__title > *').map((el) => el.classes().find((c) => c.startsWith('column-header__')) ?? el.element.tagName.toLowerCase())
    expect(order).toEqual(['h2', 'column-header__sort-row', 'column-header__add-row'])
    expect(w.find('.column-header__sort-row [data-testid="sort-stub"]').exists()).toBe(true)
    expect(w.find('.column-header__add-row [data-testid="add-task-header-button"]').exists()).toBe(true)
  })

  it('renders only the rows that have a button (Wartet and Erledigt: sort only)', () => {
    const w = renderWithSort()
    expect(w.find('.column-header__sort-row').exists()).toBe(true)
    expect(w.find('.column-header__add-row').exists()).toBe(false)
  })
})
