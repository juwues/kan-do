// @vitest-environment node
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  adbFailure, ANDROID_ACTIVITY, ANDROID_PATCHES, allowListHelp, apkPackage, assertSafeCommand, buildEnv, checkArtefactId, DAILY_ID, deployOnce, DEV_ID, DEV_NAME,
  deviceCommands, IOS_PATCHES, notification, parseAdbDevices, parseAllowList, parseArgs, parseDevicectl, patchAndroidStrings, patchDisplayName,
  firstErrorLine, FROZEN_HINT, IOS_BUILD, isDisabled, patchGradle, patchPbxproj, patchProjectYml, paths, readPending, resolveRef, selectTargets, teamFromDefaults, work, workerArgs,
} from '../../scripts/devices-deploy/core.mjs'

const HOME = '/Users/tester'
const P = paths(HOME)
const SHA = 'c'.repeat(40)

// Real shapes (2026-12-16), ids made up
const DEVICECTL = `Name                    Hostname   Identifier                                    State                Model                              Reality
---------------------   --------   -------------------------------------------   ------------------   --------------------------------   ---------
iPad Pro 11-inch (M5)              1FC980BF-C703-4F09-A11C-BCCC4D9EB2ED (UDID)   shutdown             iPad Pro 11-inch (M5) (iPad17,2)   simulated
iPhone 17                          8CED147F-4A03-44CF-9A69-F3BAA15B675F (UDID)   shutdown             iPhone 17 (iPhone18,3)             simulated
iPhone von B                       00008110-0000000000000002 (UDID)              unavailable          iPhone14,6
iPhone von A                       00008110-0000000000000001 (UDID)              available (paired)   iPhone 13 mini (iPhone14,4)        physical
iPad von A              ipad.local 00008112-0000000000000003 (UDID)              connected (no DDI)   iPad Air (iPad13,16)               physical
Watch von A                        00008301-0000000000000004 (UDID)              available (paired)   Apple Watch Series 9 (Watch7,1)    physical
`
const ADB = `* daemon not running; starting now at tcp:5037
* daemon started successfully
List of devices attached
BOOX1234               device usb:1-1 product:Go103 model:Go_10_3 device:Go103 transport_id:1
emulator-5554          device product:sdk_gphone64_arm64 model:sdk_gphone64_arm64 device:emu64a transport_id:2
UNAUTH99               unauthorized usb:1-2 transport_id:3
`

describe('parseArgs and resolveRef', () => {
  it('defaults to a detached deploy of main on both platforms, install only', () => {
    expect(parseArgs([])).toEqual({ foreground: false, dryRun: false, worker: false, launch: false, ref: 'main', platforms: ['android', 'ios'] })
  })

  it('reads every flag in both spellings', () => {
    expect(parseArgs(['--ref', '1308', '--platform', 'ios', '--launch', '--foreground'])).toMatchObject({ ref: '1308', platforms: ['ios'], launch: true, foreground: true })
    expect(parseArgs(['--ref=abc1234', '--platform=android', '--dry-run'])).toMatchObject({ ref: 'abc1234', platforms: ['android'], dryRun: true })
  })

  it('refuses unknown flags, a missing value, an unknown platform and a ref it cannot build', () => {
    expect(() => parseArgs(['--uninstall'])).toThrow(/unknown argument/)
    expect(() => parseArgs(['--ref'])).toThrow(/needs a value/)
    expect(() => parseArgs(['--ref', '--launch'])).toThrow(/needs a value/)
    expect(() => parseArgs(['--platform', 'windows'])).toThrow(/android or ios/)
    expect(() => parseArgs(['--ref', 'feature/x'])).toThrow(/use main, a PR number/)
    expect(() => parseArgs(['--ref', 'origin/../x'])).toThrow(/use main/)
  })

  it('maps main, a PR, a sha and origin/<branch>; a PR head goes into its own ref namespace, never a branch', () => {
    expect(resolveRef('main')).toEqual({ label: 'main', fetch: ['fetch', 'origin', 'main'], rev: 'origin/main' })
    expect(resolveRef('#1306')).toEqual({ label: 'PR #1306', fetch: ['fetch', 'origin', '+refs/pull/1306/head:refs/kan-do-devices/pr-1306'], rev: 'refs/kan-do-devices/pr-1306' })
    expect(resolveRef('abc1234')).toEqual({ label: 'abc1234', fetch: null, rev: 'abc1234' })
    expect(resolveRef('origin/next')).toEqual({ label: 'origin/next', fetch: ['fetch', 'origin', 'next'], rev: 'origin/next' })
  })

  it('hands the worker the same request', () => {
    expect(workerArgs(parseArgs([]))).toEqual(['--worker', '--ref', 'main'])
    expect(workerArgs(parseArgs(['--ref', '12', '--platform', 'ios', '--launch']))).toEqual(['--worker', '--ref', '12', '--platform', 'ios', '--launch'])
  })
})

