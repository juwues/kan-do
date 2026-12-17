// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  androidArgs, assertForeground, DAILY_ID, DEV_ID, iosCommand, isEmulator, parseAdbDevices, parseAllowList, parseArgs, parseForeground, parseSimulators,
  pickAndroid, pickSimulator, pruneIdbState, TouchError,
} from '../../scripts/touch/core.mjs'

// Real shapes (2026-12-16), ids made up
const FG_DEV = `  mCurrentFocus=Window{1dee842 u0 ${DEV_ID}/${DAILY_ID}.MainActivity}\n  mFocusedApp=ActivityRecord{276b2c4 u0 ${DEV_ID}/${DAILY_ID}.MainActivity t20}`
const FG_DAILY = `  mCurrentFocus=Window{1dee842 u0 ${DAILY_ID}/${DAILY_ID}.MainActivity}`
const FG_LAUNCHER = '  mCurrentFocus=Window{1f70319 u0 com.onyx/com.onyx.reader.main.ui.MainActivity}'
const FG_DREAM = '  mCurrentFocus=Window{4355a3e u0 Sys2043:dream}'
const FG_NULL = '  mCurrentFocus=null'
const ADB = `List of devices attached
E7D2E160               device usb:1-1 product:Go103 model:Go103 device:Go103 transport_id:1
emulator-5554          device product:sdk_gphone model:sdk_gphone64_arm64 device:emu64a transport_id:2
R5CT0000               unauthorized usb:1-2 transport_id:3
`
const SIMS = `== Devices ==
-- iOS 27.0 --
    iPhone 17 Pro (C843B708-58F6-4563-BF1A-EE63D49A31AB) (Shutdown)
    iPhone 17 (8CED147F-4A03-44CF-9A69-F3BAA15B675F) (Booted)
    iPad Pro 11-inch (M5) (1FC980BF-C703-4F09-A11C-BCCC4D9EB2ED) (Booted)
    iPad (A16) (E9650E70-BC13-4D48-972A-409D58360D74) (Shutting Down)
`
const IPHONE = '8CED147F-4A03-44CF-9A69-F3BAA15B675F'
const IPAD = '1FC980BF-C703-4F09-A11C-BCCC4D9EB2ED'
const PHYSICAL = '00008110-001205E22631801E'
const ALLOW = parseAllowList('E7D2E160  # Boox\n00008110-001205E22631801E  # iPhone\n')

describe('parseArgs', () => {
  it('parses each verb with its numbers and default duration', () => {
    expect(parseArgs(['android', 'tap', '10', '20'])).toMatchObject({ platform: 'android', verb: 'tap', numbers: [10, 20], ms: 0 })
    expect(parseArgs(['android', 'hold', '10', '20'])).toMatchObject({ verb: 'hold', ms: 900 })
    expect(parseArgs(['ios', 'swipe', '1', '2', '3', '4'])).toMatchObject({ numbers: [1, 2, 3, 4], ms: 300 })
    expect(parseArgs(['ios', 'drag', '1', '2', '3', '4', '--ms', '1500'])).toMatchObject({ ms: 1500 })
    expect(parseArgs(['android', 'shot', '/tmp/a.png', '--device', 'X'])).toMatchObject({ verb: 'shot', file: '/tmp/a.png', device: 'X' })
  })
  it('refuses bad input before anything runs', () => {
    expect(() => parseArgs(['web', 'tap', '1', '2'])).toThrow(TouchError)
    expect(() => parseArgs(['ios', 'pinch', '1', '2'])).toThrow(/verb/)
    expect(() => parseArgs(['ios', 'tap', '1'])).toThrow(/2 numbers/)
    expect(() => parseArgs(['ios', 'tap', '1', 'x'])).toThrow(/non-negative/)
    expect(() => parseArgs(['ios', 'tap', '-1', '2'])).toThrow(/non-negative/)
    expect(() => parseArgs(['ios', 'tap', '1', '2', '--ms', '5'])).toThrow(/no --ms/)
    expect(() => parseArgs(['ios', 'drag', '1', '2', '3', '4', '--ms', 'x'])).toThrow(/whole number/)
    expect(() => parseArgs(['ios', 'drag', '1', '2', '3', '4', '--ms'])).toThrow(/needs a value/)
    expect(() => parseArgs(['ios', 'shot'])).toThrow(/file/)
    expect(() => parseArgs(['ios', 'tap', '1', '2', '--force'])).toThrow(/unknown option/)
  })
  it('refuses the daily app as an argument, for every verb', () => {
    for (const verb of ['tap', 'swipe', 'drag', 'hold']) {
      const n = verb === 'tap' || verb === 'hold' ? ['1', '2'] : ['1', '2', '3', '4']
      expect(() => parseArgs(['android', verb, ...n, '--device', DAILY_ID])).toThrow(/daily app/)
    }
    expect(() => parseArgs(['android', 'shot', DAILY_ID])).toThrow(/daily app/)
    expect(() => parseArgs(['android', 'shot', `${DAILY_ID}/x.png`])).toThrow(/daily app/)
    // the dev id is not the daily id
    expect(() => parseArgs(['android', 'shot', '/tmp/a.png', '--device', DEV_ID])).not.toThrow()
  })
})

