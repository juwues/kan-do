import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import ColumnSortingControl from '~/components/board/ColumnSortingControl.vue'
import { TaskStatus } from '~/types/taskStatus'
import type { ColumnSorting } from '~/types/state'
import { setTestLocale } from '~/tests/helpers/i18n'

interface MenuItem { type?: string; label: string; description?: string; checked?: boolean; onSelect?: () => void }

const DropdownStub = defineComponent({
  props: { items: { type: Array, default: () => [] }, open: Boolean },
  emits: ['update:open'],
  setup(_, { slots }) {
    return () => h('div', { 'data-stub': 'menu' }, slots.default?.())
  }
})
const ButtonStub = defineComponent({
  inheritAttrs: false,
  setup(_, { slots, attrs }) {
    return () => h('button', { ...attrs }, slots.default?.())
  }
})
const ChipStub = defineComponent({
  props: { show: Boolean },
  setup(props, { slots }) {
    return () => h('span', { 'data-stub': 'chip', 'data-show': String(props.show) }, slots.default?.())
  }
})
const IconStub = defineComponent({
  props: { name: String },
  setup(props) {
    return () => h('i', { 'data-icon': props.name })
  }
})
const TooltipStub = defineComponent({
  props: { text: String, disabled: Boolean },
  setup(_, { slots }) {
    return () => h('span', { 'data-stub': 'tooltip' }, slots.default?.())
  }
})

const mountControl = (status: TaskStatus, sorting?: ColumnSorting, away = false) =>
  mount(ColumnSortingControl, {
    props: { status, sorting, away },
    global: { stubs: { UDropdownMenu: DropdownStub, UButton: ButtonStub, UChip: ChipStub, UIcon: IconStub, UTooltip: TooltipStub } }
  })

const menuItems = (wrapper: ReturnType<typeof mountControl>) => {
  const groups = wrapper.findComponent(DropdownStub).props('items') as MenuItem[][]
  return groups.flat()
}
const options = (wrapper: ReturnType<typeof mountControl>) => menuItems(wrapper).filter(i => i.type === 'checkbox')