describe('device lists and the allow-list', () => {
  it('reads every real iPhone and iPad from devicectl, ready only when connected or available; no simulator, no watch', () => {
    expect(parseDevicectl(DEVICECTL)).toEqual([
      { platform: 'ios', id: '00008110-0000000000000002', name: 'iPhone von B', ready: false, state: 'unavailable', model: 'iPhone14,6' },
      { platform: 'ios', id: '00008110-0000000000000001', name: 'iPhone von A', ready: true, state: 'available (paired)', model: 'iPhone 13 mini (iPhone14,4)' },
      { platform: 'ios', id: '00008112-0000000000000003', name: 'iPad von A', ready: true, state: 'connected (no DDI)', model: 'iPad Air (iPad13,16)' },
    ])
    expect(parseDevicectl('')).toEqual([])
    expect(parseDevicectl('No devices found.')).toEqual([])
  })

  it('reads adb devices with their state and model', () => {
    expect(parseAdbDevices(ADB)).toEqual([
      { platform: 'android', id: 'BOOX1234', name: 'Go 10 3', ready: true, state: 'device' },
      { platform: 'android', id: 'emulator-5554', name: 'sdk gphone64 arm64', ready: true, state: 'device' },
      { platform: 'android', id: 'UNAUTH99', name: 'UNAUTH99', ready: false, state: 'unauthorized' },
    ])
  })

  it('takes the first word of each allow-list line; a missing file is null', () => {
    expect(parseAllowList(null)).toBeNull()
    expect([...parseAllowList('# mine\nBOOX1234  # the Boox\n\n  00008110-0000000000000001 iPhone\n')!]).toEqual(['BOOX1234', '00008110-0000000000000001'])
    expect(parseAllowList('')!.size).toBe(0)
  })

  it('targets only allow-listed, ready devices and names every other one with a reason', () => {
    const devices = [...parseAdbDevices(ADB), ...parseDevicectl(DEVICECTL)]
    const { targets, skipped } = selectTargets(devices, new Set(['BOOX1234', 'UNAUTH99', '00008110-0000000000000001', '00008110-0000000000000002']))
    expect(targets.map(d => d.id)).toEqual(['BOOX1234', '00008110-0000000000000001'])
    expect(skipped.map(s => `${s.device.id}: ${s.reason}`)).toEqual([
      'emulator-5554: not allow-listed',
      'UNAUTH99: state unauthorized',
      '00008110-0000000000000002: state unavailable',
      '00008112-0000000000000003: not allow-listed',
    ])
  })

  it('without an allow-list lists what it found and how to add it', () => {
    const text = allowListHelp(P.allowList, parseAdbDevices(ADB).slice(0, 1))
    expect(text).toContain(`No allow-list at ${HOME}/.config/kan-do/devices: nothing installed.`)
    expect(text).toContain('  BOOX1234  # Go 10 3, android, device')
  })
})

