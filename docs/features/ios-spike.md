# Spike: kan-do on iOS (iPhone and iPad)

Status: first version 2026-12-14 (branch `juwues/iOS-build`, on top of the Android spike `juwues/Android-build`, PR #1262). Goal: one universal iOS app (iPhone and iPad) built from the same app as the desktop build, the way the Android spike did it for the Boox ([android-boox-spike.md](android-boox-spike.md)). The Mac keeps its existing desktop build; a SwiftUI frontend was weighed and dropped for now (it means rebuilding the board, sheet, timers and the data file's safety in Swift).

## Verdict (2026-12-14)

**Feasible; installed on a real iPhone 13 mini (iOS 27.2.1) on 2026-12-15.** The Tauri 2 iOS target builds the same Nuxt SPA and the same Rust core (data file with atomic writes, the hash guard and backups) with no Rust change beyond the three below. iPhone 17 (402 × 874 CSS px) gets the phone layout with swipe pages, iPad Pro 11" (834 × 1210) the three-column board. A device build signed with the user's free Personal Team installs and needs only the trust step on the device (Build and run).

- **Works (simulator, iOS 27):** welcome, sample board, creating tasks, Jetzt with its timer, data file in `Documents/kan-do-data.json` (schema 2, backups beside it), settings and the data page, an app update (reinstall) keeps the data.
- **Limits:** no Todoist/Notion sync (no token store, same as Android); no folder choice (the data stays in the app's Documents folder); no sync with the Mac yet (iCloud Drive is the natural path, needs a paid developer team); a kill within ~50 ms of an edit loses it (400 ms debounce, same as Android); touch drag and long-press were not exercised with real touches (below).

## Decisions (agent, judged; revisit with new evidence)

1. **Tauri 2 iOS target**, the same way as the Android spike (user's choice 2026-12-14 over a SwiftUI frontend). `src-tauri/gen/apple` is committed (its `.gitignore` drops `build/`, `Externals/`, `xcuserdata/`). The overlay `src-tauri/tauri.ios.conf.json` sets the identifier `io.github.jaylouiz.kando` (same as Android) and turns updater artifacts off; `src-tauri/Info.ios.plist` is merged into the app's Info.plist. `UIDeviceFamily` is `[1, 2]` (iPhone and iPad), the generator's default.
2. **Data folder = the app's Documents folder** (`identifier_migration::run`, `cfg(target_os = "ios")`), shown in the Files app ("On My iPhone › Kan-do") by `UIFileSharingEnabled` + `LSSupportsOpeningDocumentsInPlace`. The file can be seen, copied and backed up without any picker. "Change folder" is hidden on iOS: a folder outside the container needs a security-scoped bookmark that Rust does not hold.
3. **iOS moves the app container on every install and update** (`.../Containers/Data/Application/<UUID>/`), so the absolute path in `data-location.json` goes stale. On iOS a stored folder that no longer exists and lay in an app container is read as the same place in the current container (`follow_moved_container` in `data_file.rs`, two unit tests). Without it the first update showed "Datenordner nicht erreichbar" and the welcome page (found on the iPad simulator).
4. **Platform from Rust, not the user agent.** WKWebView on an iPad asks for desktop pages and says "Macintosh", so a UA check takes the iPad for the Mac app. A tiny plugin (`kando-platform` in `lib.rs`) injects `window.__KANDO_PLATFORM__` (`std::env::consts::OS`) before any page script; `utils/mobileApp.ts` reads it (`isAndroidApp`, `isIOSApp`, `isMobileApp`; Android keeps its UA fallback).
5. **Desktop extras off on both mobile builds** (`isMobileApp()`): App update, floating Now window, Keychain/updater pages, "Im Finder zeigen", the Keychain toast, Apple Reminders (Rust has no EventKit bridge outside macOS). E-ink mode stays Android-only.
6. **The iOS app keeps `data-shell="desktop"`** (no rubber-band overscroll, no browser context menu, no dragging links out): a native app on iOS wants the same. The top safe area is now part of `--app-bar-offset-top`, so the desktop app bar sits below an iPad's status bar (the inset is 0 on the Mac and in a browser; the board no longer pads the top inset itself, it is in the bar above it).
7. **Signing:** the user's Apple ID in Xcode, its free Personal Team via `APPLE_DEVELOPMENT_TEAM` (an environment variable, not committed config). Xcode creates and keeps the development certificate and profile; agents never create or hold signing identities by hand. A Personal Team signs development builds only (`--export-method debugging`), and its installs expire after 7 days. `tauri ios build` writes the team into `app.xcodeproj/project.pbxproj`; that line is not committed (`git checkout` the file after a device build).

## Build and run

One-time (no sudo): Xcode with an iOS simulator runtime, `brew install xcodegen cocoapods`, `rustup target add aarch64-apple-ios aarch64-apple-ios-sim --toolchain 1.94`. Env: `scripts/ios-env.sh`.

- `npm run ios:build`: simulator app (arm64, debug), `src-tauri/gen/apple/build/arm64-sim/kan-do.app`; installed and started when one simulator is booted (with two booted, `simctl install <udid>` each).
- `APPLE_DEVELOPMENT_TEAM=<team id> npm run ios:build -- --device`: a signed release build (`src-tauri/gen/apple/build/arm64/kan-do.ipa`), installed and started on the plugged-in device. The team id: Xcode › Settings › Accounts, or `defaults read com.apple.dt.Xcode IDEProvisioningTeamByIdentifier`.
- One-time per device: Developer Mode on (Settings › Privacy & Security, restarts the device), the device unlocked so Xcode can mount its developer disk image (`devicectl list devices` stops saying "no DDI"; `xcrun devicectl device info ddiServices --device <udid>` triggers it), and the device registered with the team. `tauri ios build` never passes `-allowProvisioningDeviceRegistration`, so a new device fails with "Your team has no devices"; one direct run registers it and creates the profile (its Rust phase then fails, which is fine): `xcodebuild -allowProvisioningUpdates -allowProvisioningDeviceRegistration -scheme app_iOS -workspace app.xcodeproj/project.xcworkspace -configuration release -destination id=<udid> DEVELOPMENT_TEAM=<team id> build` in `src-tauri/gen/apple`. After the first install: Settings › General › VPN & Device Management › trust the developer app, else the launch is refused ("profile has not been explicitly trusted").
- Xcode's "Build Rust Code" phase does not inherit `RUSTUP_TOOLCHAIN`; rustup's default (1.88) is below `rust-version`, so `gen/apple/project.yml` exports 1.94 itself. After editing `project.yml`: `xcodegen generate` in `src-tauri/gen/apple`.

Driving the simulator without touching the screen: `xcrun simctl boot/install/launch/terminate`, `xcrun simctl io <udid> screenshot`, and the web view through WebKit's inspector: `brew install ios-webkit-debug-proxy`, one proxy per simulator socket (`lsof -U | grep webinspectord_sim`), `ios_webkit_debug_proxy -s unix:<socket> -c null:9311,:9312-9320`, then `Runtime.evaluate` over `Target.sendMessageToTarget` (WebKit has no `awaitPromise`: store the result on `window` and poll). The page appears in `/json` only after the app is relaunched with the proxy running. Real touches need `idb` (`idb-companion` from the `facebook/fb` tap, which Homebrew asks to trust first: the user's call) or a person.

## Log

- 2026-12-14: `tauri ios init`, first simulator build (Rust needed no change: the desktop-only modules were already `cfg(desktop)` from the Android spike, the macOS-only ones `cfg(target_os = "macos")`). Smoke on iPhone 17 and iPad Pro 11" (M5), iOS 27 simulator, driven through the WebKit inspector, screenshots in `/tmp/kando-ios/shots/`.

  | # | Check | Result | Evidence |
  |---|---|---|---|
  | 1 | Start, welcome, board | pass | welcome at first paint; "Jetzt starten" → sources → board, phone layout with page dots and the bottom bar above the home indicator; iPad: three columns |
  | 2 | Platform detection | pass | `__KANDO_PLATFORM__ = "ios"` on both; the iPad's UA says "Macintosh" |
  | 3 | Create tasks | pass | three tasks via the new-card flow; `Documents/kan-do-data.json` (schema 2, `appVersion` 0.26.0) holds them, `backups/` beside it |
  | 4 | Jetzt and timer | pass | a task moved to Jetzt (store action, see limits) shows on the Jetzt page with the timer; written to the file |
  | 5 | Background, kill, relaunch | pass | an edit, then Settings app to the front after ~150 ms, then `simctl terminate`: the edit is in the file and back after relaunch. Whether the `Suspended` flush or the 400 ms debounce wrote it is not told apart |
  | 6 | Kill right after an edit | expected loss | `terminate` ~50 ms after an edit: not written (debounce). On iOS a user closes an app through the background, which flushes |
  | 7 | App update (reinstall) | fixed | the container moved; before decision 3: "Datenordner nicht erreichbar" and the welcome page; after: 13 sample tasks (iPad) and the hand-made tasks (iPhone) back, no notice |
  | 8 | iPad app bar | fixed | the desktop app bar sat in the status bar; after decision 6 the pills sit at 34 px, below it, and `elementFromPoint` hits the pill |
  | 9 | Settings, data page | pass | data page with backups and restore; no "Change folder", no "Im Finder zeigen"; no Keychain toast |

  Not exercised: touch drag between columns and the long-press card menu (synthetic pointer events do not open reka's menu, and real touches need `idb` or a person); export/import (the save dialog on iOS); rotation; the on-screen keyboard over the sheet.

- 2026-12-15: first device build and install on the user's iPhone 13 mini (iOS 27.2.1), Personal Team. Two failed builds before it worked: Developer Mode was off, then the device was not registered with the team (see Build and run).

## Follow-ups

- **On the device:** the real-touch checks above (drag between pages, long-press card menu), the keyboard over the sheet, export/import, rotation on an iPad.
- **Sync with the Mac:** the data file in iCloud Drive (an iCloud container entitlement, paid developer team) or a document picker with a security-scoped bookmark for a folder in Files (could be a Syncthing client's folder). Either way the Mac side must use the same folder; ADR 011's conflict safety already covers two writers.
- **Distribution:** TestFlight or ad hoc needs the paid program; agents never hold the certificates.
- **Token store on iOS:** the Keychain exists on iOS, so Todoist/Notion could work there (the `apple-native-keyring-store` crate is gated to macOS today).
