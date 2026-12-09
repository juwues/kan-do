/**
 * The views of Heute and Alle (#1131): persisted in `board-store` as `views`, read from the old topic focus (#161) and
 * grouping (#135) while missing, tolerant of malformed data, never written on hydration; filters end with their day.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { createApp, nextTick } from 'vue'
import { createPersistedState } from 'pinia-plugin-persistedstate'
import { legacyViews, sanitizeBoardViews, sanitizeFocus, useBoardStore } from '~/store/board'
import { plainView } from '~/types/boardGrouping'
import { dayKey } from '~/utils/recapDay'

const today = () => dayKey(new Date())
const yesterday = () => dayKey(new Date(Date.now() - 86_400_000 - 3_600_000))
const config = { sources: { connected: [], default: 'local' } }

function hydrate(stored: unknown) {
  if (stored !== undefined) localStorage.setItem('board-store', JSON.stringify(stored))
  const pinia = createPinia()
  pinia.use(createPersistedState({ storage: localStorage }))
  createApp({}).use(pinia)
  setActivePinia(pinia)
  return useBoardStore()
}

const pickTopic = (store: ReturnType<typeof useBoardStore>, place: 'today' | 'all', topic: string) =>
  store.updateView(place, v => ({ ...v, topics: [...v.topics, topic], filterDay: today() }))

describe('board views (#1131)', () => {
  beforeEach(() => localStorage.clear())
  afterEach(() => {
    vi.restoreAllMocks()
    localStorage.clear()
  })

  it('a fresh store shows the plain view in both places, unlinked', () => {
    const store = hydrate(undefined)
    expect(store.views).toBeNull()
    expect(store.boardViews).toEqual({ today: plainView(), all: plainView(), linked: false })
  })

  it('old data: today\'s topic focus and the stacking show in both places, and nothing is written', () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem')
    localStorage.setItem('board-store', JSON.stringify({
      boardConfig: config, focus: { topic: 'Baustelle', day: today() }, grouping: { enabled: true, key: 'priority' },
    }))
    setItem.mockClear()
    const store = hydrate(undefined)
    for (const place of ['today', 'all'] as const) {
      expect(store.activeFilterOf(place)).toEqual({ topics: ['Baustelle'], priorities: [] })
      expect(store.viewOf(place).stack).toEqual({ enabled: true, key: 'priority' })
    }
    expect(store.views).toBeNull()
    expect(setItem).not.toHaveBeenCalled()
  })

  it('old data: an earlier day\'s focus is no filter, the stacking still carries over', () => {
    const store = hydrate({ boardConfig: config, focus: { topic: 'Alt', day: yesterday() }, grouping: { enabled: true, key: 'topic' } })
    expect(store.activeFilterOf('today').topics).toEqual([])
    expect(store.viewOf('all').stack.enabled).toBe(true)
  })

  it('the first change writes both places, each with its own copy', async () => {
    const store = hydrate({ boardConfig: config, grouping: { enabled: true, key: 'topic' } })
    store.updateView('today', v => ({ ...v, lanes: 'topic' }))
    expect(store.views?.today.lanes).toBe('topic')
    expect(store.views?.all.lanes).toBe('off')
    expect(store.views?.all.stack).toEqual({ enabled: true, key: 'topic' })
    await nextTick()
    const stored = JSON.parse(localStorage.getItem('board-store')!)
    expect(stored.views.today.lanes).toBe('topic')
  })

  it('the views survive a reload', async () => {
    const first = hydrate(undefined)
    pickTopic(first, 'all', 'Garten')
    first.updateView('today', v => ({ ...v, lanes: 'priority' }))
    await nextTick()
    const blob = localStorage.getItem('board-store')!
    localStorage.clear()
    const store = hydrate(JSON.parse(blob))
    expect(store.activeFilterOf('all').topics).toEqual(['Garten'])
    expect(store.viewOf('today').lanes).toBe('priority')
    expect(store.activeFilterOf('today').topics).toEqual([])
  })

  it('linking copies the view of the place it is turned on from; a restore puts both and the flag back', () => {
    const store = hydrate(undefined)
    pickTopic(store, 'all', 'Garten')
    store.updateView('today', v => ({ ...v, lanes: 'activity' }))
    const before = JSON.parse(JSON.stringify(store.boardViews))
    store.setViewsLinked('all', true)
    expect(store.boardViews.linked).toBe(true)
    expect(store.viewOf('today')).toEqual(store.viewOf('all'))
    expect(store.viewOf('today').lanes).toBe('off')
    store.restoreViews(before)
    expect(store.boardViews).toEqual(before)
  })

  it('while linked every change goes to both places; unlinking keeps the shared view in both', () => {
    const store = hydrate(undefined)
    store.setViewsLinked('today', true)
    store.updateView('all', v => ({ ...v, lanes: 'topic' }))
    expect(store.viewOf('today').lanes).toBe('topic')
    store.setViewsLinked('today', false)
    expect(store.viewOf('all').lanes).toBe('topic')
    store.updateView('today', v => ({ ...v, lanes: 'off' }))
    expect(store.viewOf('all').lanes).toBe('topic')
  })

  it('filters end at midnight in a window that stays open; stacking, lanes and the link stay', () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date(2026, 10, 12, 23, 50))
      window.dispatchEvent(new Event('focus')) // useToday re-reads the day
      const store = hydrate(undefined)
      store.setViewsLinked('today', true)
      store.updateView('today', v => ({ ...v, topics: ['Abend'], priorities: [3], filterDay: '2026-11-12', lanes: 'topic', stack: { enabled: true, key: 'topic' } }))
      expect(store.activeFilterOf('all').topics).toEqual(['Abend'])
      vi.setSystemTime(new Date(2026, 10, 13, 0, 5))
      window.dispatchEvent(new Event('focus'))
      expect(store.activeFilterOf('today')).toEqual({ topics: [], priorities: [] })
      expect(store.activeFilterOf('all')).toEqual({ topics: [], priorities: [] })
      expect(store.viewOf('today').lanes).toBe('topic')
      expect(store.viewOf('today').stack.enabled).toBe(true)
      expect(store.boardViews.linked).toBe(true)
    } finally {
      vi.useRealTimers()
      window.dispatchEvent(new Event('focus'))
    }
  })

  it('a rename or merge carries a picked topic in both places, an unrelated one leaves it', () => {
    const store = hydrate(undefined)
    pickTopic(store, 'today', 'Design')
    pickTopic(store, 'all', 'Design')
    store.renameFocusTopic('Other', 'Else')
    expect(store.activeFilterOf('today').topics).toEqual(['Design'])
    store.renameFocusTopic('Design', 'Entwurf')
    expect(store.activeFilterOf('today').topics).toEqual(['Entwurf'])
    expect(store.activeFilterOf('all').topics).toEqual(['Entwurf'])
  })

  it.each([
    ['a string', 'kaputt', { today: plainView(), all: plainView(), linked: false }],
    ['a malformed place', { today: 3, all: { lanes: 'diagonal', topics: ['A', 4, ' '], priorities: [3, 9], filterDay: 'gestern', stack: { enabled: 'ja', key: 'weird' } }, linked: 'yes' },
      { today: plainView(), all: { ...plainView(), topics: ['A'], priorities: [3] }, linked: false }],
  ])('%s reads as the plain view, without throwing or writing', (_label, views, expected) => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem')
    localStorage.setItem('board-store', JSON.stringify({ boardConfig: config, views }))
    setItem.mockClear()
    const store = hydrate(undefined)
    expect(store.boardViews).toEqual(expected)
    expect(setItem).not.toHaveBeenCalled()
  })

  it('sanitizeBoardViews keeps a missing value missing, legacyViews reads a malformed focus as none', () => {
    expect(sanitizeBoardViews(undefined)).toBeNull()
    expect(legacyViews('Design', null).today.topics).toEqual([])
    expect(sanitizeFocus({ topic: 'A', day: '2026-11-12' })).toEqual({ topic: 'A', day: '2026-11-12' })
  })
})