describe('patches on the real committed files', () => {
  const real = (file: string) => readFileSync(file, 'utf8')

  it('Android: only applicationId becomes the dev id; the namespace stays (JNI glue)', () => {
    const out = patchGradle(real('src-tauri/gen/android/app/build.gradle.kts'))
    expect(out).toContain(`applicationId = "${DEV_ID}"`)
    expect(out).toContain(`namespace = "${DAILY_ID}"`)
    expect(out.match(/applicationId = /g)).toHaveLength(1)
  })

  it('Android: the launcher name and the activity title are Kan-do Dev', () => {
    const out = patchAndroidStrings(real('src-tauri/gen/android/app/src/main/res/values/strings.xml'))
    expect(out).toContain(`<string name="app_name">${DEV_NAME}</string>`)
    expect(out).toContain(`<string name="main_activity_title">${DEV_NAME}</string>`)
  })

  it('iOS: both build configurations, project.yml and both Info.plists', () => {
    const pbx = patchPbxproj(real('src-tauri/gen/apple/app.xcodeproj/project.pbxproj'))
    expect(pbx.match(new RegExp(`PRODUCT_BUNDLE_IDENTIFIER = ${DEV_ID.replace(/\./g, '\\.')};`, 'g'))).toHaveLength(2)
    expect(pbx).not.toMatch(/PRODUCT_BUNDLE_IDENTIFIER = io\.github\.jaylouiz\.kando;/)
    expect(patchProjectYml(real('src-tauri/gen/apple/project.yml'))).toContain(`PRODUCT_BUNDLE_IDENTIFIER: ${DEV_ID}`)
    for (const file of ['src-tauri/gen/apple/app_iOS/Info.plist', 'src-tauri/Info.ios.plist']) {
      expect(patchDisplayName(real(file))).toMatch(new RegExp(`<key>CFBundleDisplayName</key>\\s*<string>${DEV_NAME}</string>`))
    }
  })

  it('every patch file exists and patches cleanly (a moved file fails here first)', () => {
    for (const { file, patch } of [...ANDROID_PATCHES, ...IOS_PATCHES]) expect(() => patch(real(file), file)).not.toThrow()
  })

  it('a project without the expected line stops with the file named, never a build under the daily id', () => {
    expect(() => patchGradle('applicationId = "other.id"', 'build.gradle.kts')).toThrow(/build\.gradle\.kts: the expected line/)
    expect(() => patchPbxproj('PRODUCT_BUNDLE_IDENTIFIER = io.github.jaylouiz.kando;', 'project.pbxproj')).toThrow(/project\.pbxproj/)
    expect(() => patchAndroidStrings('<string name="app_name">x</string>', 'strings.xml')).toThrow(/strings\.xml/)
    expect(() => patchDisplayName('<plist/>', 'Info.plist')).toThrow(/Info\.plist/)
    // already patched (a re-run on a dirty worktree) is a missing line too: the worktree is reset before every patch
    expect(() => patchGradle(`applicationId = "${DEV_ID}"`)).toThrow(/expected line/)
  })
})

