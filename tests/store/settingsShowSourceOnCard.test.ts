// @vitest-environment node
/**
 * #1129: "Speicherort auf Karten zeigen" (`showSourceOnCard`) is an additive field of `settings-store`. Stored state from before it hydrates
 * to off, a malformed value reads as off, hydrating writes nothing (#273), the setter persists and survives a reload.
 */
import { describe, it, expect, vi } from 'vitest'
import { createApp, nextTick } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { createPersistedState } from 'pinia-plugin-persistedstate'
import { useSettingsStore } from '~/store/settings'

function hydrate(stored: unknown, backing: Record<string, string> = {}) {
  const writes: string[] = []
  if (stored !== undefined) backing['settings-store'] = JSON.stringify(stored)
  const storage = {
    getItem: (key: string) => backing[key] ?? null,
    setItem: (key: string, value: string) => { writes.push(key); backing[key] = value },
    removeItem: (key: string) => { Reflect.deleteProperty(backing, key) },
  }
  const pinia = createPinia()
  pinia.use(createPersistedState({ storage }))
  createApp({}).use(pinia)
  setActivePinia(pinia)
  return { store: useSettingsStore(), writes, backing }
}

describe('settings-store showSourceOnCard (#1129)', () => {
  it('is off when nothing is stored, and hydration writes nothing', async () => {
    const { store, writes } = hydrate(undefined)
    await nextTick()
    expect(store.showSourceOnCard).toBe(false)
    expect(writes).toEqual([])
  })

  it('is off for stored state from before the field (every existing install), the other fields intact', async () => {
    const { store, writes } = hydrate({ focusEnabled: false, workingHoursMinutes: 240 })
    await nextTick()
    expect(store.showSourceOnCard).toBe(false)
    expect(store.focusEnabled).toBe(false)
    expect(store.workingHoursMinutes).toBe(240)
    expect(writes).toEqual([])
  })

  it('keeps a stored on', async () => {
    const { store, writes } = hydrate({ showSourceOnCard: true })
    await nextTick()
    expect(store.showSourceOnCard).toBe(true)
    expect(writes).toEqual([])
  })

  it.each([['a string', 'true'], ['one', 1], ['null', null], ['an object', {}], ['an array', [true]]])(
    'reads %s as off without writing on hydrate',
    async (_name, bad) => {
      const { store, writes } = hydrate({ focusEnabled: true, showSourceOnCard: bad })
      await nextTick()
      expect(store.showSourceOnCard).toBe(false)
      expect(writes).toEqual([])
    },
  )

  it('persists the setter and survives a reload (off -> on -> reload -> off)', async () => {
    const { store, backing } = hydrate(undefined)
    store.setShowSourceOnCard(true)
    await vi.waitFor(() => expect(JSON.parse(backing['settings-store'] ?? '{}').showSourceOnCard).toBe(true))
    const reloaded = hydrate(undefined, backing)
    expect(reloaded.store.showSourceOnCard).toBe(true)
    reloaded.store.setShowSourceOnCard(false)
    await vi.waitFor(() => expect(JSON.parse(backing['settings-store'] ?? '{}').showSourceOnCard).toBe(false))
    expect(hydrate(undefined, backing).store.showSourceOnCard).toBe(false)
  })
})
