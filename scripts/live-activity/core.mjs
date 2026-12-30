/**
 * Decisions of `scripts/live-activity.mjs` (ADR 026), pure so `tests/scripts/live-activity.test.ts` covers them without a Mac.
 */

/** The protocols whose compile-time values the App Intents metadata is made from (Xcode's own list, the part used here). */
export const INTENT_PROTOCOLS = ['AppIntent', 'EntityQuery', 'AppEntity', 'TransientEntity', 'AppEnum', 'AppShortcutProviding', 'AppShortcutsProvider', 'AnyResolverProviding', 'AppIntentsPackage', 'DynamicOptionsProvider']

/** Whether a version like `27.3.1` is `wanted` (`[major, minor]`) or newer; the same rule as `at_least` in `build.rs`. */
export function atLeast(version, [major, minor]) {
  const [a = 0, b = 0] = String(version).split('.').map(part => Number.parseInt(part, 10) || 0)
  return a > major || (a === major && b >= minor)
}

/**
 * Identifier, versions, architecture and signing identity of the app that is being bundled. Tauri hands its hooks the merged
 * `--config` files as `TAURI_CONFIG`; without any, only `tauri.conf.json` counts.
 */
export function bundleFacts(base, env) {
  const patch = env.TAURI_CONFIG ? JSON.parse(env.TAURI_CONFIG) : {}
  const version = patch.version ?? base.version
  return {
    identifier: patch.identifier ?? base.identifier,
    version,
    build: patch.bundle?.macOS?.bundleVersion ?? base.bundle?.macOS?.bundleVersion ?? version,
    arch: (env.TAURI_ENV_ARCH ?? '') === 'x86_64' ? 'x86_64' : 'arm64',
    // The order Tauri signs the app in
    identity: env.APPLE_SIGNING_IDENTITY || patch.bundle?.macOS?.signingIdentity || base.bundle?.macOS?.signingIdentity || '-',
  }
}

export function plistFor(template, { identifier, version, build }) {
  return template
    .replace(/<!--[\s\S]*?-->\s*/g, '')
    .replaceAll('BUNDLE_ID', identifier)
    .replaceAll('SHORT_VERSION', version)
    .replaceAll('BUILD_VERSION', build)
}

/** Why the extension is not built, or `null`. */
export function skipReason({ platform, sdkOk, sdkVersion, env }) {
  if (platform !== 'darwin') return 'it needs a Mac'
  if (env.KANDO_NO_LIVE_ACTIVITY) return 'KANDO_NO_LIVE_ACTIVITY is set'
  if (!sdkOk) return `the macOS SDK is ${sdkVersion || 'missing'}, 27.3 or newer (Xcode 27.3) needed`
  // Tauri imports it into a keychain of its own, after this hook
  if (env.APPLE_CERTIFICATE) return 'the signing certificate comes as APPLE_CERTIFICATE, which only the bundler can use'
  return null
}