describe('the id guard and the device commands', () => {
  it('accepts only the dev id on the built artefact', () => {
    expect(() => checkArtefactId(DEV_ID, 'APK')).not.toThrow()
    for (const id of [DAILY_ID, '', undefined, 'io.github.jaylouiz.kando.dev2']) expect(() => checkArtefactId(id, 'APK')).toThrow(/nothing installed/)
  })

  it('reads the package from aapt2 badging', () => {
    expect(apkPackage(`package: name='${DEV_ID}' versionCode='1' versionName='0.28.0'\nsdkVersion:'24'`)).toBe(DEV_ID)
    expect(apkPackage('garbage')).toBe('')
  })

  it('installs only, launches only with --launch, and only the dev id', () => {
    const boox = { platform: 'android', id: 'BOOX1234', name: 'Boox', ready: true, state: 'device' } as const
    const phone = { platform: 'ios', id: 'UDID-1', name: 'iPhone', ready: true, state: 'available', model: 'iPhone' } as const
    expect(deviceCommands(boox, '/a.apk', { adb: '/sdk/adb' })).toEqual([
      { cmd: '/sdk/adb', args: ['-s', 'BOOX1234', 'install', '-r', '/a.apk'] },
      { cmd: '/sdk/adb', args: ['-s', 'BOOX1234', 'shell', 'dumpsys', 'package', DEV_ID], state: true },
    ])
    expect(deviceCommands(boox, '/a.apk', { launch: true }).filter(c => 'launch' in c)).toEqual([{ cmd: 'adb', args: ['-s', 'BOOX1234', 'shell', 'am', 'start', '-W', '-n', ANDROID_ACTIVITY], launch: true }])
    expect(deviceCommands(phone, '/x/kan-do.app')).toEqual([{ cmd: 'xcrun', args: ['devicectl', 'device', 'install', 'app', '--device', 'UDID-1', '/x/kan-do.app'] }])
    const all = [...deviceCommands(boox, '/a.apk', { launch: true }), ...deviceCommands(phone, '/x/kan-do.app', { launch: true })]
    expect(all).toHaveLength(5)
    for (const c of all) {
      const words = [c.cmd, ...c.args]
      expect(words).not.toContain(DAILY_ID)
      expect(words.join(' ')).not.toMatch(/\buninstall\b|\bclear\b|\bpm\b|run-as|\brm\b/)
    }
    expect(all.filter(c => c.args.some(a => a === DEV_ID || a === ANDROID_ACTIVITY))).toHaveLength(3)
    expect(ANDROID_ACTIVITY).toBe(`${DEV_ID}/${DAILY_ID}.MainActivity`)
  })

  it('refuses any command that is not an install or a dev launch', () => {
    const refused = [
      { cmd: 'adb', args: ['-s', 'X', 'uninstall', DEV_ID] },
      { cmd: 'adb', args: ['-s', 'X', 'shell', 'pm', 'clear', DEV_ID] },
      { cmd: 'adb', args: ['-s', 'X', 'shell', 'monkey', '-p', DEV_ID, '1'] },
      { cmd: 'adb', args: ['-s', 'X', 'shell', 'am', 'start', '-W', '-n', `${DAILY_ID}/${DAILY_ID}.MainActivity`] },
      { cmd: 'adb', args: ['-s', 'X', 'shell', 'dumpsys', 'package', DAILY_ID] },
      { cmd: 'adb', args: ['-s', 'X', 'shell', 'am', 'force-stop', DEV_ID] },
      { cmd: 'adb', args: ['install', '-r', '/a.apk'] },
      { cmd: 'xcrun', args: ['devicectl', 'device', 'install', 'app', '--device', 'U', '/a.app', '--extra'] },
      { cmd: 'adb', args: ['-s', 'X', 'install', '-r', `/tmp/${DAILY_ID}`] },
      { cmd: 'xcrun', args: ['devicectl', 'device', 'uninstall', 'app', '--device', 'U', DEV_ID] },
      { cmd: 'xcrun', args: ['devicectl', 'device', 'process', 'launch', '--device', 'U', DAILY_ID] },
      { cmd: 'adb', args: ['-s', 'X', 'shell', 'rm', '-rf', '/sdcard/Kan-do'] },
    ]
    for (const c of refused) expect(() => assertSafeCommand(c), c.args.join(' ')).toThrow(/refused/)
  })
})

describe('device output and the iOS build', () => {
  it('reads an adb shell failure from its output and a disabled package from dumpsys', () => {
    expect(adbFailure('Starting: Intent\nError: Activity class {x} does not exist.')).toBe('Error: Activity class {x} does not exist.')
    expect(adbFailure('Performing Streamed Install\nSuccess')).toBeNull()
    expect(adbFailure('Failure [INSTALL_FAILED_UPDATE_INCOMPATIBLE: …]')).toBe('Failure [INSTALL_FAILED_UPDATE_INCOMPATIBLE: …]')
    // real line from the Boox after Onyx froze the dev app (2026-12-16)
    expect(isDisabled('    User 0: ceDataInode=450565 installed=true hidden=false suspended=false distractionFlags=0 stopped=false notLaunched=false enabled=3 instant=false virtual=false')).toBe(true)
    expect(isDisabled('    User 0: ceDataInode=1 installed=true enabled=0 instant=false')).toBe(false)
    expect(isDisabled('')).toBe(false)
  })

  it('gives the iOS build the dev identifier as a config overlay (Tauri rewrites the pbxproj from it)', () => {
    const at = IOS_BUILD.indexOf('--config')
    expect(JSON.parse(IOS_BUILD[at + 1] ?? '')).toEqual({ identifier: DEV_ID })
    expect(IOS_BUILD).toEqual(expect.arrayContaining(['--export-method', 'debugging', '--target', 'aarch64']))
  })
})

