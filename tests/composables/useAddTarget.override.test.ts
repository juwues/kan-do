import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, h, reactive, type Component } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { useAddTarget, type AddTarget } from '~/composables/useAddTarget'
import { useBoardStore } from '~/store/board'
import { createAddTargetFixture, provideAddTargetFixture } from '~/dev-tools/ui-catalog/addTargetFixture'

const route = reactive({ name: 'tasks-add' as string, query: {} as Record<string, string> })
vi.mock('nuxt/app', () => ({ useRoute: () => route }))

/** Mounts a reader below a component whose setup runs `provider` (a catalog fixture's place). */
function readBelow(provider: () => void) {
  const seen: { target: AddTarget | null } = { target: null }
  const Reader = defineComponent({ setup() { seen.target = useAddTarget(); return () => h('i') } })
  const Provider = defineComponent({ setup() { provider(); return () => h(Reader as Component) } })
  const wrapper = mount(Provider)
  return { seen, unmount: () => wrapper.unmount() }
}

beforeEach(() => {
  setActivePinia(createPinia())
  route.name = 'tasks-add'
  route.query = {}
  useAddTarget().resetTarget()
})

describe('useAddTarget override (#1164, the /ui module-state seam)', () => {
  it('the app path: without a provider it reads the board, the route and the module choice', () => {
    useBoardStore().setSources({ connected: ['notion'], default: 'notion' })
    const { seen, unmount } = readBelow(() => {})
    expect(seen.target?.availableSources.value).toEqual(['local', 'notion'])
    expect(seen.target?.isSwitchVisible.value).toBe(true)
    seen.target?.setTarget('local')
    expect(useAddTarget().targetSource.value).toBe('local')
    route.name = 'tasks-id'
    expect(seen.target?.isSwitchVisible.value).toBe(false)
    unmount()
  })

  it('below a fixture it is the fixture: its sources on any route; a pick never reaches the app\'s choice', () => {
    route.name = 'ui'
    const { seen, unmount } = readBelow(() => provideAddTargetFixture({ connected: ['notion', 'todoist', 'reminders'], default: 'notion', attention: ['notion'] }))
    // the same derivation as the app: a source that cannot create (Todoist, Reminders) is not a target
    expect(seen.target?.availableSources.value).toEqual(['local', 'notion'])
    expect(seen.target?.defaultSource.value).toBe('notion')
    expect(seen.target?.isSwitchVisible.value).toBe(true)
    expect(seen.target?.needsAttention('notion')).toBe(true)
    expect(seen.target?.isSaving.value).toBe(false)
    seen.target?.setTarget('local')
    expect(seen.target?.targetSource.value).toBe('local')
    // The app (the board has no sources) is untouched: Local, no switch
    route.name = 'tasks-add'
    expect(useAddTarget().availableSources.value).toEqual(['local'])
    expect(useAddTarget().isSwitchVisible.value).toBe(false)
    unmount()
  })

  it('two fixtures keep their own choice', () => {
    const a = createAddTargetFixture({ connected: ['notion'], default: 'notion' })
    const b = createAddTargetFixture({ connected: ['notion'], default: 'notion' })
    a.setTarget('local')
    expect(a.targetSource.value).toBe('local')
    expect(b.targetSource.value).toBe('notion')
  })
})
