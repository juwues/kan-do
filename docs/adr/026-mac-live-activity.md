# ADR 026: The focus timer as a macOS Live Activity, with the floating window as the fallback

## Status

Accepted (Julius, 2026-12-30). Builds on ADR 020 (floating Now window) and ADR 023 (static Swift library).

## Context

The floating pill of ADR 020 covers a part of the user's windows. Since macOS 27.3 a Mac app may start Live Activities of its own (`ActivityKit`, `ActivityConfiguration`, `DynamicIsland` and `LiveActivityIntent` list macOS 27.3; before that a Mac only mirrored those of an iPhone). The system shows them in the Dynamic Island or, on a Mac without one, in the menu bar; an app does not choose the place.

## Decision

- **The Live Activity is the default, the pill stands in.** `settings-store.floatingNowStyle` is `live-activity` (default) or `window`; `floatingNowEnabled` stays the on/off. Rust (`overlay::apply`) asks `live_activity::show` first and creates the pill window only when that answers `false`: macOS before 27.3, a build without the SDK or the extension, Live Activities switched off in the system settings, or a start the system refuses. Never both at once. The next push tries again.
- **Same data, same actions.** The snapshot of `overlay_sync` becomes the activity's `ContentState`; its buttons send `overlay://action` like the pill's, so `useNowWindowSync` knows nothing of the difference. The system counts the clock and the ring by itself; a push that would change nothing visible (the 10 s checkpoint) is no update. The timebox's end is the `staleDate`, but macOS 27.3.1 does not redraw then (seen on a Mac: the clock stood at 0:00), so the bridge sends one update with `over` at that moment and the clock counts up in the warning colour. The main window cannot do it: macOS suspends its web view after some minutes in the background.
- **One activity, updated from task to task**, because starting one needs the app in front and updating does not. An activity the user puts away stays away until the next task, and no pill takes its place. One the system ends after its time limit starts again with the next push. Quitting ends it, and the next start ends what a crash left.
- **The app's side is a static Swift library** (`src-tauri/live-activity/Bridge.swift`, `build.rs`), weak-linked and behind `#available`, compiled only with a macOS SDK of 27.3 or newer (`cfg(kd_live_activity)`), as in ADR 023.
- **The drawing side is a widget extension**, `KandoLiveActivity.appex`, built and signed by `scripts/live-activity.mjs` as Tauri's `beforeBundleCommand` and copied in through `bundle.macOS.files`. Tauri does not sign nested extensions, so the script does, with the app's identity and the sandbox entitlement macOS demands of an extension. It carries the App Intents metadata; the same metadata goes into the app, because the system runs a `LiveActivityIntent` in the app's process. App and extension therefore compile `Shared.swift` under one module name.
- **The settings offer the choice only where it exists** (`live_activity_status`): one list with Live-Aktivität, Schwebendes Fenster and Aus. Elsewhere the switch of ADR 020 stays.

Rejected: a window of our own drawn around the camera housing (not a Live Activity, collides with the system's own and with menu bar items); an Xcode project for the extension (a second build system for one file).

## Consequences

- A release needs Xcode 27.3. Built with an older one it ships without the feature and shows the pill, with a warning in the build log. A local `npm run release` uses the Mac's Xcode. The CI release (`release.yml`) runs on an image without it, and its certificate reaches only the bundler (`APPLE_CERTIFICATE`), so a CI release has no Live Activity.
- The Mac App Store build leaves the extension out for now: it needs an App ID and a provisioning profile of its own. It shows the pill (ADR 025).
- `npm run tauri:dev` runs a bare binary without an extension, so it always shows the pill.
- How the activity looks and that its buttons work is a manual check on a Mac.
