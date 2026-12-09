// @vitest-environment node
import { describe, it, expect, beforeEach } from 'vitest'
import { isReactive } from 'vue'
import {
  LIVE_CHECKPOINT_SECONDS,
  addLiveSecond,
  addLiveSeconds,
  clearAllLiveSeconds,
  liveAwaySecondsOf,
  liveAwaySpansOf,
  discardLiveSeconds,
  liveSecondsOf,
  liveSecondsState,
  liveTimeSpent,
  takeLiveSeconds,
  unsavedLiveSecondsIds,
} from '~/lib/liveTime'

/**
 * #286: the running seconds of a timed task live here, outside every store, until a checkpoint writes them.
 */
describe('liveTime overlay', () => {
  beforeEach(() => clearAllLiveSeconds())

  it('checkpoints every 10 seconds', () => {
    expect(LIVE_CHECKPOINT_SECONDS).toBe(10)
  })

  it('shows stored time plus the unsaved seconds of the task', () => {
    expect(liveTimeSpent({ id: 'a', timeSpentSeconds: 40 })).toBe(40)
    addLiveSecond('a')
    addLiveSecond('a')
    expect(liveTimeSpent({ id: 'a', timeSpentSeconds: 40 })).toBe(42)
    expect(liveTimeSpent({ id: 'b', timeSpentSeconds: 5 })).toBe(5)
  })

  it('addLiveSecond returns the unsaved count', () => {
    expect(addLiveSecond('a')).toBe(1)
    expect(addLiveSecond('a')).toBe(2)
  })

  it('takeLiveSeconds returns and clears the unsaved seconds', () => {
    addLiveSecond('a')
    addLiveSecond('a')
    expect(takeLiveSeconds('a')).toBe(2)
    expect(liveSecondsOf('a')).toBe(0)
    expect(takeLiveSeconds('a')).toBe(0)
    expect(unsavedLiveSecondsIds()).toEqual([])
  })

  it('discardLiveSeconds drops them without returning them', () => {
    addLiveSecond('a')
    discardLiveSeconds('a')
    expect(liveTimeSpent({ id: 'a', timeSpentSeconds: 7 })).toBe(7)
    expect(unsavedLiveSecondsIds()).toEqual([])
  })

  it('is reactive state, so a card showing it follows the second', () => {
    expect(isReactive(liveSecondsState)).toBe(true)
  })

  it('addLiveSeconds adds a stretch at once (#1053): its away seconds and their wall-clock span, one span across consecutive away stretches', () => {
    expect(addLiveSeconds('a', 60, true, 100_000)).toBe(60)
    expect(addLiveSeconds('a', 30, true, 130_000)).toBe(90)
    expect(liveAwaySecondsOf('a')).toBe(90)
    expect(liveAwaySpansOf('a')).toEqual([[40_000, 130_000]])
    addLiveSeconds('a', 5, false, 135_000) // the user is back: the span closes
    addLiveSeconds('a', 10, true, 200_000)
    expect(liveAwaySpansOf('a')).toEqual([[40_000, 130_000], [190_000, 200_000]])
    expect(liveSecondsOf('a')).toBe(105)
  })

  it('addLiveSeconds adds nothing for zero, a negative or a non-finite count', () => {
    addLiveSecond('a')
    expect(addLiveSeconds('a', 0, true)).toBe(1)
    expect(addLiveSeconds('a', -5)).toBe(1)
    expect(addLiveSeconds('a', Number.NaN)).toBe(1)
    expect(liveAwaySecondsOf('a')).toBe(0)
    expect(liveAwaySpansOf('a')).toEqual([])
  })
})