describe('parseForeground / assertForeground (the safety check before every input)', () => {
  it('reads the package in front', () => {
    expect(parseForeground(FG_DEV)).toBe(DEV_ID)
    expect(parseForeground(FG_DAILY)).toBe(DAILY_ID)
    expect(parseForeground(FG_LAUNCHER)).toBe('com.onyx')
    expect(parseForeground(FG_DREAM)).toBeNull()
    expect(parseForeground(FG_NULL)).toBeNull()
    expect(parseForeground('')).toBeNull()
    expect(parseForeground(undefined)).toBeNull()
  })
  it('passes Kan-do Dev only', () => {
    expect(() => assertForeground(parseForeground(FG_DEV))).not.toThrow()
    expect(() => assertForeground(parseForeground(FG_DAILY))).toThrow(/daily app/)
    expect(() => assertForeground(parseForeground(FG_LAUNCHER))).toThrow(/'com.onyx' is in front/)
    expect(() => assertForeground(parseForeground(FG_DREAM))).toThrow(/nothing known/)
    expect(() => assertForeground(parseForeground(FG_NULL))).toThrow(TouchError)
  })
  it('a daily-app foreground names the refusal and that nothing was sent', () => {
    expect(() => assertForeground(DAILY_ID)).toThrow(/nothing was sent/)
  })
})

describe('pickAndroid', () => {
  const devices = parseAdbDevices(ADB)
  it('takes an allow-listed real device', () => {
    expect(pickAndroid(devices, ALLOW, 'E7D2E160').id).toBe('E7D2E160')
  })
  it('an emulator needs no allow-list entry', () => {
    expect(pickAndroid(devices, null, 'emulator-5554').id).toBe('emulator-5554')
    expect(isEmulator('emulator-5554')).toBe(true)
    expect(isEmulator('E7D2E160')).toBe(false)
  })
  it('a real device that is not allow-listed, or without an allow-list file, is refused', () => {
    expect(() => pickAndroid(devices, new Set(['OTHER']), 'E7D2E160')).toThrow(/allow-list/)
    expect(() => pickAndroid(devices, null, 'E7D2E160')).toThrow(/does not exist/)
  })
  it('an unauthorized or unknown device is not usable', () => {
    expect(() => pickAndroid(devices, ALLOW, 'R5CT0000')).toThrow(/not connected and ready/)
    expect(() => pickAndroid(devices, ALLOW, 'nope')).toThrow(/ready: E7D2E160/)
  })
  it('several qualifying devices ask for --device, none names what to do', () => {
    expect(() => pickAndroid(devices, ALLOW)).toThrow(/several devices qualify: E7D2E160 \(Go103\), emulator-5554/)
    expect(() => pickAndroid([], ALLOW)).toThrow(/no Android device/)
    expect(pickAndroid(devices.filter(d => d.id === 'E7D2E160'), ALLOW).id).toBe('E7D2E160')
  })
})

