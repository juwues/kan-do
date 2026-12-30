#!/usr/bin/env node
/**
 * `npm run app-store` (ADR 025, docs/app-store.md): builds the Mac App Store variant of the desktop app, signs it for the
 * store, checks it and packs the `.pkg`. It uploads nothing: that is one drag into Apple's Transporter app.
 *
 *   npm run app-store -- --profile <file>   the real build (the user only: it uses the distribution certificates)
 *   npm run app-store -- --dry-run          checks certificates and settings, prints the steps, builds nothing
 *   npm run app-store -- --local [--debug]  an ad-hoc signed, sandboxed app to try on this Mac: no certificate, no iCloud
 *   --build <n>                             CFBundleVersion, default the UTC time (every upload needs a higher one)
 *
 * Environment: KANDO_STORE_PROFILE instead of --profile, KANDO_TEAM_ID when certificates of several teams are installed.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { AppStoreError, buildConfig, buildNumber, bundleProblems, entitlementsFor, parseArgs, parseIdentities, pickIdentities, profileProblems } from './app-store/core.mjs'
import { neutralEnv } from './release/signing.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const tauriDir = join(root, 'src-tauri')
const read = path => readFileSync(path, 'utf8')
const capture = (command, args, options = {}) => execFileSync(command, args, { encoding: 'utf8', maxBuffer: 1 << 28, ...options })
const plist = path => JSON.parse(capture('plutil', ['-convert', 'json', '-o', '-', path]))

function run(command, args, env) {
  console.log(`$ ${[command, ...args].join(' ')}`)
  const { status } = spawnSync(command, args, { cwd: root, stdio: 'inherit', env })
  if (status !== 0) throw new AppStoreError(`${command} failed (exit ${status})`)
}

/** The provisioning profile as an object. Dates and data have no JSON form, so only the keys the check needs are read. */
function decodeProfile(path) {
  const xml = capture('security', ['cms', '-D', '-i', path])
  const file = join(tmpdir(), `kando-profile-${process.pid}.plist`)
  writeFileSync(file, xml)
  const extract = (key, format) => {
    const { status, stdout } = spawnSync('plutil', ['-extract', key, format, '-o', '-', file], { encoding: 'utf8' })
    return status === 0 ? stdout.trim() : null
  }
  return {
    Entitlements: JSON.parse(extract('Entitlements', 'json') ?? '{}'),
    ExpirationDate: extract('ExpirationDate', 'raw'),
    ProvisionedDevices: xml.includes('<key>ProvisionedDevices</key>'),
    ProvisionsAllDevices: xml.includes('<key>ProvisionsAllDevices</key>'),
  }
}

function main() {
  const options = parseArgs(process.argv.slice(2))
  if (process.platform !== 'darwin') throw new AppStoreError('the Mac App Store build needs a Mac')

  const config = JSON.parse(read(join(tauriDir, 'app-store/tauri.conf.json')))
  const version = JSON.parse(read(join(tauriDir, 'tauri.conf.json'))).version
  const container = /pub const ICLOUD_CONTAINER: &str = "([^"]+)"/.exec(read(join(tauriDir, 'src/mac_folder.rs')))[1]
  const bundleId = config.identifier
  const build = buildNumber(options.build)
  const work = join(tauriDir, 'target/app-store')
  mkdirSync(work, { recursive: true })

  let identities = { app: '-', installer: null, team: '' }
  let profile = null
  if (!options.local) {
    identities = pickIdentities(parseIdentities(capture('security', ['find-identity', '-v'])), process.env.KANDO_TEAM_ID ?? null)
    const given = options.profile ?? process.env.KANDO_STORE_PROFILE
    if (!given) throw new AppStoreError('no provisioning profile: pass --profile <file> (docs/app-store.md, step 4)')
    const source = resolve(given.replace(/^~(?=\/)/, homedir()))
    if (!existsSync(source)) throw new AppStoreError(`no such file: ${source}`)
    const problems = profileProblems(decodeProfile(source), { team: identities.team, bundleId, container })
    if (problems.length > 0) throw new AppStoreError(problems.join('\n'))
    // A copy without the quarantine flag of a download: the store refuses a package that carries one
    profile = join(work, 'embedded.provisionprofile')
    copyFileSync(source, profile)
    spawnSync('xattr', ['-c', profile])
  }

  const entitlements = join(work, 'entitlements.plist')
  writeFileSync(entitlements, entitlementsFor(read(join(tauriDir, 'app-store/entitlements.plist')), { team: identities.team, bundleId, local: options.local }))
  const overlay = join(work, 'tauri.build.conf.json')
  writeFileSync(overlay, `${JSON.stringify(buildConfig({ build, entitlements, profile, identity: identities.app }), null, 2)}\n`)

  const app = join(tauriDir, 'target', options.debug ? 'debug' : 'release', 'bundle/macos', `${config.productName}.app`)
  const pkg = join(work, `${config.productName}-${version}-${build}.pkg`)
  console.log(`${config.productName} ${version} (${build}), ${bundleId}, ${options.local ? 'ad-hoc signed for this Mac' : `signed by ${identities.app}`}`)

  const buildArgs = ['tauri', 'build', '--bundles', 'app', ...(options.debug ? ['--debug'] : []), '--config', 'src-tauri/app-store/tauri.conf.json', '--config', overlay, '--', '--no-default-features']
  if (options.dryRun) {
    console.log(`$ cargo ${buildArgs.join(' ')}`)
    if (!options.local) console.log(`$ productbuild --component "${app}" /Applications --sign "${identities.installer}" "${pkg}"`)
    console.log('Dry run: nothing was built.')
    return
  }

  // Neither the updater key nor notarization credentials are needed: no child gets them
  run(join(homedir(), '.cargo/bin/cargo'), buildArgs, neutralEnv(process.env))

  const executable = join(app, 'Contents/MacOS', readdirSync(join(app, 'Contents/MacOS'))[0])
  const problems = bundleProblems({
    entitlements: capture('codesign', ['-d', '--entitlements', '-', '--xml', app], { stdio: ['ignore', 'pipe', 'ignore'] }),
    binary: readFileSync(executable),
    info: plist(join(app, 'Contents/Info.plist')),
    quarantined: capture('xattr', ['-r', app]).includes('com.apple.quarantine'),
    local: options.local,
    bundleId,
    build,
  })
  if (problems.length > 0) throw new AppStoreError(`the app is not ready for the store:\n- ${problems.join('\n- ')}`)
  run('codesign', ['--verify', '--deep', '--strict', '--verbose=2', app], process.env)

  if (options.local) {
    console.log(`Ready to try: ${app}`)
    return
  }
  run('productbuild', ['--component', app, '/Applications', '--sign', identities.installer, pkg], process.env)
  run('pkgutil', ['--check-signature', pkg], process.env)
  console.log(`Ready to upload: ${pkg}\nDrag it into Transporter (free in the Mac App Store) and press Deliver.`)
}

try {
  main()
} catch (error) {
  if (!(error instanceof AppStoreError)) throw error
  console.error(error.message)
  process.exit(1)
}
