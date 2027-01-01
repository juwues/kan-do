#!/usr/bin/env node
/**
 * The store build on a GitHub Mac (ADR 027, docs/app-store.md "From GitHub"), called by `.github/workflows/app-store.yml`:
 *
 *   archive mac|ios   builds the app without any certificate and packs `store-archive/<platform>.tar`. Needs STORE_BUILD
 *   export  mac|ios   signs that archive for the store and checks the result; uploads nothing
 *   upload  mac|ios   the same, then hands it to App Store Connect
 *
 * `archive` runs npm and cargo code and never sees a secret; `export` and `upload` run on another machine, need only Node and
 * Xcode, and get ASC_KEY, ASC_KEY_ID, ASC_ISSUER_ID and APPLE_TEAM_ID. Nothing here uses a certificate of its own.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { AppStoreError, buildNumber, bundleProblems, entitlementsFor } from './app-store/core.mjs'
import { archiveInfo, exportOptions, iosProblems, keyFrom, parseArgs, plistXml, publicLog } from './app-store/github.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const tauriDir = join(root, 'src-tauri')
const store = join(root, 'store-archive')
const json = path => JSON.parse(readFileSync(path, 'utf8'))
const capture = (command, args) => execFileSync(command, args, { encoding: 'utf8', maxBuffer: 1 << 28 })
const plist = path => JSON.parse(capture('plutil', ['-convert', 'json', '-o', '-', path]))
const storeConfig = json(join(tauriDir, 'app-store/tauri.conf.json'))
const version = json(join(tauriDir, 'tauri.conf.json')).version

function run(command, args, env = process.env) {
  console.log(`$ ${[command, ...args].join(' ')}`)
  const { status } = spawnSync(command, args, { cwd: root, stdio: 'inherit', env })
  if (status !== 0) throw new AppStoreError(`${command} failed (exit ${status})`)
}

function report(line) {
  console.log(line)
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n`)
}

function refuse(problems, what) {
  if (problems.length > 0) throw new AppStoreError(`${what} is not ready for the store:\n- ${problems.join('\n- ')}`)
}

function archiveMac(build, archive) {
  run('node', ['scripts/app-store.mjs', '--local', '--build', build])
  const name = storeConfig.productName
  const app = join(tauriDir, 'target/release/bundle/macos', `${name}.app`)
  mkdirSync(join(archive, 'Products/Applications'), { recursive: true })
  run('ditto', [app, join(archive, 'Products/Applications', `${name}.app`)])
  writeFileSync(join(archive, 'Info.plist'), plistXml(archiveInfo({ name, info: plist(join(app, 'Contents/Info.plist')) })))
}

function archiveIos(build, archive) {
  // Without a signature: Xcode would make a new development certificate on every fresh runner. The export signs
  const config = JSON.stringify({ bundle: { iOS: { bundleVersion: build } } })
  run('bash', ['-c', '. scripts/ios-env.sh && exec cargo tauri ios build --target aarch64 --archive-only --no-sign --ci --config "$1"', 'ios', config])
  run('ditto', [join(tauriDir, 'gen/apple/build/app_iOS.xcarchive'), archive])
  const app = appIn(archive)
  refuse(iosProblems({
    info: plist(join(app, 'Info.plist')),
    bundleId: json(join(tauriDir, 'tauri.ios.conf.json')).identifier,
    version,
    build,
    privacyManifest: existsSync(join(app, 'PrivacyInfo.xcprivacy')),
  }), 'the iOS app')
}

function appIn(archive) {
  const folder = join(archive, 'Products/Applications')
  const apps = readdirSync(folder).filter(name => name.endsWith('.app'))
  if (apps.length !== 1) throw new AppStoreError(`expected one app in the archive, found ${apps.length}`)
  return join(folder, apps[0])
}

function makeArchive(platform) {
  if (!process.env.STORE_BUILD) throw new AppStoreError('STORE_BUILD (the build number) is missing')
  const build = buildNumber(process.env.STORE_BUILD)
  const archive = join(store, `${platform}.xcarchive`)
  rmSync(store, { recursive: true, force: true })
  mkdirSync(store, { recursive: true })
  if (platform === 'mac') archiveMac(build, archive)
  else archiveIos(build, archive)
  // An artifact is a zip without file modes: the tar keeps the executable bit
  run('tar', ['-cf', join(store, `${platform}.tar`), '-C', store, `${platform}.xcarchive`])
  report(`Archive for ${platform}: ${version} (${build}), ${capture('xcodebuild', ['-version']).split('\n')[0]}`)
}

/** Signs the archive through Apple. The full log stays on the runner, the public one gets the lines that matter. */
function exportArchive({ archive, key, keyFile, work, destination }) {
  const options = join(work, `options-${destination}.plist`)
  const out = join(work, destination)
  writeFileSync(options, plistXml(exportOptions({ team: key.team, destination })))
  const env = { ...process.env }
  delete env.ASC_KEY
  const { status, stdout, stderr } = spawnSync('xcodebuild', [
    '-exportArchive', '-archivePath', archive, '-exportPath', out, '-exportOptionsPlist', options, '-allowProvisioningUpdates',
    '-authenticationKeyPath', keyFile, '-authenticationKeyID', key.id, '-authenticationKeyIssuerID', key.issuer,
  ], { encoding: 'utf8', maxBuffer: 1 << 28, env })
  for (const line of publicLog(`${stdout}\n${stderr}`)) console.log(line)
  if (status !== 0) throw new AppStoreError(destination === 'upload' ? 'the upload failed' : 'signing failed')
  return out
}

