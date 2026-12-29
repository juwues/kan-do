import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, nextTick } from 'vue'
import LocalStorageDetails from '~/components/settings/LocalStorageDetails.vue'
import { DataError } from '~/lib/dataBackendTauri'
import { initDataStorage, resetDataStorage } from '~/lib/dataStorage'
import type { DataStatus } from '~/types/dataFile'
import { createFakeDataBackend, type FakeDataBackend } from '../../helpers/fakeDataBackend'

// The folder buttons per platform: the Mac app and the iOS app (Files folder picker with a bookmark, #1338) offer the same
// folder choice, in the healthy state and in every problem state: one folder button, never two of the same job.

const ButtonStub = defineComponent({
  inheritAttrs: false,
  setup(_, { attrs, slots }) {
    return () => h('button', { 'data-testid': attrs['data-testid'], onClick: attrs.onClick as () => void }, slots.default?.())
  },
})

const win = window as unknown as Record<string, unknown>
const runIn = (platform: 'ios' | 'macos') => {
  win.__TAURI_INTERNALS__ = {}
  win.__KANDO_PLATFORM__ = platform
}

let backend: FakeDataBackend

beforeEach(async () => {
  resetDataStorage()
  backend = createFakeDataBackend({})
  await initDataStorage({ backend })
  await Promise.resolve()
})
afterEach(() => {
  resetDataStorage()
  delete win.__TAURI_INTERNALS__
  delete win.__KANDO_PLATFORM__
  delete win.__KANDO_APP_STORE__
})

const mountDetails = () =>
  mount(LocalStorageDetails, { global: { stubs: { UButton: ButtonStub, UAlert: true, ULink: true, DataFolderChangeModal: true } } })

const folderButtons = (wrapper: ReturnType<typeof mountDetails>) =>
  ['data-folder-change', 'data-folder-choose'].filter((id) => wrapper.find(`[data-testid="${id}"]`).exists())

const STATES: DataStatus[] = ['ok', 'missing-file', 'folder-unavailable', 'read-only-corrupt']

describe('LocalStorageDetails folder choice per platform', () => {
  it.each(STATES.flatMap((status) => (['ios', 'macos'] as const).map((platform) => [platform, status] as const)))(
    '%s, %s: one folder button', async (platform, status) => {
    runIn(platform)
    const wrapper = mountDetails()
    backend.emit({ status })
    await nextTick()
    expect(folderButtons(wrapper)).toEqual([status === 'ok' ? 'data-folder-change' : 'data-folder-choose'])
  })
})

describe('LocalStorageDetails "In iCloud speichern" (Mac App Store build, ADR 025)', () => {
  const FOLDER = '/Users/x/Library/Mobile Documents/iCloud~io~github~jaylouiz~kando/Documents'
  const button = '[data-testid="data-folder-icloud"]'
  const hint = '[data-testid="data-folder-icloud-hint"]'
  const mountStore = () => {
    runIn('macos')
    win.__KANDO_APP_STORE__ = true
    return mountDetails()
  }

  it('exists in no other build, and always beside the folder choice', () => {
    runIn('macos')
    expect(mountDetails().find(button).exists()).toBe(false)
    const store = mountStore()
    expect(store.find(button).exists()).toBe(true)
    expect(folderButtons(store)).toEqual(['data-folder-change'])
  })

  it('moves the data into an empty iCloud folder with one click; the button is gone then', async () => {
    backend.icloud = { supported: true, folder: FOLDER, hasData: false }
    const wrapper = mountStore()
    await wrapper.find(button).trigger('click')
    await flushPromises()
    expect(backend.calls.filter(call => call.startsWith('setLocation'))).toHaveLength(1)
    expect(wrapper.find('[data-testid="data-folder-path"]').text()).toContain('iCloud Drive / Kan-do')
    expect(wrapper.find(button).exists()).toBe(false)
    expect(folderButtons(wrapper)).toEqual(['data-folder-change'])
  })

  it('changes nothing while iCloud is off and says what to do', async () => {
    backend.icloud = { supported: true, folder: null, hasData: false }
    const wrapper = mountStore()
    await wrapper.find(button).trigger('click')
    await flushPromises()
    expect(wrapper.find(hint).text()).toContain('Systemeinstellungen')
    expect(backend.calls.some(call => call.startsWith('setLocation'))).toBe(false)
  })

  it('says that the data is still downloading when the folder cannot be read yet', async () => {
    backend.icloud = { supported: true, folder: FOLDER, hasData: true }
    backend.inspectFolder = () => Promise.reject(new DataError('unavailable'))
    const wrapper = mountStore()
    await wrapper.find(button).trigger('click')
    await flushPromises()
    expect(wrapper.find(hint).text()).toContain('aus iCloud geladen')
  })
})