describe('ColumnSortingControl', () => {
  it('is a round icon button without text', () => {
    const button = mountControl(TaskStatus.Open).find('button')
    expect(button.attributes('data-round')).toBe('md')
    expect(button.text()).toBe('')
  })

  it.each([
    [TaskStatus.Open, undefined, 'i-lucide-arrow-up-down'],
    [TaskStatus.Open, { field: 'manual', direction: 'asc' }, 'i-lucide-arrow-up-down'],
    [TaskStatus.Open, { field: 'priority', direction: 'desc' }, 'i-lucide-arrow-down-wide-narrow'],
    [TaskStatus.Open, { field: 'dateCreated', direction: 'desc' }, 'i-lucide-arrow-down-wide-narrow'],
    [TaskStatus.Open, { field: 'dateCreated', direction: 'asc' }, 'i-lucide-arrow-down-narrow-wide'],
    [TaskStatus.Waiting, { field: 'dateUpdated', direction: 'asc' }, 'i-lucide-arrow-down-narrow-wide'],
    [TaskStatus.Done, { field: 'dateCompleted', direction: 'desc' }, 'i-lucide-arrow-down-wide-narrow']
  ] as const)('the icon shows the active mode (#1336 D1): %s %j -> %s', (status, sorting, icon) => {
    const button = mountControl(status, sorting as ColumnSorting | undefined).find('button')
    expect(button.find('[data-icon]').attributes('data-icon')).toBe(icon)
  })

  it.each([
    [TaskStatus.Open, { field: 'manual', direction: 'asc' }, 'Sortierung: Manuell sortiert', false],
    [TaskStatus.Open, { field: 'priority', direction: 'desc' }, 'Sortierung angepasst: Priorität, höchste zuerst', true],
    [TaskStatus.Open, { field: 'dateCreated', direction: 'desc' }, 'Sortierung angepasst: Erstellt, neueste zuerst', true],
    [TaskStatus.Open, { field: 'dateCreated', direction: 'asc' }, 'Sortierung angepasst: Erstellt, älteste zuerst', true],
    [TaskStatus.Waiting, { field: 'dateUpdated', direction: 'asc' }, 'Sortierung: Längste Wartezeit', false],
    [TaskStatus.Waiting, { field: 'dateUpdated', direction: 'desc' }, 'Sortierung angepasst: Kürzeste Wartezeit', true],
    [TaskStatus.Waiting, { field: 'manual', direction: 'asc' }, 'Sortierung angepasst: Manuell sortiert', true],
    [TaskStatus.Done, { field: 'dateCompleted', direction: 'asc' }, 'Sortierung: Zuerst erledigt, älteste oben', false],
    [TaskStatus.Done, { field: 'dateCompleted', direction: 'desc' }, 'Sortierung angepasst: Zuletzt erledigt, neueste oben', true]
  ] as const)('names the active sort and shows the dot only off the column default (%#)', (status, sorting, name, changed) => {
    const wrapper = mountControl(status, sorting as ColumnSorting)
    expect(wrapper.find('button').attributes('aria-label')).toBe(name)
    expect(wrapper.findComponent(TooltipStub).props('text')).toBe(name)
    expect(wrapper.find('[data-stub="chip"]').attributes('data-show')).toBe(String(changed))
  })

  it('updates the dot when the sorting goes back to the default', async () => {
    const wrapper = mountControl(TaskStatus.Open, { field: 'priority', direction: 'desc' })
    expect(wrapper.find('[data-stub="chip"]').attributes('data-show')).toBe('true')
    await wrapper.setProps({ sorting: { field: 'manual', direction: 'asc' } })
    expect(wrapper.find('[data-stub="chip"]').attributes('data-show')).toBe('false')
  })

  it('shows English labels', () => {
    setTestLocale('en')
    const wrapper = mountControl(TaskStatus.Waiting, { field: 'dateUpdated', direction: 'desc' })
    expect(wrapper.find('button').attributes('aria-label')).toBe('Sort order customized: Shortest wait')
    expect(menuItems(wrapper)[0]?.label).toBe('Sort by')
  })

  it('keeps its place unseen and out of reach below two cards (#1266 D1)', async () => {
    const wrapper = mountControl(TaskStatus.Open, undefined, true)
    const button = wrapper.find('button')
    expect(button.exists()).toBe(true)
    expect(button.classes()).toContain('opacity-0')
    expect(button.attributes('inert')).toBeDefined()
    expect(wrapper.findComponent(TooltipStub).props('disabled')).toBe(true)
    await wrapper.setProps({ away: false })
    expect(wrapper.find('button').classes()).not.toContain('opacity-0')
    expect(wrapper.find('button').attributes('inert')).toBeUndefined()
  })

  it('closes an open menu when the column drops below two cards', async () => {
    const wrapper = mountControl(TaskStatus.Open)
    wrapper.findComponent(DropdownStub).vm.$emit('update:open', true)
    await wrapper.vm.$nextTick()
    expect(wrapper.findComponent(DropdownStub).props('open')).toBe(true)
    await wrapper.setProps({ away: true })
    expect(wrapper.findComponent(DropdownStub).props('open')).toBe(false)
  })

  it('leads with a group label and marks exactly the active option as checked', () => {
    const wrapper = mountControl(TaskStatus.Open, { field: 'dateCreated', direction: 'asc' })
    expect(menuItems(wrapper)[0]).toMatchObject({ type: 'label', label: 'Sortieren nach' })
    const checked = options(wrapper).filter(o => o.checked)
    expect(checked).toHaveLength(1)
    expect(checked[0]).toMatchObject({ label: 'Erstellt', description: 'älteste zuerst' })
  })

  it('treats a missing sorting as manual', () => {
    const wrapper = mountControl(TaskStatus.Open, undefined)
    expect(options(wrapper).find(o => o.checked)?.label).toBe('Manuell sortiert')
  })

  it('offers the per-column option sets', () => {
    expect(options(mountControl(TaskStatus.Open)).length).toBe(4)
    expect(options(mountControl(TaskStatus.Waiting)).map(o => o.label)).toEqual(['Manuell sortiert', 'Längste Wartezeit', 'Kürzeste Wartezeit'])
    expect(options(mountControl(TaskStatus.Done)).map(o => o.label)).toEqual(['Manuell sortiert', 'Zuerst erledigt', 'Zuletzt erledigt'])
  })

  it('emits change(field, direction) per option', () => {
    const wrapper = mountControl(TaskStatus.Open)
    options(wrapper).forEach(o => o.onSelect?.())
    expect(wrapper.emitted('change')).toEqual([
      ['manual', 'asc'], ['priority', 'desc'], ['dateCreated', 'desc'], ['dateCreated', 'asc']
    ])
  })
})
