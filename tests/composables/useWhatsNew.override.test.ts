import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, h, type Component } from 'vue'
import { toastAddMock } from '../mocks/nuxt-imports'

// The bundled release notes are the app's source of the dialog: a fixture action must never load them.
const loadBundledNotes = vi.fn(async () => [{ version: '0.2.0', highlights: { de: [{ title: 'Neu.', text: 'Text.' }], en: [{ title: 'New.', text: 'Text.' }] } }])
vi.mock('~/lib/releaseNotes', async (importOriginal) => ({ ...(await importOriginal<typeof import('~/lib/releaseNotes')>()), loadBundledNotes }))
vi.mock('@tauri-apps/api/app', () => ({ getVersion: vi.fn(async () => '0.2.0') }))
vi.mock('nuxt/app', () => ({ navigateTo: vi.fn() }))
vi.mock('~/composables/useDataFolder', () => ({ useDataFolder: () => ({ flushNow: vi.fn() }) }))

const { LAST_SEEN_KEY, resetWhatsNewState, useWhatsNew } = await import('~/composables/useWhatsNew')
const { resetAppUpdaterState } = await import('~/composables/useAppUpdater')
const { createWhatsNewFixture, provideWhatsNewFixture, FIXTURE_RELEASES } = await import('~/dev-tools/ui-catalog/whatsNewFixture')

type WhatsNew = ReturnType<typeof useWhatsNew>

function mountBelow(provider: () => void, child: Component) {
  return mount(defineComponent({
    setup() {
      provider()
      return () => h(child)
    },
  }))
}

function captureWhatsNew() {
  const seen: { whatsNew: WhatsNew | null } = { whatsNew: null }
  const Reader = defineComponent({
    setup() {
      seen.whatsNew = useWhatsNew()
      return () => h('i')
    },
  })
  return { get whatsNew() { return seen.whatsNew }, Reader }
}

describe('useWhatsNew override (#1163, the /ui module-state seam)', () => {
  beforeEach(() => {
    resetWhatsNewState()
    resetAppUpdaterState()
    vi.clearAllMocks()
    localStorage.clear()
    ;(window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {}
  })
  afterEach(() => {
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__
  })

  it('reads the module state outside a component and in a component without a provider', () => {
    const outside = useWhatsNew()
    const probe = captureWhatsNew()
    const wrapper = mountBelow(() => {}, probe.Reader)
    expect(probe.whatsNew?.state).toBe(outside.state)
    wrapper.unmount()
  })

  it('reads the fixture below a provider, and the module state is left as it was', () => {
    const probe = captureWhatsNew()
    const wrapper = mountBelow(() => { provideWhatsNewFixture(FIXTURE_RELEASES.de) }, probe.Reader)

    expect(probe.whatsNew?.state).not.toBe(useWhatsNew().state)
    expect(probe.whatsNew?.state.open).toBe(true)
    expect(probe.whatsNew?.state.entries.map(entry => entry.version)).toEqual(['0.27.0', '0.26.0'])
    expect(useWhatsNew().state.open).toBe(false)
    expect(useWhatsNew().state.entries).toEqual([])
    wrapper.unmount()
  })

  it('a fixture action never loads the release notes, touches the last-seen version or toasts; the app\'s own does', async () => {
    await useWhatsNew().openReopen()
    expect(loadBundledNotes).toHaveBeenCalled()
    useWhatsNew().close()
    resetWhatsNewState()
    loadBundledNotes.mockClear()
    const getItem = vi.spyOn(Storage.prototype, 'getItem')
    const setItem = vi.spyOn(Storage.prototype, 'setItem')

    const whatsNew = createWhatsNewFixture(FIXTURE_RELEASES.en)
    await whatsNew.openReopen()
    await whatsNew.checkAfterUpdate()
    whatsNew.close()

    expect(loadBundledNotes).not.toHaveBeenCalled()
    expect(getItem).not.toHaveBeenCalledWith(LAST_SEEN_KEY)
    expect(setItem).not.toHaveBeenCalled()
    expect(toastAddMock).not.toHaveBeenCalled()
    // the example stays as it was built: open, with its two versions
    expect(whatsNew.state.open).toBe(true)
    expect(whatsNew.state.entries).toHaveLength(2)
    expect(useWhatsNew().state.open).toBe(false)
    getItem.mockRestore()
    setItem.mockRestore()
  })
})
