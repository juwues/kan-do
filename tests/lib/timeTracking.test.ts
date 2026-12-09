// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { timeboxOffers } from '~/lib/timeTracking'

const PRESETS = [15, 30, 60]

describe('timeboxOffers (#1130, D3)', () => {
  it('no suggestion: the presets as they are', () => {
    expect(timeboxOffers(PRESETS, 0)).toEqual(PRESETS.map(minutes => ({ minutes, suggested: false })))
    expect(timeboxOffers(PRESETS, Number.NaN).map(o => o.minutes)).toEqual(PRESETS)
    expect(timeboxOffers(PRESETS, -5).map(o => o.minutes)).toEqual(PRESETS)
  })

  it('a suggestion leads and replaces the nearest preset, so the row keeps its length', () => {
    expect(timeboxOffers(PRESETS, 25)).toEqual([
      { minutes: 25, suggested: true },
      { minutes: 15, suggested: false },
      { minutes: 60, suggested: false },
    ])
    expect(timeboxOffers(PRESETS, 90).map(o => o.minutes)).toEqual([90, 15, 30])
    expect(timeboxOffers(PRESETS, 5).map(o => o.minutes)).toEqual([5, 30, 60])
  })

  it('a suggestion equal to a preset replaces that preset; equally near ones lose the first', () => {
    expect(timeboxOffers(PRESETS, 30).map(o => o.minutes)).toEqual([30, 15, 60])
    expect(timeboxOffers(PRESETS, 45).map(o => o.minutes)).toEqual([45, 15, 60])
  })
})
