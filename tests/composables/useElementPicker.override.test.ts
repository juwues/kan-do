import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, h, type Component } from 'vue'
import { useElementPicker, type ElementPicker } from '~/composables/useElementPicker'
import { createElementPickerFixture, createFixtureCandidate, provideElementPickerFixture } from '~/dev-tools/ui-catalog/elementPickerFixture'

/** Mounts a reader below a component whose setup runs `provider` (a catalog fixture's place). */
function readBelow(provider: () => void): { picker: ElementPicker | null, unmount: () => void } {
  const seen: { picker: ElementPicker | null } = { picker: null }
  const Reader = defineComponent({ setup() { seen.picker = useElementPicker(); return () => h('i') } })
  const Provider = defineComponent({ setup() { provider(); return () => h(Reader as Component) } })
  const wrapper = mount(Provider)
  return { get picker() { return seen.picker }, unmount: () => wrapper.unmount() }
}

afterEach(() => {
  useElementPicker().cancel()
  vi.restoreAllMocks()
})

describe('useElementPicker override (#1165, the /ui module-state seam)', () => {
  it('the app path: outside a component and in one without a provider it is the one module-level picker', () => {
    const outside = useElementPicker()
    const probe = readBelow(() => {})
    void outside.start()
    expect(probe.picker?.active.value).toBe(true)
    outside.cancel()
    expect(probe.picker?.active.value).toBe(false)
    probe.unmount()
  })

  it('below a fixture it is the fixture: active over its candidate, and the app\'s picker adds no listener and swallows no click', async () => {
    const add = vi.spyOn(document, 'addEventListener')
    const candidate = createFixtureCandidate('TaskCard', () => ({ top: 10, left: 20, width: 100, height: 40 }))
    const probe = readBelow(() => provideElementPickerFixture(candidate))
    const picker = probe.picker!
    expect(picker.active.value).toBe(true)
    expect(picker.candidate.value).toBe(candidate)
    expect(picker.label.value).toMatch(/^TaskCard, /)
    expect(await picker.start()).toBeNull()
    picker.cancel()
    expect(add).not.toHaveBeenCalled()
    expect(picker.active.value).toBe(true)
    expect(useElementPicker().active.value).toBe(false)
    const click = new MouseEvent('click', { bubbles: true, cancelable: true })
    document.body.dispatchEvent(click)
    expect(click.defaultPrevented).toBe(false)
    probe.unmount()
  })

  it('the candidate is boxed on every read (the bar polls it), no candidate: the hint bar alone', () => {
    let box = { top: 10, left: 20, width: 100, height: 40 }
    const candidate = createFixtureCandidate('TaskCard', () => box)
    expect(candidate.getBoundingClientRect()).toMatchObject({ x: 20, y: 10, width: 100, height: 40 })
    box = { top: 0, left: 0, width: 50, height: 5 }
    expect(candidate.getBoundingClientRect()).toMatchObject({ width: 50, height: 5 })
    const alone = createElementPickerFixture(null)
    expect(alone.active.value).toBe(true)
    expect(alone.candidate.value).toBeNull()
    expect(alone.label.value).toBe('')
  })
})
