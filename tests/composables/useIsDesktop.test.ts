import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { computed, defineComponent, h, provide, type Ref } from 'vue'
import { DESKTOP_OVERRIDE_KEY, useIsDesktop } from '~/composables/useIsDesktop'

/** A window whose `matchMedia` answers the desktop query with `matches`. */
function stubWindowWidth(desktop: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: desktop,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  }))
}

let seen: Ref<boolean> | undefined
const Probe = defineComponent({
  setup() {
    seen = useIsDesktop()
    return () => h('i')
  },
})

/** The /ui overlay stage (#1154): an ancestor that decides the breakpoint of its subtree. */
const Override = (desktop: boolean) => defineComponent({
  setup(_, { slots }) {
    provide(DESKTOP_OVERRIDE_KEY, computed(() => desktop))
    return () => slots.default?.()
  },
})

describe('useIsDesktop (#1154: the breakpoint override of an overlay stage)', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    seen = undefined
  })

  it('follows the viewport query when no ancestor provides an override (the app path)', () => {
    stubWindowWidth(true)
    mount(Probe)
    expect(seen?.value).toBe(true)

    stubWindowWidth(false)
    mount(Probe)
    expect(seen?.value).toBe(false)
  })

  it('returns the override of an ancestor, whatever the window says', () => {
    stubWindowWidth(true)
    mount(Override(false), { slots: { default: () => h(Probe) } })
    expect(seen?.value).toBe(false)

    stubWindowWidth(false)
    mount(Override(true), { slots: { default: () => h(Probe) } })
    expect(seen?.value).toBe(true)
  })

  it('outside a component setup reads the query and never warns about inject', () => {
    stubWindowWidth(true)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(useIsDesktop().value).toBe(true)
    expect(warn).not.toHaveBeenCalled()
  })
})
