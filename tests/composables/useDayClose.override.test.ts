import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, h, type Component } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { useDayClose, type DayClose } from '~/composables/useDayClose'
import { provideAppNavFixture, createDayCloseFixture } from '~/dev-tools/ui-catalog/appNavFixture'

vi.mock('nuxt/app', () => ({ useRouter: () => ({ currentRoute: { value: { path: '/tasks', fullPath: '/tasks', meta: {} } } }), navigateTo: vi.fn() }))

/** Mounts a reader below a component whose setup runs `provider` (a catalog fixture's place). */
function readBelow(provider: () => void): { dayClose: DayClose | null, unmount: () => void } {
  const seen: { dayClose: DayClose | null } = { dayClose: null }
  const Reader = defineComponent({ setup() { seen.dayClose = useDayClose(); return () => h('i') } })
  const Provider = defineComponent({ setup() { provider(); return () => h(Reader as Component) } })
  const wrapper = mount(Provider)
  return { get dayClose() { return seen.dayClose }, unmount: () => wrapper.unmount() }
}

beforeEach(() => {
  setActivePinia(createPinia())
  useDayClose().close()
})
afterEach(() => useDayClose().close())

describe('useDayClose override (#1165, the /ui module-state seam)', () => {
  it('the app path: outside a component and in one without a provider it is the one module-level stage', () => {
    const outside = useDayClose()
    const probe = readBelow(() => {})
    outside.open()
    expect(probe.dayClose?.isOpen.value).toBe(true)
    probe.dayClose?.close()
    expect(outside.isOpen.value).toBe(false)
    probe.unmount()
  })

  it('below the app bar fixture opening day close does nothing: the app\'s stage stays closed', () => {
    const app = useDayClose()
    const probe = readBelow(() => provideAppNavFixture())
    expect(probe.dayClose?.isOpen.value).toBe(false)
    probe.dayClose?.open()
    probe.dayClose?.freeze()
    probe.dayClose?.restoreFocus()
    expect(probe.dayClose?.isOpen.value).toBe(false)
    expect(app.isOpen.value).toBe(false)
    probe.unmount()
  })

  it('the fixture is closed and stays closed', () => {
    const dayClose = createDayCloseFixture()
    dayClose.open()
    expect(dayClose.isOpen.value).toBe(false)
  })
})
