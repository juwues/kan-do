# mobile-verify reference

One-time setup, device facts and quirks, moved here from the two spike docs (which keep the decisions and the log). Read the
section a step of `SKILL.md` names. An agent does none of the one-time steps that need the user's accounts or devices (Xcode
account, Developer Mode, Trust, registering a device): it reports `blocked (<reason>)` and names the step.

## iOS setup

- One-time (no sudo): Xcode with an iOS simulator runtime, `brew install xcodegen cocoapods`,
  `rustup target add aarch64-apple-ios aarch64-apple-ios-sim --toolchain 1.94`. Env: `scripts/ios-env.sh` (sets `RUSTUP_TOOLCHAIN`
  1.94 and `CARGO_TARGET_DIR=src-tauri/target.noindex`).
- Xcode's "Build Rust Code" phase does not inherit `RUSTUP_TOOLCHAIN` (rustup's default 1.88 is below `rust-version`), so
  `src-tauri/gen/apple/project.yml` exports 1.94 itself. After editing `project.yml`: `xcodegen generate` in `src-tauri/gen/apple`.
- Build output and Spotlight (#1311): the mobile builds put cargo's output into `src-tauri/target.noindex`, because Spotlight skips
  `*.noindex` folders and does not honour a `.metadata_never_index` marker (`bash scripts/spotlight-check.sh <dir>`). A desktop
  `cargo` build still writes `src-tauri/target` (about 32 GB). `src-tauri/target.noindex` is the folder to delete to reclaim the
  mobile build cache.
- A physical device build (the user's, or `devices:deploy`): `APPLE_DEVELOPMENT_TEAM=<team id> npm run ios:build -- --device`
  signs a release build with the user's free Personal Team (development builds only, installs expire after 7 days) and installs
  it on the connected or paired device (`scripts/ios-pick-device.awk`). `tauri ios build` writes the team into
  `app.xcodeproj/project.pbxproj`: `git checkout` that file after a device build, never commit it. Per device, once: Developer
  Mode on, unlocked so the developer disk image mounts (`xcrun devicectl device info ddiServices --device <udid>`), registered
  with the team (a direct `xcodebuild -allowProvisioningUpdates -allowProvisioningDeviceRegistration …` run in
  `src-tauri/gen/apple`), then trust the developer app on the device. An agent does not run these; the user does.

## idb (simulator touch)

Install once (the user trusted the `facebook/fb` tap and chose the brew client, 2026-12-16):
`brew trust --formula facebook/fb/idb-companion && brew install facebook/fb/idb-companion`, then
`brew trust --formula facebook/fb/idb-cli && brew install facebook/fb/idb-cli` (the client from the tap's pinned release wheel,
not `pip install fb-idb`). `idb` starts one `idb_companion` per simulator on the first call (`/tmp/idb/<udid>_companion.sock`) and
leaves it running; `idb kill` stops it: stop what you started. `idb ui describe-all` names no frontmost application here (no
accessibility tree), so find targets in a screenshot (iPhone 17: 1206 x 2622 px = 402 x 874 pt). Probed 2026-12-16 on Xcode 27.0
with iOS 27.0 simulators.
`idb ui key` (Escape 41, Tab 43) does not reach the WKWebView on the iPad simulator: hardware-keyboard behaviour is not provable
by an agent, say so in the proof. `npm run touch` drops dead entries of `/tmp/idb/state` itself; a raw `idb` call after another run may need it deleted.

## WebKit inspector (simulator web view)

`brew install ios-webkit-debug-proxy`; one proxy per simulator socket (`lsof -U | grep webinspectord_sim`):
`ios_webkit_debug_proxy -s unix:<socket> -c null:9311,:9312-9320`; then `Runtime.evaluate` over `Target.sendMessageToTarget`
(WebKit has no `awaitPromise`: store the result on `window` and poll). The page appears in `/json` only after the app is
relaunched with the proxy running. The proxy loses the page after an app reinstall (relaunch it), and a
`Runtime.evaluate` can hang: give the driver a timeout.

## Seeded board in the simulator

`?seed=` is compiled out of a production iOS build (`__NOTION_STUB_ALLOWED__` is false): build with
`NOTION_STUB_ENABLED=true npm run ios:build` for seeded shots. The app's data file wins over `?seed=`, and a shared simulator may
hold stale app data: use a fresh `xcrun simctl create` simulator and delete it afterwards. Even then the first launch writes a
non-empty `tasks-store` into the data file, so the seed is skipped and the app lands on `/welcome`: write the seeded stores
(the `PERSISTED_KEYS` entries of the web `?seed=` run) into `kan-do-data.json` under `xcrun simctl get_app_container <udid>
io.github.jaylouiz.kan-do data`/Documents (the envelope shape of `scripts/sandbox-data.mjs`), then relaunch.

## Android setup

All without sudo, env in `scripts/android-env.sh`, nothing in a shell profile: `brew install openjdk@17`,
`brew install --cask android-commandlinetools`, SDK in `~/Library/Android/sdk` (platform-tools, `platforms;android-36`,
`build-tools;35.0.0`, `ndk;27.3.13750724`), Gradle and AGP from the generated wrapper. Rust: Homebrew's `rust` has no Android
std, so the scripts use rustup's 1.94 (`RUSTUP_TOOLCHAIN=1.94`, target `aarch64-linux-android`).
`npm run android:build` = `cargo tauri android build --apk --target aarch64`, release profile, arm64 only, APK at
`src-tauri/gen/android/app/build/outputs/apk/universal/release/app-universal-release.apk` (about 22 MB, versionCode 26000). `src-tauri/gen/android` is committed (its `.gitignore` drops build output). The identifier and
`createUpdaterArtifacts: false` live in the overlay `src-tauri/tauri.android.conf.json`.

## Boox

The user's device: Boox Go 10.3 (Gen 1), Android 12 (API 32), `arm64-v8a` only, 10.3" e-ink 1860 x 2480 px, density 300 (about 992 x 1323 CSS px portrait, 1323 x 992 landscape: the desktop three-column board in both orientations). With the per-app EinkWise layout "Universal" (set by the user for kan-do, DPR 2.8125) the page is 881 x 639 CSS px in landscape and about 661 px wide in portrait (phone swipe layout); check a change at both, the user works in landscape. WebView: `com.google.android.webview` (updatable Chromium, 158 on 2026-12-14), no Google Play services; remote debugging through `webview_devtools_remote_<pid>`. ADB at `/opt/homebrew/bin/adb`, connected by USB by the user. Network: an isolated hotspot, only `tcp/22000` (Syncthing) reaches the home server. Sync app: Syncthing-Fork (`com.github.catfriend1.syncthingfork`), exempted from Onyx auto-freeze.

- Onyx auto-freezes sideloaded apps about 10 s after their first start; a frozen app cannot be started from adb
  (`adb shell pm enable <id>` thaws it until the next reboot, `pm list packages -d` lists frozen ones). The user exempts the app
  in the Boox UI (long-press the icon; Kan-do Dev too, #1308).
- Kan-do syncs through a Syncthing folder (`/storage/emulated/0/Kan-do`); that folder is the user's real data: no build, deploy or
  test points at it. Kan-do Dev keeps its data in the app's private folder.
- A force-stop within about 0.35 s of an edit loses it (400 ms debounce); Home is fine (Suspended flush).
- Landscape/portrait for a check: `adb shell settings put system user_rotation 1` (restore `0`, `accelerometer_rotation 1`).
- Logs: the WebView console is not forwarded to logcat; use the DevTools forward in `SKILL.md` section 3.
- Real data and the daily app stay off limits even when the device is connected: `npm run touch` refuses them, and so must any
  hand-made `adb` command.
