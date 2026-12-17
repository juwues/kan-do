import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, h, nextTick } from 'vue'
import LocalStorageDetails from '~/components/settings/LocalStorageDetails.vue'
import { initDataStorage, resetDataStorage } from '~/lib/dataStorage'
import type { DataStatus } from '~/types/dataFile'
import { createFakeDataBackend, type FakeDataBackend } from '../../helpers/fakeDataBackend'

// The folder buttons per platform: the Mac app and the iOS app (Files folder picker with a bookmark, #1338) offer the same
// folder choice, in the healthy state and in every problem state: one folder button, never two of the same job.

const ButtonStub = defineComponent({
  inheritAttrs: false,
  setup(_, { attrs, slots }) {
    return () => h('button', { 'data-testid': attrs['data-testid'] }, slots.default?.())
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
