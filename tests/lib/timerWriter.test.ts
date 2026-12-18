// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { sanitizeTimerWriter, timerWriteDecision, TIMER_HANDOVER_MS } from '~/lib/timerWriter'

const NOW = 1_800_000_000_000

describe('timerWriteDecision (#1343)', () => {
  it('writes without a stamp, with its own stamp and without a device id', () => {
    expect(timerWriteDecision(null, 'mac', NOW)).toBe('write')
    expect(timerWriteDecision({ device: 'mac', at: NOW - 10 * TIMER_HANDOVER_MS }, 'mac', NOW)).toBe('write')
    expect(timerWriteDecision({ device: 'android', at: NOW }, '', NOW)).toBe('write')
  })

  it('only views a foreign stamp younger than the hand-over window', () => {
    expect(timerWriteDecision({ device: 'android', at: NOW }, 'mac', NOW)).toBe('view')
    expect(timerWriteDecision({ device: 'android', at: NOW - TIMER_HANDOVER_MS + 1 }, 'mac', NOW)).toBe('view')
  })

  it('offers the hand-over from exactly the window on', () => {
    expect(timerWriteDecision({ device: 'android', at: NOW - TIMER_HANDOVER_MS }, 'mac', NOW)).toBe('handover')
    expect(timerWriteDecision({ device: 'android', at: NOW - 8 * 3600_000 }, 'mac', NOW)).toBe('handover')
  })

  it('a stamp in the future within the window is viewed, beyond it is quiet', () => {
    expect(timerWriteDecision({ device: 'android', at: NOW + TIMER_HANDOVER_MS }, 'mac', NOW)).toBe('view')
    expect(timerWriteDecision({ device: 'android', at: NOW + TIMER_HANDOVER_MS + 1 }, 'mac', NOW)).toBe('handover')
  })
})

describe('sanitizeTimerWriter (#1343)', () => {
  it('keeps a valid stamp', () => {
    expect(sanitizeTimerWriter({ device: 'mac', at: NOW })).toEqual({ device: 'mac', at: NOW })
  })

  it.each([null, undefined, 'mac', 3, [], {}, { device: 'mac' }, { at: NOW }, { device: '', at: NOW }, { device: 'mac', at: 'x' }, { device: 'mac', at: Number.NaN }, { device: 7, at: NOW }])(
    'reads %j as none',
    (raw) => {
      expect(sanitizeTimerWriter(raw)).toBeNull()
    },
  )
})
