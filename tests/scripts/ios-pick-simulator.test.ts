// @vitest-environment node
/**
 * #1310: `ios-scrollviews.sh` picks an iPhone and an iPad simulator from `xcrun simctl list devices available`
 * (layout of Xcode's output, UDIDs made up): a booted one first, then the preferred name, then the newest iOS runtime.
 */
import { describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'

const script = resolve(__dirname, '../../scripts/ios-pick-simulator.awk')
const pick = (list: string, cls: string, prefer = '', want = '') => execFileSync('awk', ['-v', `class=${cls}`, '-v', `prefer=${prefer}`, '-v', `want=${want}`, '-f', script], { input: list, encoding: 'utf8' }).trim().split('\t')

const dev = (name: string, udid: string, state = 'Shutdown') => `    ${name} (${udid}) (${state}) `
const list = (...sections: string[]) => ['== Devices ==', ...sections, ''].join('\n')
const ios = (version: string, ...devices: string[]) => [`-- iOS ${version} --`, ...devices].join('\n')

const IPHONE17 = dev('iPhone 17', '8CED147F-4A03-44CF-9A69-F3BAA15B675F')
const IPHONE_PRO = dev('iPhone 17 Pro', 'C843B708-58F6-4563-BF1A-EE63D49A31AB')
const IPAD11 = dev('iPad Pro 11-inch (M5)', '1FC980BF-C703-4F09-A11C-BCCC4D9EB2ED')
const IPAD_MINI = dev('iPad mini (A17 Pro)', 'E6115FB6-1B90-4497-A0C6-DA1827021B61')

describe('scripts/ios-pick-simulator.awk (#1310)', () => {
  it('takes the preferred name, also with parentheses in it', () => {
    const l = list(ios('27.0', IPHONE_PRO, IPHONE17, IPAD_MINI, IPAD11))
    expect(pick(l, 'iPhone', 'iPhone 17')).toEqual(['8CED147F-4A03-44CF-9A69-F3BAA15B675F', 'iPhone 17', 'iOS 27.0', 'Shutdown'])
    expect(pick(l, 'iPad', 'iPad Pro 11-inch (M5)')[0]).toBe('1FC980BF-C703-4F09-A11C-BCCC4D9EB2ED')
  })

  it('takes a booted device over the preferred one', () => {
    const l = list(ios('27.0', IPHONE17, dev('iPhone 17 Pro', 'C843B708-58F6-4563-BF1A-EE63D49A31AB', 'Booted')))
    expect(pick(l, 'iPhone', 'iPhone 17')).toEqual(['C843B708-58F6-4563-BF1A-EE63D49A31AB', 'iPhone 17 Pro', 'iOS 27.0', 'Booted'])
  })

  it('falls back to the first device of the class on the newest runtime', () => {
    const l = list(ios('26.4', IPHONE17), ios('27.0', IPHONE_PRO))
    expect(pick(l, 'iPhone', 'iPhone 99')[1]).toBe('iPhone 17 Pro')
    expect(pick(list(ios('27.0', IPAD_MINI, IPAD11)), 'iPad')[1]).toBe('iPad mini (A17 Pro)')
  })

  it('ranks the runtime numerically (26.10 is newer than 26.4)', () => {
    const l = list(ios('26.4', IPHONE17), ios('26.10', IPHONE_PRO))
    expect(pick(l, 'iPhone')[2]).toBe('iOS 26.10')
  })

  it('ignores watchOS and tvOS sections and the other device class', () => {
    const l = list('-- watchOS 12.0 --', dev('iPhone Mirror', 'AAAAAAAA-0000-0000-0000-000000000000'), ios('27.0', IPAD11))
    expect(pick(l, 'iPhone')).toEqual([''])
    expect(pick(l, 'iPad')[1]).toBe('iPad Pro 11-inch (M5)')
  })

  it('skips a device that is unavailable', () => {
    const l = list(ios('27.0', dev('iPhone 17', '8CED147F-4A03-44CF-9A69-F3BAA15B675F', 'unavailable, runtime profile not found'), IPHONE_PRO))
    expect(pick(l, 'iPhone', 'iPhone 17')[1]).toBe('iPhone 17 Pro')
  })

  it('takes only the device the caller names, by UDID or by name, and only within the class', () => {
    const l = list(ios('27.0', IPHONE17, IPHONE_PRO, IPAD11))
    expect(pick(l, 'iPhone', 'iPhone 17', 'C843B708-58F6-4563-BF1A-EE63D49A31AB')[1]).toBe('iPhone 17 Pro')
    expect(pick(l, 'iPhone', '', 'iPhone 17 Pro')[0]).toBe('C843B708-58F6-4563-BF1A-EE63D49A31AB')
    expect(pick(l, 'iPhone', '', '1FC980BF-C703-4F09-A11C-BCCC4D9EB2ED')).toEqual([''])
    expect(pick(l, 'iPad', '', 'iPhone 17')).toEqual([''])
    expect(pick(l, 'iPhone', '', 'no such device')).toEqual([''])
  })

  it('finds nothing without a device of the class', () => {
    expect(pick('', 'iPhone')).toEqual([''])
    expect(pick(list(ios('27.0')), 'iPad')).toEqual([''])
  })
})
