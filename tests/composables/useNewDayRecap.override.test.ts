import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, h, type Component, type Ref } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { recapOpen, resetNewDayRecap, useNewDayRecap, useRecapOpen, type NewDayRecap } from '~/composables/useNewDayRecap'
import { useDayRecapStore } from '~/store/dayRecap'
import { createNewDayRecapFixture, fixtureRecapSnapshot, provideNewDayRecapFixture } from '~/dev-tools/ui-catalog/newDayRecapFixture'
import { TaskStatus } from '~/types/taskStatus'

vi.mock('~/composables/useTaskSync', () => ({ useTaskSync: () => ({ syncArchiveStatusForTasks: vi.fn() }) }))
vi.mock('~/store/taskStatistics', () => ({
  useTaskStatisticsStore: () => ({ syncExistingDoneTasks: vi.fn(), updateTaskRecord: vi.fn() }),
}))

/** Mounts a reader below a component whose setup runs `provider` (a catalog fixture's place). */
function readBelow(provider: () => void) {
  const seen: { recap: NewDayRecap | null, open: Readonly<Ref<boolean>> | null } = { recap: null, open: null }
  const Reader = defineComponent({
    setup() {
      seen.recap = useNewDayRecap()
      seen.open = useRecapOpen()
      return () => h('i')
    },
  })
  const Provider = defineComponent({ setup() { provider(); return () => h(Reader as Component) } })
  const wrapper = mount(Provider)
  return { seen, unmount: () => wrapper.unmount() }
}

beforeEach(() => {
  setActivePinia(createPinia())
  resetNewDayRecap()
})
afterEach(() => resetNewDayRecap())

describe('useNewDayRecap override (#1164, the /ui module-state seam)', () => {
  it('the app path: without a provider it is the module state, closed, teleported (not in place)', () => {
    expect(useNewDayRecap().inPlace).toBe(false)
    expect(useRecapOpen()).toBe(recapOpen)
    const { seen, unmount } = readBelow(() => {})
    expect(seen.recap?.inPlace).toBe(false)
    expect(seen.recap?.isOpen.value).toBe(false)
    expect(seen.recap?.snapshot.value).toBeNull()
    expect(seen.open).toBe(recapOpen)
    unmount()
  })

  it('below a fixture it is the fixture: open on its snapshot, in place; the app bar\'s read follows it; the app\'s recap stays closed', () => {
    const { seen, unmount } = readBelow(() => provideNewDayRecapFixture())
    expect(seen.recap?.inPlace).toBe(true)
    expect(seen.recap?.isOpen.value).toBe(true)
    expect(seen.open?.value).toBe(true)
    expect(seen.recap?.snapshot.value?.done.length).toBeGreaterThan(0)
    expect(seen.recap?.snapshot.value?.undone.length).toBeGreaterThan(0)
    expect(recapOpen.value).toBe(false)
    expect(useNewDayRecap().snapshot.value).toBeNull()
    unmount()
  })

  it('the fixture snapshot is the demo board\'s day before FIXTURE_NOW; its actions write nothing', () => {
    const snapshot = fixtureRecapSnapshot()
    expect(snapshot.when.kind).toBe('yesterday')
    expect(snapshot.done.every(task => task.status === TaskStatus.Done)).toBe(true)
    expect(snapshot.undone.every(task => task.status !== TaskStatus.Done)).toBe(true)
    expect(fixtureRecapSnapshot({ allDone: true }).undone).toEqual([])

    const recapStore = useDayRecapStore()
    const marker = recapStore.lastShownDay
    const recap = createNewDayRecapFixture(snapshot)
    recap.check('tasks')
    recap.leave({ archive: true })
    recap.finishLeave()
    const stop = recap.listenForReturn(() => { throw new Error('no listener') })
    window.dispatchEvent(new Event('focus'))
    stop()
    expect(recap.isOpen.value).toBe(true)
    expect(recapStore.lastShownDay).toBe(marker)
    expect(recapOpen.value).toBe(false)
  })
})