/** The entitlements could get lost between an unsigned archive and Apple's signature: iCloud would then fail only at the user. */
function checkMac(out, work, build) {
  const pkg = readdirSync(out).find(name => name.endsWith('.pkg'))
  if (!pkg) throw new AppStoreError('the export made no .pkg')
  const expanded = join(work, 'pkg')
  capture('pkgutil', ['--expand-full', join(out, pkg), expanded])
  const app = capture('find', [expanded, '-name', `${storeConfig.productName}.app`, '-maxdepth', '4']).trim().split('\n')[0]
  if (!app) throw new AppStoreError('the .pkg holds no app')
  refuse(bundleProblems({
    entitlements: capture('codesign', ['-d', '--entitlements', '-', '--xml', app]),
    binary: readFileSync(join(app, 'Contents/MacOS', readdirSync(join(app, 'Contents/MacOS'))[0])),
    info: plist(join(app, 'Contents/Info.plist')),
    quarantined: false,
    local: false,
    bundleId: storeConfig.identifier,
    build,
  }), 'the signed Mac app')
}

function signAndSend(platform, upload) {
  const key = keyFrom(process.env)
  const work = mkdtempSync(join(tmpdir(), 'kando-store-'))
  try {
    run('tar', ['-xf', join(store, `${platform}.tar`), '-C', work])
    const archive = join(work, `${platform}.xcarchive`)
    const app = appIn(archive)
    const build = plist(join(app, platform === 'mac' ? 'Contents/Info.plist' : 'Info.plist')).CFBundleVersion
    if (platform === 'mac') {
      // Xcode takes the entitlements to ask for from the signature it replaces, so they go into an ad-hoc one first
      const entitlements = join(work, 'entitlements.plist')
      writeFileSync(entitlements, entitlementsFor(readFileSync(join(tauriDir, 'app-store/entitlements.plist'), 'utf8'), { team: key.team, bundleId: storeConfig.identifier, local: false }))
      run('codesign', ['--force', '--sign', '-', '--options', 'runtime', '--entitlements', entitlements, app])
    }
    const keyFile = join(work, 'key.p8')
    writeFileSync(keyFile, key.pem, { mode: 0o600 })
    const signed = exportArchive({ archive, key, keyFile, work, destination: 'export' })
    if (platform === 'mac') checkMac(signed, work, build)
    else if (!readdirSync(signed).some(name => name.endsWith('.ipa'))) throw new AppStoreError('the export made no .ipa')
    if (upload) exportArchive({ archive, key, keyFile, work, destination: 'upload' })
    report(upload
      ? `Uploaded for ${platform}: ${version} (${build}). Apple processes it now, then it appears in TestFlight.`
      : `Signed for ${platform}: ${version} (${build}), not uploaded.`)
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

try {
  const { command, platform } = parseArgs(process.argv.slice(2))
  if (process.platform !== 'darwin') throw new AppStoreError('the store build needs a Mac')
  if (command === 'archive') makeArchive(platform)
  else signAndSend(platform, command === 'upload')
} catch (error) {
  if (!(error instanceof AppStoreError)) throw error
  for (const line of error.message.split('\n')) console.error(`::error::${line}`)
  process.exit(1)
}