describe('firstErrorLine', () => {
  it('names the one-time fix for a known cause (real xcodebuild output, 2026-12-16)', () => {
    const out = "/x/app.xcodeproj: error: No Accounts: Add a new account in Accounts settings. (in target 'app_iOS' from project 'app')\n** BUILD FAILED **"
    expect(firstErrorLine(out)).toMatch(/sign in once \(Xcode > Settings > Accounts/)
  })

  it('else takes the first error line, else the last line', () => {
    expect(firstErrorLine('ok\nERROR: The device is locked.\nmore')).toBe('ERROR: The device is locked.')
    expect(firstErrorLine('a\nb')).toBe('b')
    expect(firstErrorLine('')).toBe('unknown error')
  })
})

describe('build environment and team', () => {
  it('drops credentials, sets the Next flag and the cache target, and adds the team id only for iOS', () => {
    const env = buildEnv({ PATH: '/bin', APPLE_ID: 'x', APPLE_DEVELOPMENT_TEAM: 'ABCDE12345', GH_TOKEN: 't', TAURI_SIGNING_PRIVATE_KEY: 'k' }, '/c/target')
    expect(env).toEqual({ PATH: '/bin', KANDO_NEXT: '1', CARGO_TARGET_DIR: '/c/target' })
    expect(buildEnv({ PATH: '/bin' }, '/t', 'ABCDE12345').APPLE_DEVELOPMENT_TEAM).toBe('ABCDE12345')
  })

  it('takes the Personal Team from Xcode\'s defaults', () => {
    const text = `{
    "UUID-1" =     (
                {
            isFreeProvisioningTeam = 0;
            teamID = PAID000001;
            teamType = "Company";
        },
                {
            isFreeProvisioningTeam = 1;
            teamID = FREE000002;
            teamName = "Someone (Personal Team)";
        }
    );
}`
    expect(teamFromDefaults(text)).toBe('FREE000002')
    expect(teamFromDefaults('')).toBeNull()
  })
})

/** A fake world: git, devices and builds answer from tables; every call is recorded. */
function fakeDeps({ allow = 'BOOX1234\n00008110-0000000000000001\n', adb = ADB, devicectl = DEVICECTL, apkId = DEV_ID, appId = DEV_ID, failInstall = '', busy = [] as string[], frozen = false, launchOut = 'Starting: Intent { cmp=x }\nStatus: ok' } = {}) {
  const files = new Map<string, string>([
    [P.allowList, allow],
    ...[...ANDROID_PATCHES, ...IOS_PATCHES].map(({ file }) => [`${P.worktree}/${file}`, readFileSync(file, 'utf8')] as [string, string]),
    [`${P.worktree}/package.json`, '{"packageManager":"npm@11.19.0"}'],
    [`${P.worktree}/package-lock.json`, '{}'],
    [`${P.worktree}/src-tauri/icons/next/icon.png`, 'png'],
  ])
  if (allow === null) files.delete(P.allowList)
  const calls: string[] = []
  const logs: string[] = []
  const notes: string[] = []
  const busyQueue = [...busy]
  const deps = {
    home: HOME,
    repo: '/repo',
    env: { PATH: '/bin', GH_TOKEN: 'secret' },
    pid: 42,
    adb: '/sdk/adb',
    aapt2: '/sdk/aapt2',
    cargo: '/cargo',
    npx: 'npx',
    exists: (path: string) => files.has(path) || path === P.worktree,
    read: (path: string) => files.get(path) ?? null,
    write: (path: string, text: string) => { files.set(path, text) },
    createExclusive: (path: string, text: string) => (files.has(path) ? false : (files.set(path, text), true)),
    mkdir: () => {},
    remove: (path: string) => { files.delete(path) },
    rename: (a: string, b: string) => { files.set(b, files.get(a)!); files.delete(a) },
    copyDir: (from: string, to: string) => { calls.push(`copy ${from} -> ${to}`) },
    isAlive: () => false,
    otherBuildRunning: async () => busyQueue.shift() ?? null,
    sleep: async () => {},
    log: (line: string) => { logs.push(line) },
    notify: async (title: string, message: string) => { notes.push(`${title}: ${message}`) },
    run: async (cmd: string, args: string[], opts: { env: Record<string, string> }) => {
      const line = [cmd, ...args].join(' ')
      calls.push(line)
      if (opts.env.GH_TOKEN && cmd !== 'git' && cmd !== '/sdk/adb' && cmd !== 'xcrun' && cmd !== 'defaults') throw new Error(`build child got a token: ${line}`)
      if (cmd === 'git' && args[0] === 'rev-parse') return `${SHA}\n`
      // `checkout --force` puts the committed files back (the patches of the last deploy go)
      if (cmd === 'git' && args[0] === 'checkout') for (const { file } of [...ANDROID_PATCHES, ...IOS_PATCHES]) files.set(`${P.worktree}/${file}`, readFileSync(file, 'utf8'))
      if (cmd === '/sdk/adb' && args[0] === 'devices') return adb
      if (cmd === 'xcrun' && args[1] === 'list') return devicectl
      if (cmd === 'defaults') return '{ isFreeProvisioningTeam = 1; teamID = FREE000002; }'
      if (cmd === 'nice' && args.includes('scripts/android-build.sh')) return `APK: ${P.worktree}/app-universal-release.apk (20M)\n`
      if (cmd === '/sdk/aapt2') return `package: name='${apkId}' versionCode='1'\n`
      if (cmd === 'plutil') return `${appId}\n`
      if (cmd === '/sdk/adb' && args.includes('dumpsys')) return `Packages:\n    User 0: ceDataInode=1 installed=true hidden=false stopped=false enabled=${frozen ? 3 : 0} instant=false\n`
      if (cmd === '/sdk/adb' && args.includes('am')) return launchOut
      if (failInstall && line.includes('install') && line.includes(failInstall)) throw Object.assign(new Error('install failed'), { output: 'ERROR: The device is locked.' })
      return ''
    },
  }
  return { deps, files, calls, logs, notes }
}

const opts = (extra = {}) => ({ ...parseArgs([]), foreground: true, ...extra })

describe('deployOnce', () => {
  it('patches, builds and installs on the allow-listed Boox and iPhone; skips the rest with a reason', async () => {
    const { deps, files, calls, logs } = fakeDeps()
    const out = await deployOnce(opts(), deps)
    expect(out).toMatchObject({ installed: 2, failed: 0 })
    expect(files.get(`${P.worktree}/src-tauri/gen/android/app/build.gradle.kts`)).toContain(`applicationId = "${DEV_ID}"`)
    expect(files.get(`${P.worktree}/src-tauri/gen/apple/app.xcodeproj/project.pbxproj`)).toContain(`PRODUCT_BUNDLE_IDENTIFIER = ${DEV_ID};`)
    expect(calls).toContain(`/sdk/adb -s BOOX1234 install -r ${P.worktree}/app-universal-release.apk`)
    expect(calls).toContain(`xcrun devicectl device install app --device 00008110-0000000000000001 ${P.payload}/Payload/kan-do.app`)
    expect(calls.some(c => c.includes('launch') || c.includes('am start'))).toBe(false)
    expect(logs).toContain('sdk gphone64 arm64 (emulator-5554) android: skipped (not allow-listed)')
    expect(logs).toContain(`Go 10 3 (BOOX1234) android: installed ${SHA.slice(0, 12)}`)
    // patch before build, id check before install
    const at = (needle: string) => calls.findIndex(c => c.includes(needle))
    expect(at('scripts/android-build.sh')).toBeLessThan(at('/sdk/aapt2'))
    expect(at('/sdk/aapt2')).toBeLessThan(at('-s BOOX1234 install'))
    expect(at('plutil')).toBeLessThan(at('devicectl device install'))
    // never a device command with the daily id, an uninstall or a clear
    for (const c of calls.filter(c => c.startsWith('/sdk/adb') || c.startsWith('xcrun devicectl device'))) {
      expect(c.split(' ')).not.toContain(DAILY_ID)
      expect(c).not.toMatch(/uninstall|clear/)
    }
  })

  it('launches the dev app only with --launch', async () => {
    const { deps, calls } = fakeDeps()
    await deployOnce(opts({ launch: true }), deps)
    expect(calls).toContain(`/sdk/adb -s BOOX1234 shell am start -W -n ${ANDROID_ACTIVITY}`)
    expect(calls).toContain(`xcrun devicectl device process launch --device 00008110-0000000000000001 ${DEV_ID}`)
  })

  it('a launch that fails on the device (adb shell exits 0) is named next to the install, never "launched"', async () => {
    const { deps, logs } = fakeDeps({ launchOut: 'Starting: Intent { cmp=x }\nError type 3\nError: Activity class {x} does not exist.' })
    const out = await deployOnce(opts({ launch: true, platforms: ['android'] }), deps)
    expect(out).toMatchObject({ installed: 1, failed: 0 })
    expect(logs).toContain(`Go 10 3 (BOOX1234) android: installed ${SHA.slice(0, 12)}, launch failed (Error type 3)`)
  })

  it('a locked iPhone gets the install and a launch hint (real devicectl output, 2026-12-16)', async () => {
    const { deps, logs, calls } = fakeDeps({ allow: '00008110-0000000000000001\n' })
    const locked = {
      ...deps,
      run: async (cmd: string, args: string[], o: { env: Record<string, string> }) => {
        if (cmd === 'xcrun' && args.includes('launch')) {
          calls.push([cmd, ...args].join(' '))
          throw Object.assign(new Error('xcrun devicectl exited with 1'), { output: 'ERROR: The application failed to launch. (com.apple.dt.CoreDeviceError error 10002 (0x2712))\n  NSLocalizedFailureReason = Unable to launch io.github.jaylouiz.kando.dev because the device was not, or could not be, unlocked.' })
        }
        return deps.run(cmd, args, o)
      },
    }
    const out = await deployOnce(opts({ launch: true, platforms: ['ios'] }), locked)
    expect(out).toMatchObject({ installed: 1, failed: 0 })
    expect(logs).toContain(`iPhone von A (00008110-0000000000000001) ios: installed ${SHA.slice(0, 12)}, launch failed (the phone was locked: unlock it and open Kan-do Dev from the home screen (the install stands))`)
    expect(calls.filter(c => c.includes('process launch'))).toHaveLength(1)
  })

  it('names a dev app the Boox froze after the install', async () => {
    const { deps, logs } = fakeDeps({ frozen: true })
    await deployOnce(opts({ platforms: ['android'] }), deps)
    expect(logs).toContain(`Go 10 3 (BOOX1234) android: installed ${SHA.slice(0, 12)} (${FROZEN_HINT})`)
  })

  it('a built artefact with the daily id installs nothing on that platform', async () => {
    const { deps, calls, logs } = fakeDeps({ apkId: DAILY_ID })
    const out = await deployOnce(opts(), deps)
    expect(out).toMatchObject({ installed: 1, failed: 1 })
    expect(calls.some(c => c.includes('-s BOOX1234 install'))).toBe(false)
    expect(logs.find(l => l.includes('BOOX1234'))).toMatch(/failed \(.*has the id "io\.github\.jaylouiz\.kando", not/)
  })

  it('without an allow-list it lists the devices, builds nothing and installs nothing', async () => {
    const { deps, calls, logs } = fakeDeps({ allow: null as unknown as string })
    const out = await deployOnce(opts(), deps)
    expect(out).toMatchObject({ installed: 0, failed: 0 })
    expect(logs[0]).toMatch(/No allow-list/)
    expect(calls.some(c => c.startsWith('nice') || c.includes('install'))).toBe(false)
  })

  it('builds no platform without an allow-listed device present', async () => {
    const { deps, calls, logs } = fakeDeps({ allow: 'BOOX1234\n', devicectl: '' })
    await deployOnce(opts(), deps)
    expect(logs).toContain('ios: no allow-listed device present, not built')
    expect(calls.some(c => c.includes('ios build'))).toBe(false)
    expect(calls.some(c => c.includes('android-build.sh'))).toBe(true)
  })

  it('a failed install is reported and never retried with an uninstall', async () => {
    const { deps, calls, logs } = fakeDeps({ failInstall: '00008110-0000000000000001' })
    const out = await deployOnce(opts(), deps)
    expect(out).toMatchObject({ installed: 1, failed: 1 })
    expect(logs).toContain('iPhone von A (00008110-0000000000000001) ios: failed (ERROR: The device is locked.)')
    expect(calls.filter(c => c.includes('00008110-0000000000000001') && c.includes('install'))).toHaveLength(1)
  })

  it('waits while another xcodebuild or Gradle build runs before its own build', async () => {
    const { deps, calls, logs } = fakeDeps({ busy: ['xcodebuild', 'xcodebuild'] })
    await deployOnce(opts({ platforms: ['android'] }), deps)
    expect(logs).toContain('waiting: another xcodebuild build runs')
    expect(calls.some(c => c.includes('android-build.sh'))).toBe(true)
  })

  it('the dry run fetches and reads devices but checks out, patches, builds and installs nothing', async () => {
    const { deps, files, calls, logs } = fakeDeps()
    const before = files.get(`${P.worktree}/src-tauri/gen/android/app/build.gradle.kts`)
    const out = await deployOnce(opts({ dryRun: true }), deps)
    expect(out.dryRun).toBe(true)
    expect(files.get(`${P.worktree}/src-tauri/gen/android/app/build.gradle.kts`)).toBe(before)
    expect(calls.filter(c => !/^git (fetch|rev-parse)|devices -l|devicectl list|^defaults/.test(c))).toEqual([])
    expect(logs.some(l => l.startsWith('[dry-run] android: patch'))).toBe(true)
  })

  it('fetches a PR head into its own namespace and builds that commit', async () => {
    const { deps, calls } = fakeDeps()
    await deployOnce(opts({ ref: '1306', platforms: ['android'] }), deps)
    expect(calls[0]).toBe('git fetch origin +refs/pull/1306/head:refs/kan-do-devices/pr-1306')
    expect(calls).toContain(`git checkout --detach --force ${SHA}`)
  })
})

describe('work: one deploy at a time', () => {
  it('a call while a deploy runs leaves its request; the running deploy runs it next (latest wins)', async () => {
    const { deps, files, logs } = fakeDeps()
    files.set(P.lock, `999 ${Date.now()}`)
    const alive = { ...deps, isAlive: () => true }
    expect(await work(opts({ ref: '1306' }), alive)).toBe('queued')
    expect(readPending(files.get(P.pending)!)).toEqual({ ref: '1306', platforms: ['android', 'ios'], launch: false })
    expect(logs.at(-1)).toMatch(/deploys 1306 once more/)
  })

  it('runs the pending request after its own and frees the lock', async () => {
    const { deps, files, calls, logs } = fakeDeps()
    let first = true
    const withPending = {
      ...deps,
      run: async (cmd: string, args: string[], o: { env: Record<string, string> }) => {
        if (first && cmd === 'nice') {
          first = false
          files.set(P.pending, JSON.stringify({ ref: '77', platforms: ['android'], launch: false }))
        }
        return deps.run(cmd, args, o)
      },
    }
    expect(await work(opts({ platforms: ['android'] }), withPending)).toBe('done')
    expect(calls).toContain('git fetch origin +refs/pull/77/head:refs/kan-do-devices/pr-77')
    expect(logs.filter(l => l.startsWith('report: '))).toEqual(['report: 1 installed, 0 failed (main)', 'report: 1 installed, 0 failed (77)'])
    expect(files.has(P.lock)).toBe(false)
  })

  it('notifies the device count, or the first failure', async () => {
    expect(notification({ sha: SHA, installed: 2, failed: 0, lines: [] })).toEqual({ title: `${DEV_NAME} ccccccc`, message: 'on 2 device(s)' })
    expect(notification({ sha: SHA, installed: 0, failed: 1, lines: ['x (1) ios: failed (locked)'] }).title).toMatch(/1 device\(s\) failed/)
  })

  it('an unreadable pending request reads as a deploy of main', () => {
    expect(readPending(null)).toBeNull()
    expect(readPending('not json')).toEqual({ ref: 'main', platforms: ['android', 'ios'], launch: false })
    expect(readPending('{"ref":"feature/x"}')).toEqual({ ref: 'main', platforms: ['android', 'ios'], launch: false })
  })
})
