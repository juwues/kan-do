/**
 * Decisions of `npm run app-store` (ADR 025), pure so `tests/scripts/app-store.test.ts` covers them without a Mac: arguments,
 * the build number, which certificates to use, the entitlements and the Tauri config of one build, and what a finished
 * bundle must look like.
 */

/** Certificate names that can sign a Mac App Store app and its installer package (the current name and the older one). */
export const APP_CERTIFICATES = ['Apple Distribution', '3rd Party Mac Developer Application']
export const INSTALLER_CERTIFICATES = ['3rd Party Mac Developer Installer', 'Mac Installer Distribution']

/** Private WebKit and AppKit selectors of the direct build: none may be left in a store binary (guideline 2.5.1). */
export const PRIVATE_SELECTORS = ['_setPreventsActivation:', '_setEnabled:forFeature:']

/** Entitlements every store build must carry. */
export const REQUIRED_ENTITLEMENTS = [
  'com.apple.security.app-sandbox',
  'com.apple.security.network.client',
  'com.apple.security.files.user-selected.read-write',
  'com.apple.security.files.bookmarks.app-scope',
  'com.apple.security.personal-information.calendars',
]
/** Only valid with the provisioning profile, so absent in a `--local` build. */
export const RESTRICTED_ENTITLEMENTS = [
  'com.apple.application-identifier',
  'com.apple.developer.team-identifier',
  'com.apple.developer.icloud-services',
  'com.apple.developer.icloud-container-identifiers',
  'com.apple.developer.ubiquity-container-identifiers',
]

export class AppStoreError extends Error {}

export function parseArgs(argv) {
  const options = { dryRun: false, local: false, debug: false, profile: null, build: null }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--dry-run') options.dryRun = true
    else if (arg === '--local') options.local = true
    else if (arg === '--debug') options.debug = true
    else if (arg === '--profile' || arg === '--build') {
      const value = argv[i + 1]
      if (!value || value.startsWith('--')) throw new AppStoreError(`${arg} needs a value`)
      options[arg.slice(2)] = value
      i += 1
    } else throw new AppStoreError(`unknown argument: ${arg}`)
  }
  if (options.debug && !options.local) throw new AppStoreError('--debug is for --local builds: the store takes release builds only')
  return options
}

/**
 * CFBundleVersion. App Store Connect wants a higher one with every upload, also for a second try with the same version, so
 * the default is the UTC time as `YYYYMMDD.HHMM`. At most three whole numbers without leading zeros.
 */
export function buildNumber(given, now = new Date()) {
  if (given !== null && given !== undefined) {
    if (!/^(0|[1-9]\d*)(\.(0|[1-9]\d*)){0,2}$/.test(given)) throw new AppStoreError(`--build must be up to three numbers like 42 or 1.2.3, got: ${given}`)
    return given
  }
  const two = value => String(value).padStart(2, '0')
  const day = `${now.getUTCFullYear()}${two(now.getUTCMonth() + 1)}${two(now.getUTCDate())}`
  return `${day}.${now.getUTCHours() * 100 + now.getUTCMinutes()}`
}

/** `security find-identity -v` lines as `{ hash, name }`. */
export function parseIdentities(output) {
  return [...output.matchAll(/^\s*\d+\)\s+([0-9A-F]{40})\s+"([^"]+)"/gm)].map(match => ({ hash: match[1], name: match[2] }))
}

export const teamOf = name => /\(([A-Z0-9]{10})\)\s*$/.exec(name)?.[1] ?? null

/**
 * The two certificates of one team. Several fitting ones are a refusal with the names: a wrong team fails only after the
 * upload. `team` (KANDO_TEAM_ID) narrows them down.
 * @param {{ hash: string, name: string }[]} identities
 * @param {string | null} [team]
 */