describe('androidArgs: the exact command per verb', () => {
  it('maps every verb', () => {
    expect(androidArgs('tap', [10.4, 20.6], 0)).toEqual(['shell', 'input', 'tap', '10', '21'])
    expect(androidArgs('hold', [10, 20], 900)).toEqual(['shell', 'input', 'swipe', '10', '20', '10', '20', '900'])
    expect(androidArgs('swipe', [1, 2, 3, 4], 300)).toEqual(['shell', 'input', 'swipe', '1', '2', '3', '4', '300'])
    expect(androidArgs('drag', [224, 717, 930, 1000], 1000)).toEqual(['shell', 'input', 'draganddrop', '224', '717', '930', '1000', '1000'])
    expect(androidArgs('shot', [], 0)).toEqual(['exec-out', 'screencap', '-p'])
  })
  it('never contains an install, uninstall, clear or package verb', () => {
    for (const verb of ['tap', 'hold', 'swipe', 'drag', 'shot']) {
      const words = androidArgs(verb, [1, 2, 3, 4], 100).join(' ')
      expect(words).not.toMatch(/uninstall|install|pm |clear|force-stop/)
      expect(words).not.toContain(DAILY_ID)
    }
  })
})

describe('simulators', () => {
  const sims = parseSimulators(SIMS)
  it('parses the rows', () => {
    expect(sims).toHaveLength(4)
    expect(sims[3]).toMatchObject({ name: 'iPad (A16)', state: 'Shutting Down' })
  })
  it('prefers the booted iPhone when an iPhone and an iPad are booted', () => {
    expect(pickSimulator(sims, ALLOW).udid).toBe(IPHONE)
  })
  it('several booted iPhones need --device', () => {
    const two = [...sims, { name: 'iPhone 13 mini', udid: 'B0C0E67B-3FE9-4AB3-90E3-9DB37A5FCDB9', state: 'Booted' }]
    expect(() => pickSimulator(two, ALLOW)).toThrow(/several simulators are booted/)
    expect(pickSimulator(two, ALLOW, IPAD).udid).toBe(IPAD)
  })
  it('never boots: a shut down simulator or none booted is an error naming the boot command', () => {
    expect(() => pickSimulator(sims, ALLOW, 'C843B708-58F6-4563-BF1A-EE63D49A31AB')).toThrow(/not booted/)
    expect(() => pickSimulator(sims.filter(s => s.state !== 'Booted'), ALLOW)).toThrow(/no booted simulator/)
  })
  it('refuses a physical device: an allow-listed UDID says iOS touch is simulator-only', () => {
    expect(() => pickSimulator(sims, ALLOW, PHYSICAL)).toThrow(/physical device; iOS touch is simulator-only/)
    expect(() => pickSimulator(sims, ALLOW, 'something-else')).toThrow(/not a simulator/)
  })
})

describe('iosCommand', () => {
  it('maps every verb to idb / simctl with durations in seconds', () => {
    expect(iosCommand(IPHONE, 'tap', [120, 300], 0)).toEqual(['idb', ['ui', 'tap', '--udid', IPHONE, '120', '300']])
    expect(iosCommand(IPHONE, 'hold', [120, 300], 900)).toEqual(['idb', ['ui', 'tap', '--udid', IPHONE, '--duration', '0.9', '120', '300']])
    expect(iosCommand(IPHONE, 'swipe', [1, 2, 3, 4], 300)).toEqual(['idb', ['ui', 'swipe', '--udid', IPHONE, '--duration', '0.3', '1', '2', '3', '4']])
    expect(iosCommand(IPHONE, 'drag', [1, 2, 3, 4], 1000)).toEqual(['idb', ['ui', 'drag-and-drop', '--udid', IPHONE, '--press-duration', '0.7', '--duration', '1', '--release-duration', '0.1', '1', '2', '3', '4']])
    expect(iosCommand(IPHONE, 'shot', [], 0, '/tmp/a.png')).toEqual(['xcrun', ['simctl', 'io', IPHONE, 'screenshot', '/tmp/a.png']])
  })
})

describe('idb state (#1362)', () => {
  const state = JSON.stringify([{ udid: IPHONE, host: 'localhost', port: 1, pid: 111 }, { udid: 'B', host: 'localhost', port: 2, pid: 222 }])
  it('drops the entries whose process is gone', () => {
    expect(JSON.parse(pruneIdbState(state, pid => pid === 222)!)).toEqual([{ udid: 'B', host: 'localhost', port: 2, pid: 222 }])
  })
  it('leaves a state with live entries, an empty list and unreadable text alone', () => {
    expect(pruneIdbState(state, () => true)).toBeNull()
    expect(pruneIdbState('[]', () => false)).toBeNull()
    expect(pruneIdbState('not json', () => false)).toBeNull()
  })
})
