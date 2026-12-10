import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, h, type Component } from 'vue'
import { toastAddMock } from '../mocks/nuxt-imports'

// Counts every route to the app's updater: the Rust commands, the progress event, the data flush. A fixture action must reach none.
const invokeMock = vi.fn()
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invokeMock(...args) }))
const listenMock = vi.fn(async () => () => {})
vi.mock('@tauri-apps/api/event', () => ({ listen: (...args: unknown[]) => listenMock(...(args as [])) }))
vi.mock('@tauri-apps/api/app', () => ({ getVersion: vi.fn(async () => '0.1.0') }))
const flushNowMock = vi.fn(async () => {})
vi.mock('~/composables/useDataFolder', () => ({ useDataFolder: () => ({ flushNow: flushNowMock }) }))
vi.mock('nuxt/app', () => ({ navigateTo: vi.fn() }))

const { resetAppUpdaterState, useAppUpdater } = await import('~/composables/useAppUpdater')
const { createUpdaterFixture, availableResult, provideUpdaterFixture, FIXTURE_NEW_VERSION } = await import('~/dev-tools/ui-catalog/updaterFixture')

type Updater = ReturnType<typeof useAppUpdater>

function mountBelow(provider: () => void, child: Component) {
  return mount(defineComponent({
    setup() {
      provider()
      return () => h(child)
    },
  }))
}

function captureUpdater() {
  const seen: { updater: Updater | null } = { updater: null }
  const Reader = defineComponent({
    setup() {
      seen.updater = useAppUpdater()
      return () => h('i')
    },
  })
  return { get updater() { return seen.updater }, Reader }
}

describe('useAppUpdater override (#1163, the /ui module-state seam)', () => {
  beforeEach(() => {
    resetAppUpdaterState()
    vi.clearAllMocks()
    ;(window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {}
    invokeMock.mockResolvedValue({ status: 'up-to-date', currentVersion: '0.1.0' })
  })
  afterEach(() => {
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__
  })

  it('reads the module state outside a component and in a component without a provider', () => {
    const outside = useAppUpdater()
    const probe = captureUpdater()
    const wrapper = mountBelow(() => {}, probe.Reader)
    expect(probe.updater?.state).toBe(outside.state)
    expect(probe.updater?.available).toBe(true)
    wrapper.unmount()
  })

  it('reads the fixture below a provider, and the module state is left as it was', async () => {
    const before = JSON.stringify(useAppUpdater().state)
    const probe = captureUpdater()
    const wrapper = mountBelow(() => {
      provideUpdaterFixture({ state: { installing: true, progress: { downloaded: 42, total: 100 } } })
    }, probe.Reader)

    expect(probe.updater?.state).not.toBe(useAppUpdater().state)
    expect(probe.updater?.update.value?.version).toBe(FIXTURE_NEW_VERSION)
    expect(probe.updater?.state.installing).toBe(true)
    expect(probe.updater?.percent.value).toBe(42)
    expect(JSON.stringify(useAppUpdater().state)).toBe(before)
    wrapper.unmount()
    expect(JSON.stringify(useAppUpdater().state)).toBe(before)
  })

  it('a fixture action never reaches the updater plugin, the data folder or the toaster; the app\'s own does', async () => {
    await useAppUpdater().check()
    expect(invokeMock).toHaveBeenCalledWith('update_check')
    invokeMock.mockClear()

    const updater = createUpdaterFixture()
    await expect(updater.check()).resolves.toBeNull()
    await updater.checkManually()
    await updater.install()
    await updater.hydrate()
    await updater.loadVersion()
    updater.openDialog()
    updater.closeDialog()
    updater.announceAvailable()
    updater.announceUpToDate()

    expect(invokeMock).not.toHaveBeenCalled()
    expect(listenMock).not.toHaveBeenCalled()
    expect(flushNowMock).not.toHaveBeenCalled()
    expect(toastAddMock).not.toHaveBeenCalled()
    // the example stays as it was built: its dialog is open on an update
    expect(updater.state.dialogOpen).toBe(true)
    expect(updater.update.value?.version).toBe(FIXTURE_NEW_VERSION)
  })

  it('derives the update from the result the way the app does: an available result without a version is no update', () => {
    expect(createUpdaterFixture({ result: availableResult(null) }).update.value?.notes).toBeNull()
    expect(createUpdaterFixture({ result: { status: 'available', currentVersion: '0.26.0' } }).update.value).toBeNull()
    expect(createUpdaterFixture({ result: { status: 'up-to-date', currentVersion: '0.26.0' } }).update.value).toBeNull()
  })
})
