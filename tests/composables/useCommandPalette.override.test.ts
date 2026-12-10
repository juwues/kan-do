import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, h, ref, type Component } from 'vue'
import { navigateTo } from 'nuxt/app'
import { createPinia, setActivePinia } from 'pinia'
import { closeCommandPalette, useCommandPalette, type CommandPalette } from '~/composables/useCommandPalette'
import { createCommandPaletteFixture, provideCommandPaletteFixture } from '~/dev-tools/ui-catalog/commandPaletteFixture'
import { TaskStatus } from '~/types/taskStatus'
import type { Task } from '~/types/task'

vi.mock('nuxt/app', () => ({ navigateTo: vi.fn(), useRouter: () => ({ currentRoute: ref({ path: '/tasks' }) }) }))
vi.mock('~/composables/useTaskOperations', () => ({
  useTaskOperations: () => ({ moveOrSwapToStatus: vi.fn(), canMoveOrSwapToStatus: () => ({ allowed: true }) }),
}))
vi.mock('~/composables/useTaskDeletion', () => ({ useTaskDeletion: () => ({ deleteTaskWithUndo: vi.fn() }) }))
vi.mock('~/store/taskStatistics', () => ({
  useTaskStatisticsStore: () => ({ syncExistingDoneTasks: vi.fn(), updateTaskRecord: vi.fn() }),
}))

const t = (key: string) => key
const task = { id: 'a', source: 'local', externalId: null, title: 'Alpha', status: TaskStatus.Open, priority: 1, timeBoxSeconds: null } as unknown as Task
type Row = { id: string, onSelect: () => void }

/** Mounts a reader below a component whose setup runs `provider` (a catalog fixture's place). */
function readBelow(provider: () => void): { palette: CommandPalette | null, unmount: () => void } {
  const seen: { palette: CommandPalette | null } = { palette: null }
  const Reader = defineComponent({ setup() { seen.palette = useCommandPalette(); return () => h('i') } })
  const Provider = defineComponent({ setup() { provider(); return () => h(Reader as Component) } })
  const wrapper = mount(Provider)
  return { get palette() { return seen.palette }, unmount: () => wrapper.unmount() }
}

beforeEach(() => {
  setActivePinia(createPinia())
  vi.mocked(navigateTo).mockClear()
})
afterEach(() => closeCommandPalette())

describe('useCommandPalette override (#1164, the /ui module-state seam)', () => {
  it('the app path: outside a component and in one without a provider it is the one module-level palette', () => {
    const outside = useCommandPalette()
    const probe = readBelow(() => {})
    expect(probe.palette?.isOpen).toBe(outside.isOpen)
    outside.isOpen.value = true
    expect(probe.palette?.isOpen.value).toBe(true)
    probe.unmount()
  })

  it('below a fixture it is the fixture: open on its own state, the app\'s palette stays closed', () => {
    const app = useCommandPalette()
    const probe = readBelow(() => provideCommandPaletteFixture({ t }))
    expect(probe.palette?.isOpen).not.toBe(app.isOpen)
    expect(probe.palette?.isOpen.value).toBe(true)
    expect(app.isOpen.value).toBe(false)
    expect(probe.palette?.hasCard.value).toBe(false)
    expect(probe.palette?.groups.value.map(g => g.id)).toEqual(['global-actions', 'global-places', 'global-data', 'global-app'])
    probe.palette!.isOpen.value = false
    expect(app.isOpen.value).toBe(false)
    probe.unmount()
  })

  it('a focused card brings its groups; no row of the fixture acts', () => {
    const palette = createCommandPaletteFixture({ t, task })
    expect(palette.hasCard.value).toBe(true)
    const rows = palette.groups.value.flatMap(g => (g.items ?? []) as Row[])
    expect(palette.groups.value[0]!.id).toMatch(/^card-/)
    for (const row of rows) row.onSelect?.()
    palette.open()
    palette.restoreFocus()
    expect(navigateTo).not.toHaveBeenCalled()
    expect(useCommandPalette().isOpen.value).toBe(false)
  })
})
