/**
 * Decisions of `scripts/app-store-github.mjs` (ADR 027), pure so `tests/scripts/app-store-github.test.ts` covers them
 * without a Mac: arguments, the files Xcode wants, what an iOS app must look like, and what may appear in a public log.
 */
import { AppStoreError } from './core.mjs'

export const PLATFORMS = ['mac', 'ios']
export const COMMANDS = ['archive', 'export', 'upload']
export const KEY_VARIABLES = ['ASC_KEY', 'ASC_KEY_ID', 'ASC_ISSUER_ID', 'APPLE_TEAM_ID']

export function parseArgs(argv) {
  const [command, platform, ...rest] = argv
  if (!COMMANDS.includes(command) || !PLATFORMS.includes(platform) || rest.length > 0) {
    throw new AppStoreError('usage: node scripts/app-store-github.mjs archive|export|upload mac|ios')
  }
  return { command, platform }
}

/** The App Store Connect key from the environment. Names everything that is missing at once: each run costs an approval. */
export function keyFrom(env) {
  const missing = KEY_VARIABLES.filter(name => !env[name]?.trim())
  if (missing.length > 0) throw new AppStoreError(`missing in the environment "app-store": ${missing.join(', ')} (docs/app-store.md)`)
  const key = { pem: `${env.ASC_KEY.replaceAll('\r', '').trim()}\n`, id: env.ASC_KEY_ID.trim(), issuer: env.ASC_ISSUER_ID.trim(), team: env.APPLE_TEAM_ID.trim() }
  if (!key.pem.includes('BEGIN PRIVATE KEY')) throw new AppStoreError('ASC_KEY is not the content of the .p8 file')
  if (!/^[A-Z0-9]{10}$/.test(key.team)) throw new AppStoreError('APPLE_TEAM_ID is not a team ID (ten capital letters and digits)')
  return key
}

const escape = text => String(text).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
const node = (value) => {
  if (typeof value === 'boolean') return value ? '<true/>' : '<false/>'
  if (typeof value === 'number') return `<integer>${value}</integer>`
  if (value instanceof Date) return `<date>${value.toISOString().replace(/\.\d+Z$/, 'Z')}</date>`
  if (Array.isArray(value)) return `<array>${value.map(node).join('')}</array>`
  if (typeof value === 'object') return `<dict>${Object.entries(value).map(([key, item]) => `<key>${escape(key)}</key>${node(item)}`).join('\n')}</dict>`
  return `<string>${escape(value)}</string>`
}
export const plistXml = value => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">${node(value)}</plist>
`

/** `Info.plist` of an `.xcarchive` around an app that Xcode did not build: Tauri makes none for the Mac. */
export function archiveInfo({ name, info, now = new Date() }) {
  return {
    ApplicationProperties: {
      ApplicationPath: `Applications/${name}.app`,
      Architectures: ['arm64'],
      CFBundleIdentifier: info.CFBundleIdentifier,
      CFBundleShortVersionString: info.CFBundleShortVersionString,
      CFBundleVersion: info.CFBundleVersion,
      SigningIdentity: '',
    },
    ArchiveVersion: 2,
    CreationDate: now,
    Name: name,
    SchemeName: name,
  }
}

/** Apple holds the certificates and makes the profiles ("cloud signing"): none ever lies on the runner. */
export function exportOptions({ team, destination }) {
  return {
    method: 'app-store-connect',
    destination,
    signingStyle: 'automatic',
    teamID: team,
    manageAppVersionAndBuildNumber: false,
    uploadSymbols: true,
  }
}

/** What is wrong with the archived iOS app; empty when it can go to the store. */
export function iosProblems({ info, bundleId, version, build, privacyManifest }) {
  const problems = []
  const expected = { CFBundleIdentifier: bundleId, CFBundleShortVersionString: version, CFBundleVersion: build }
  for (const [key, value] of Object.entries(expected)) if (info[key] !== value) problems.push(`${key} is ${info[key]}, expected ${value}`)
  if (info.ITSAppUsesNonExemptEncryption !== false) problems.push('ITSAppUsesNonExemptEncryption is not false: App Store Connect would ask for every build')
  if (!privacyManifest) problems.push('PrivacyInfo.xcprivacy is missing: Apple refuses the upload')
  return problems
}

/**
 * The lines of an `xcodebuild` log that say what happened. The logs of a public repository are public, and Xcode names the
 * account holder in certificates and teams, so those and mail addresses are cut out. The reason often follows an error line.
 */
export function publicLog(text) {
  const lines = text.split('\n')
  const wanted = lines.filter((line, i) => /error:|SUCCEEDED|FAILED|Upload/.test(line) || /error:/.test(lines[i - 1] ?? ''))
  const clean = wanted.map(line => line
    .replace(/((?:Apple|iOS|iPhone|Mac|3rd Party Mac)[\w ]*(?:Distribution|Development|Developer|Installer|Application)): [^("]*/g, '$1: … ')
    .replace(/(team) "[^"]*"/gi, '$1 "…"')
    .replace(/[^ "<(]+@[^ ">)]+/g, '…')
    .trimEnd())
  return [...new Set(clean)].filter(Boolean).slice(0, 60)
}
