// @vitest-environment node
/**
 * #1305: `ios-build.sh --device` installs on a physical device that is `connected` or `available` (a paired phone whose
 * tunnel is not up yet reads `available (paired)`), preferring a connected one. Fed with `xcrun devicectl list devices`
 * tables (the layout of Xcode's output; the phone rows are real-shaped, the UDIDs are made up).
 */
import { describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'

const script = resolve(__dirname, '../../scripts/ios-pick-device.awk')
const pick = (table: string) => execFileSync('awk', ['-f', script], { input: table, encoding: 'utf8' }).trim()

const HEADER = `Name                    Hostname   Identifier                                    State               Model                              Reality
---------------------   --------   -------------------------------------------   -----------------   --------------------------------   ---------`
const SIM = 'iPhone 17                          8CED147F-4A03-44CF-9A69-F3BAA15B675F (UDID)   shutdown            iPhone 17 (iPhone18,3)             simulated'
const OFFLINE = 'iPhone von Johanna                 00008110-0006490C3E88201E (UDID)              unavailable         iPhone14,6                                  '
const phone = (udid: string, state: string, name = 'iPhone von Julius', model = 'iPhone 13 mini (iPhone14,4)') => `${name}                  ${udid} (UDID)              ${state}   ${model}        physical `
const table = (...rows: string[]) => [HEADER, ...rows, ''].join('\n')

describe('scripts/ios-pick-device.awk (#1305)', () => {
  it('takes a connected physical device', () => {
    expect(pick(table(SIM, OFFLINE, phone('00008110-AAAA', 'connected')))).toBe('00008110-AAAA')
  })

  it('takes a paired phone that is available but not yet connected', () => {
    expect(pick(table(SIM, OFFLINE, phone('00008110-BBBB', 'available (paired)')))).toBe('00008110-BBBB')
    expect(pick(table(phone('00008110-BBBB', 'available')))).toBe('00008110-BBBB')
  })

  it('takes a connected device whose state carries a note, such as a missing developer disk image', () => {
    expect(pick(table(phone('00008110-DDDD', 'connected (no DDI)')))).toBe('00008110-DDDD')
  })

  it('prefers a connected device over an available one, in either order', () => {
    expect(pick(table(phone('00008110-BBBB', 'available (paired)', 'iPad'), phone('00008110-AAAA', 'connected')))).toBe('00008110-AAAA')
    expect(pick(table(phone('00008110-AAAA', 'connected'), phone('00008110-BBBB', 'available (paired)', 'iPad')))).toBe('00008110-AAAA')
  })

  it('takes the first of several in the same state', () => {
    expect(pick(table(phone('00008110-1111', 'connected'), phone('00008110-2222', 'connected', 'iPad')))).toBe('00008110-1111')
  })

  it('finds nothing without a usable physical device', () => {
    expect(pick(table(SIM, OFFLINE))).toBe('')
    expect(pick(table(SIM))).toBe('')
    expect(pick(table(phone('00008110-CCCC', 'unavailable'), phone('00008110-DDDD', 'disconnected', 'iPad')))).toBe('')
    expect(pick(table(phone('00008110-EEEE', 'connecting')))).toBe('')
    expect(pick('')).toBe('')
  })

  it('takes only an iPhone or iPad: a paired Apple Watch or Apple TV reads available (paired) too and sorts first', () => {
    const watch = phone('00008110-WATCH', 'available (paired)', 'Apple Watch von Julius', 'Apple Watch Series 9 (Watch7,1)')
    const tv = phone('00008110-TVTV', 'connected', 'Wohnzimmer', 'Apple TV 4K (AppleTV14,1)')
    expect(pick(table(watch, phone('00008110-BBBB', 'available (paired)')))).toBe('00008110-BBBB')
    expect(pick(table(tv, phone('00008110-BBBB', 'available (paired)')))).toBe('00008110-BBBB')
    expect(pick(table(watch, tv))).toBe('')
    expect(pick(table(phone('00008110-PAD', 'available', 'iPad', 'iPad Pro 11-inch (iPad17,2)')))).toBe('00008110-PAD')
  })

  it('needs the Reality column to say physical, not a name or model that mentions it', () => {
    const named = phone('00008110-NAME', 'available', 'physical phone').replace(/physical $/, 'simulated')
    expect(pick(table(named))).toBe('')
  })

  it('never takes a simulator, also one that reads connected or available', () => {
    expect(pick(table(SIM.replace('shutdown', 'available (paired)'), SIM.replace('shutdown', 'connected')))).toBe('')
  })

  it('reads the state column, not the name: a name with "connected" or "physical" does not make a device usable', () => {
    expect(pick(table(phone('00008110-FFFF', 'unavailable', 'physical connected phone')))).toBe('')
    expect(pick(table(OFFLINE.replace('iPhone von Johanna', 'connected physical')))).toBe('')
  })
})
