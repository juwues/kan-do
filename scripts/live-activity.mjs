#!/usr/bin/env node
/**
 * Tauri's `beforeBundleCommand` (ADR 026): builds `KandoLiveActivity.appex`, the widget extension that draws the focus
 * timer's Live Activity, from `src-tauri/live-activity/`, and signs it. `bundle.macOS.files` copies the result into the app:
 *
 *   src-tauri/target/live-activity/PlugIns/KandoLiveActivity.appex   -> Contents/PlugIns
 *   src-tauri/target/live-activity/Metadata.appintents               -> Contents/Resources (the app runs the button intents)
 *
 * Both directories exist after every run and stay empty when there is nothing to build (no macOS 27.3 SDK, or a signing
 * certificate that only the bundler has): the app then finds no extension and shows its own pill window.
 *
 * Tauri signs no nested extension, so this does, with the identity of the app: `APPLE_SIGNING_IDENTITY`, else
 * `bundle.macOS.signingIdentity`. No other credential is read, and none is handed to a child.
 */
import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { atLeast, bundleFacts, INTENT_PROTOCOLS, plistFor, skipReason } from './live-activity/core.mjs'
import { neutralEnv } from './release/signing.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const tauriDir = join(root, 'src-tauri')
const source = join(tauriDir, 'live-activity')
const out = join(tauriDir, 'target/live-activity')
const appex = join(out, 'PlugIns/KandoLiveActivity.appex')
const metadata = join(out, 'Metadata.appintents')
const work = join(out, 'work')
const env = neutralEnv(process.env)

function run(command, args) {
  const { status, error } = spawnSync(command, args, { stdio: 'inherit', env })
  if (status !== 0) throw new Error(`${command} failed (${error?.message ?? `exit ${status}`})`)
}
function xcrun(...args) {
  const { status, stdout } = spawnSync('xcrun', args, { encoding: 'utf8', env })
  return status === 0 ? stdout.trim() : ''
}

function build(facts, sdk, sdkVersion) {
  const swiftc = xcrun('--find', 'swiftc')
  const target = `${facts.arch}-apple-macos27.3`
  const sources = ['Shared.swift', 'Widget.swift'].map(name => join(source, name))
  const executable = join(appex, 'Contents/MacOS/KandoLiveActivity')
  const constValues = join(work, 'KandoLiveActivity.swiftconstvalues')
  const protocols = join(work, 'protocols.json')
  mkdirSync(dirname(executable), { recursive: true })
  writeFileSync(protocols, JSON.stringify(INTENT_PROTOCOLS))

  // An extension has no main of its own: Foundation's `NSExtensionMain` starts it
  run(swiftc, [
    '-emit-executable', '-parse-as-library', '-application-extension', '-O', '-wmo', '-swift-version', '5',
    '-module-name', 'KandoLiveActivity', '-target', target, '-sdk', sdk,
    '-emit-const-values-path', constValues, '-Xfrontend', '-const-gather-protocols-file', '-Xfrontend', protocols,
    '-Xlinker', '-e', '-Xlinker', '_NSExtensionMain',
    ...sources, '-o', executable,
  ])

  // What Xcode does after compiling a target with App Intents: without the metadata a button does nothing
  const sourceList = join(work, 'sources.txt')
  const valuesList = join(work, 'const-values.txt')
  writeFileSync(sourceList, `${sources.join('\n')}\n`)
  writeFileSync(valuesList, `${constValues}\n`)
  const resources = join(appex, 'Contents/Resources')
  mkdirSync(resources, { recursive: true })
  run('xcrun', [
    'appintentsmetadataprocessor', '--output', resources, '--toolchain-dir', resolve(dirname(swiftc), '../..'),
    '--module-name', 'KandoLiveActivity', '--sdk-root', sdk, '--xcode-version', xcrun('xcodebuild', '-version').split(' ').at(-1),
    '--platform-family', 'macOS', '--deployment-target', '27.3', '--bundle-identifier', `${facts.identifier}.live-activity`,
    '--target-triple', target, '--binary-file', executable, '--source-file-list', sourceList,
    '--swift-const-vals-list', valuesList, '--force', '--compile-time-extraction', '--deployment-aware-processing',
  ])
  // The same module name in app and extension makes the intents' type names in it valid for both
  run('cp', ['-R', `${join(resources, 'Metadata.appintents')}/.`, metadata])

  writeFileSync(join(appex, 'Contents/Info.plist'), plistFor(readFileSync(join(source, 'Info.plist'), 'utf8'), facts))
  const adHoc = facts.identity === '-'
  run('codesign', ['--force', '--sign', facts.identity, '--options', 'runtime', ...(adHoc ? [] : ['--timestamp']), '--entitlements', join(source, 'entitlements.plist'), appex])
  run('codesign', ['--verify', '--strict', appex])
  console.log(`Live Activity: built with the macOS ${sdkVersion} SDK, ${adHoc ? 'ad-hoc signed' : `signed by ${facts.identity}`}`)
}

rmSync(out, { recursive: true, force: true })
for (const dir of [dirname(appex), metadata, work]) mkdirSync(dir, { recursive: true })

const facts = bundleFacts(JSON.parse(readFileSync(join(tauriDir, 'tauri.conf.json'), 'utf8')), process.env)
const sdkVersion = process.platform === 'darwin' ? xcrun('--sdk', 'macosx', '--show-sdk-version') : ''
const skip = skipReason({ platform: process.platform, sdkOk: atLeast(sdkVersion, [27, 3]), sdkVersion, env: process.env })
if (skip) console.warn(`Live Activity: not built, ${skip}. This app shows the floating focus timer instead.`)
else build(facts, xcrun('--sdk', 'macosx', '--show-sdk-path'), sdkVersion)
