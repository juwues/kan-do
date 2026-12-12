import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import EmptyState from '~/components/ui/EmptyState.vue'

const UIcon = { template: '<i class="icon" />' }

describe('EmptyState (#1199)', () => {
  it('page (the default): the icon, the sentence and the subline, as before', () => {
    const wrapper = mount(EmptyState, {
      props: { icon: 'i-ph-trash-light', subline: 'Gelöschte Aufgaben kannst du hier wiederherstellen.' },
      slots: { default: 'Papierkorb leer' },
      global: { stubs: { UIcon } },
    })
    expect(wrapper.find('[data-testid="empty-state-sentence"]').text()).toBe('Papierkorb leer')
    expect(wrapper.find('[data-testid="empty-state-subline"]').exists()).toBe(true)
    expect(wrapper.find('button').exists()).toBe(false)
  })

  it('slot: one native button named by label, the hint as its visible text, no icon', async () => {
    const wrapper = mount(EmptyState, {
      props: { variant: 'slot', label: 'Teilaufgabe hinzufügen' },
      slots: { default: 'Erster Schritt, darf winzig sein' },
      attrs: { 'data-testid': 'host' },
      global: { stubs: { UIcon } },
    })
    const button = wrapper.get('button')
    expect(button.attributes('type')).toBe('button')
    expect(button.attributes('aria-label')).toBe('Teilaufgabe hinzufügen')
    expect(button.text()).toBe('Erster Schritt, darf winzig sein')
    expect(wrapper.find('.icon').exists()).toBe(false)
    // attributes land on the root, not on the button
    expect(wrapper.attributes('data-testid')).toBe('host')
    expect(button.attributes('data-testid')).toBe('empty-state-slot')
    await button.trigger('click')
    expect(wrapper.emitted('select')).toHaveLength(1)
  })

  it('slot: the actions sit beside the button, not inside it, and take part in the row', () => {
    const wrapper = mount(EmptyState, {
      props: { variant: 'slot', label: 'Teilaufgabe hinzufügen' },
      slots: { default: 'Hinweis', actions: '<button data-testid="extra">Vorschlagen</button>' },
    })
    expect(wrapper.get('[data-testid="empty-state-slot"]').find('[data-testid="extra"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="extra"]').element.parentElement).toBe(wrapper.element)
  })

  it('slot: focus() moves the focus to the button', () => {
    const host = document.createElement('div')
    document.body.append(host)
    const wrapper = mount(EmptyState, { props: { variant: 'slot', label: 'x' }, attachTo: host })
    ;(wrapper.vm as unknown as { focus: () => void }).focus()
    expect(document.activeElement).toBe(wrapper.get('button').element)
    wrapper.unmount()
    host.remove()
  })
})