export function pickIdentities(identities, team = null) {
  const pick = (kinds, what) => {
    const fitting = identities.filter(({ name }) => kinds.some(kind => name.startsWith(`${kind}:`)) && (!team || teamOf(name) === team))
    const names = [...new Set(fitting.map(({ name }) => name))]
    if (names.length === 0) throw new AppStoreError(`no ${what} certificate${team ? ` of team ${team}` : ''} in the Keychain (docs/app-store.md, step 3)`)
    if (names.length > 1) throw new AppStoreError(`more than one ${what} certificate: ${names.join(', ')}. Set KANDO_TEAM_ID, or remove the old one.`)
    return names[0]
  }
  const app = pick(APP_CERTIFICATES, 'app')
  const installer = pick(INSTALLER_CERTIFICATES, 'installer')
  const id = teamOf(app)
  if (!id || id !== teamOf(installer)) throw new AppStoreError(`the certificates belong to different teams: ${app}, ${installer}`)
  return { app, installer, team: id }
}

/** The entitlements of this build from the committed template. */
export function entitlementsFor(template, { team, bundleId, local }) {
  const plain = template.replace(/<!--(?! \/?restricted)[\s\S]*?-->\s*/g, '')
  if (local) return plain.replace(/\s*<!-- restricted[\s\S]*?<!-- \/restricted -->/, '')
  return plain.replace(/\s*<!-- \/?restricted[^>]*-->/g, '').replaceAll('TEAM_ID', team).replaceAll('BUNDLE_ID', bundleId)
}

/** The second Tauri config of this build: what differs per machine and per upload. */
export function buildConfig({ build, entitlements, profile, identity }) {
  return {
    bundle: {
      macOS: {
        bundleVersion: build,
        entitlements,
        signingIdentity: identity,
        ...(profile ? { files: { 'embedded.provisionprofile': profile } } : {}),
      },
    },
  }
}

/** What a decoded provisioning profile (as JSON) says against this build; empty when it fits. */
export function profileProblems(profile, { team, bundleId, container, now = new Date() }) {
  const problems = []
  const entitlements = profile.Entitlements ?? {}
  const appId = entitlements['com.apple.application-identifier']
  if (appId !== `${team}.${bundleId}`) problems.push(`the profile is for ${appId ?? 'no app'}, not for ${team}.${bundleId}`)
  if (!(entitlements['com.apple.developer.icloud-container-identifiers'] ?? []).includes(container)) problems.push(`the profile does not contain the iCloud container ${container}: assign it to the App ID, then create the profile again`)
  if (profile.ProvisionedDevices || profile.ProvisionsAllDevices) problems.push('the profile is not a Mac App Store Connect profile')
  if (profile.ExpirationDate && new Date(profile.ExpirationDate) <= now) problems.push(`the profile expired on ${profile.ExpirationDate}`)
  return problems
}

/** What is wrong with the finished bundle; empty when it can go to the store. */
export function bundleProblems({ entitlements, binary, info, local, bundleId, build, quarantined }) {
  const problems = []
  const wanted = local ? REQUIRED_ENTITLEMENTS : [...REQUIRED_ENTITLEMENTS, ...RESTRICTED_ENTITLEMENTS]
  for (const key of wanted) if (!entitlements.includes(`<key>${key}</key>`)) problems.push(`entitlement missing: ${key}`)
  if (entitlements.includes('get-task-allow')) problems.push('entitlement get-task-allow: the store refuses it')
  for (const selector of PRIVATE_SELECTORS) if (binary.includes(selector)) problems.push(`private selector in the binary: ${selector} (built with the \`direct\` feature?)`)
  if (info.CFBundleIdentifier !== bundleId) problems.push(`CFBundleIdentifier is ${info.CFBundleIdentifier}, expected ${bundleId}`)
  if (info.CFBundleVersion !== build) problems.push(`CFBundleVersion is ${info.CFBundleVersion}, expected ${build}`)
  if (!info.LSApplicationCategoryType) problems.push('LSApplicationCategoryType is missing')
  if (!info.NSUbiquitousContainers) problems.push('NSUbiquitousContainers is missing')
  if (quarantined) problems.push('a file carries com.apple.quarantine: the store refuses the package')
  return problems
}
