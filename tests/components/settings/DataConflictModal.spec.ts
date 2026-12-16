import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, h, nextTick } from 'vue'
import DataConflictModal from '~/components/settings/DataConflictModal.vue'
import { initDataStorage, resetDataStorage } from '~/lib/dataStorage'
import type { ConflictInfo } from '~/types/dataFile'
import { createFakeDataBackend, type FakeDataBackend } from '../../helpers/fakeDataBackend'

// The dialog renders its slots inline; buttons are plain buttons (the real ones need the Nuxt UI runtime).
const DialogStub = defineComponent({
  setup(_, { slots }) {
    return () => h('div', [slots.body?.(), slots.footer?.()])
  },
})
const ButtonStub = defineComponent({
  props: { disabled: { type: Boolean, default: false } },
  setup(props, { slots }) {
    return () => h('button', { disabled: props.disabled }, slots.default?.())
  },
})

const conflict = (patch: Partial<ConflictInfo> = {}): ConflictInfo => ({
  theirs: { readable: true, writtenAt: '2026-12-15T09:42:53.000Z', writtenBy: 'other', taskCount: 40, schemaVersion: 2 },
  localChanges: false,
  theirsLacksMine: false,
  mineTaskCount: 46,
  autoReload: false,
  ...patch,
})

let backend: FakeDataBackend

beforeEach(async () => {
  resetDataStorage()
  backend = createFakeDataBackend({})
  await initDataStorage({ backend })
  await Promise.resolve()
})
afterEach(() => resetDataStorage())

async function render(info: ConflictInfo) {
  const wrapper = mount(DataConflictModal, {
    props: { open: true },
    global: { stubs: { AppDialog: DialogStub, UButton: ButtonStub, UAlert: true } },
  })
  backend.emit({ status: 'conflict', conflict: info })
  await nextTick()
  return { wrapper, buttons: () => wrapper.findAll('button').map(b => b.text()) }
}

describe('DataConflictModal (#1278)', () => {
  it('offers both choices when the other file lacks my last save, without unsaved edits', async () => {
    const { wrapper, buttons } = await render(conflict({ theirsLacksMine: true }))
    expect(buttons()).toEqual(['Später', 'Andere Version laden', 'Diese Version behalten'])
    expect(wrapper.find('[data-testid="data-conflict-mine"]').text()).toContain('gespeicherter Stand, fehlt in der anderen Version')
    expect(wrapper.text()).toContain('Beide bleiben in den Sicherungen.')
    expect(wrapper.text()).not.toContain('keine ungespeicherten Änderungen')
  })

  it('collapses to "Neu laden" when the other file holds my last save', async () => {
    const { wrapper, buttons } = await render(conflict())
    expect(buttons()).toEqual(['Später', 'Neu laden'])
    expect(wrapper.find('[data-testid="data-conflict-mine"]').text()).toContain('gespeicherter Stand')
    expect(wrapper.find('[data-testid="data-conflict-mine"]').text()).not.toContain('fehlt')
    expect(wrapper.text()).toContain('keine ungespeicherten Änderungen')
  })

  it('names unsaved edits first when both apply', async () => {
    const { wrapper, buttons } = await render(conflict({ localChanges: true, theirsLacksMine: true }))
    expect(buttons()).toEqual(['Später', 'Andere Version laden', 'Diese Version behalten'])
    expect(wrapper.find('[data-testid="data-conflict-mine"]').text()).toContain('ungespeicherte Änderungen')
  })

  it('blocks keeping mine over a newer schema in the new case too', async () => {
    const { wrapper } = await render(conflict({ theirsLacksMine: true, theirs: { ...conflict().theirs, schemaVersion: 99 } }))
    const keep = wrapper.findAll('button').find(b => b.text() === 'Diese Version behalten')!
    expect(keep.attributes('disabled')).toBeDefined()
    expect(wrapper.text()).toContain('Aktualisiere die App')
  })
})
