/**
 * #1303: the `card-tap` ground of the `/ui` menu stage opens `TaskCardContextMenu` the way a tap on a card does, so the
 * sample shows the reduced list (#1267); a plain `card` ground keeps the full right-click list.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { defineComponent, h, type PropType } from 'vue'
import { useTasksStore } from '~/store/tasks'
import type { Task } from '~/types/task'
import { TaskStatus } from '~/types/taskStatus'
import { setTestLocale } from '../../helpers/i18n'

// the menu's item handlers reach the app's composables (some of them Nuxt's): none runs here, the list is all that is read
vi.mock('nuxt/app', () => ({ navigateTo: vi.fn() }))
vi.mock('~/composables/useTaskOperations', () => ({ useTaskOperations: () => ({ moveOrSwapToStatus: vi.fn(), canMoveOrSwapToStatus: () => ({ allowed: true }) }) }))
vi.mock('~/composables/useTaskDeletion', () => ({ useTaskDeletion: () => ({ deleteTaskWithUndo: vi.fn() }) }))
vi.mock('~/composables/useTaskMove', () => ({ useTaskMove: () => ({ moveTaskToSource: vi.fn() }) }))
vi.mock('~/composables/usePlanMoves', () => ({ usePlanMoves: () => ({ planForToday: vi.fn(), notToday: vi.fn() }) }))

/* eslint-disable import/first -- order-sensitive: mocks must be registered before the SUT is imported */
import TaskCardContextMenu from '~/components/task/TaskCardContextMenu.vue'
import UiCatalogSkeleton from '~/dev-tools/ui-catalog/Skeleton.vue'
/* eslint-enable import/first */

type Item = { label?: string }

/** reka's trigger opens from a `contextmenu` that reaches it with coordinates: the stub does the same and shows which list it was given. */
const ContextMenuStub = defineComponent({
  props: { items: { type: Array as PropType<Item[][]>, default: () => [] }, open: Boolean },
  emits: ['update:open'],
  setup(props, { emit, slots }) {
    return () => h('div', { 'onContextmenu': () => emit('update:open', true) }, [
      slots.default?.(),
      props.open ? h('ul', { 'data-testid': 'menu' }, props.items.flat().map(item => h('li', item.label))) : null,
    ])
  },
})

const task: Task = {
  id: 'a', source: 'local', externalId: null, title: 'Write report', status: TaskStatus.Open, activity: null, topic: null, topicColorCode: null,
  priority: 2, notes: null, timeBoxSeconds: null, timeSpentSeconds: 0, timerId: null,
}

describe('the card-tap ground of the menu stage (#1303)', () => {
  let wrapper: VueWrapper | undefined

  beforeEach(() => {
    setActivePinia(createPinia())
    useTasksStore().setTasks([task])
    setTestLocale('de')
  })
  afterEach(() => {
    wrapper?.unmount()
    wrapper = undefined
  })

  /** What the stage does: a synthetic right-click at the ground. */
  async function openOn(ground: 'card' | 'card-tap') {
    // the cast of the stage carries `.task-wrapper` for a `card-tap` ground (CatalogSample): the card the menu resolves
    const Cast = defineComponent({
      setup: () => () => h('div', { class: ground === 'card-tap' ? 'task-wrapper' : undefined }, [
        h(TaskCardContextMenu, { task }, { default: () => h(UiCatalogSkeleton, { kind: ground }) }),
      ]),
    })
    wrapper = mount(Cast, {
      global: { stubs: { UContextMenu: ContextMenuStub, AppDialog: true, UInput: true, UButton: true } },
      attachTo: document.body,
    })
    // Vue drops an event that is not newer than the listener it reaches (same millisecond as the mount): let the clock move on
    await new Promise(resolve => setTimeout(resolve, 5))
    const element = wrapper.get('[data-kd-stage-ground]').element
    element.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 24, clientY: 24 }))
    await flushPromises()
    return wrapper.findAll('[data-testid="menu"] li').map(li => li.text())
  }

  it('lists the reduced tap menu: one move per other column, the planning command, the details, Delete', async () => {
    const labels = await openOn('card-tap')
    expect(labels).toEqual(expect.arrayContaining(['Details öffnen']))
    expect(labels.some(label => label.includes('Jetzt'))).toBe(true)
    expect(labels.some(label => label.includes('Erledigt'))).toBe(true)
    expect(labels).not.toContain('Priorität ändern')
    expect(labels).not.toContain('Titel kopieren')
    expect(labels.length).toBeLessThanOrEqual(6)
  })

  it('keeps the full right-click list on a plain card ground', async () => {
    const labels = await openOn('card')
    expect(labels).toEqual(expect.arrayContaining(['Details öffnen']))
    expect(labels).toEqual(expect.arrayContaining(['Priorität ändern', 'Titel kopieren']))
  })

  it('passes the event on when no menu stands around it', () => {
    const outer = mount(UiCatalogSkeleton, { props: { kind: 'card-tap' } })
    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
    outer.element.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(false)
    outer.unmount()
  })
})
