---
name: mobile-verify
description: Verify kan-do on iOS and Android as an agent - pick the proof for a change (web, shared CSS, native file, Rust), build the iOS simulator app, run the iPhone + iPad native-scroll proof, drive real touch on a simulator or the Boox, deploy Kan-do Dev to the user's devices, and run the device-check helper. Use when a change touches a native-mobile file (`WF_NATIVE_MOBILE_GLOBS` in `.claude/issue-workflow.sh`), a `data-platform` CSS rule or the e-ink mode, or when a PR needs a device check.
---

# Mobile verify

The mobile apps are the same web app in a Tauri shell (one codebase, shared CSS), so a change is proven by what it touches,
not by platform. Invariants for editing the native files: `.claude/rules/native-platforms.md`. One-time setup, device facts
and quirks: [reference.md](reference.md) (read it when a step below says so). Decisions and the log:
`docs/features/ios-spike.md`, `docs/features/android-boox-spike.md`.

## Never

- Touch the daily app `io.github.jaylouiz.kando`: no dev build, deploy or touch test targets it, never uninstall or clear it.
  Dev builds, deploys and touch tests use Kan-do Dev, `io.github.jaylouiz.kando.dev`.
- Touch signing material (keystores, certificates, profiles, the updater key) or commit the team line of `project.pbxproj`.
- Use a device that is not on the allow-list (`~/.config/kan-do/devices`) or a physical iPhone/iPad for touch (idb has no touch for one).
- Stop another worker's simulator, emulator, Gradle or Xcode build; stop only what you started, by PID or UDID.
- Point any build at the Boox's Syncthing folder `/storage/emulated/0/Kan-do`.

## 1. Which proof for which change

| The change | Proof |
|---|---|
| Web-only (components, store, copy) | The E2E gate and the usual design checks; no device |
| Shared CSS or a `data-platform` rule (`assets/css/utilities.css`, `eink.css`) | iOS scroll table (section 2), plus the E2E specs the gate selects; e-ink: section 5 |
| `src-tauri/src/ios_*.rs`, `gen/apple`, `tauri.ios.conf.json`, `scripts/ios-*` | iOS simulator build, scroll table on iPhone and iPad, real touch if gestures are involved |
| `src-tauri/src/mobile.rs`, `gen/android`, `tauri.android.conf.json`, `scripts/android-*`, `lib/androidStorage.ts` | `npm run android:build` compiles; an emulator or the allow-listed Boox for behaviour (section 3); `iOS native proof: n/a (Android only)` |
| Rust shared with desktop (`src-tauri/**`) | `cargo test --lib` (`.claude/rules/persistence.md`), then the platform rows above |
| Gesture, drag, scroll or bounce behaviour | Real touch (section 2/3). A computed style is no proof of native behaviour |

A diff that touches the native-mobile list carries `## iOS native proof` in the PR body (both tables), or the single line
`iOS native proof: n/a (<reason>)`; `wf_pr_body_check` refuses a body without it. No E2E spec runs native code.

## 2. iOS (simulator)

- Build: `npm run ios:build` builds the simulator app (arm64, debug) and installs and starts it on every booted simulator;
  `-- --no-install` only builds. Env and one-time tools: `scripts/ios-env.sh`, reference.md "iOS setup".
- Scroll proof (#1310): `npm run ios:scrollviews` (`bash scripts/ios-scrollviews.sh --help`). It picks or boots an iPhone and an
  iPad simulator (`iPhone 17`, `iPad Pro 11-inch (M5)`), installs the build on each by UDID, reads the root `WKScrollView`
  and every `WKChildScrollView` with `lldb` and prints one table per device; paste both into the PR body under
  `## iOS native proof`. `--build` builds first, `--no-install` reuses the installed app, `--save <file>` keeps the tables,
  `--before <file>` prints the difference to a table saved from `main` (so a PR costs one build, not two).
- Real touch (#1309): `npm run touch -- ios <tap|hold|swipe|drag> <x> <y> [<x2> <y2>] [--ms n] [--device <udid>]` and
  `... ios shot <file.png>` (usage: `node scripts/touch.mjs --help`). Coordinates are **points** (a screenshot is points x 3).
  A card drag is `drag` (press 0.7 s, then the move); a plain `swipe` scrolls the page and starts no card drag; `hold` is a long
  press. A move between phone pages is not provable with one gesture; the iPad shows the columns side by side. The wrapper
  never boots or stops a simulator and takes the one booted simulator (an iPhone first). idb install and cleanup:
  reference.md "idb".
- Driving without touch: `xcrun simctl boot|install|launch|terminate`, `xcrun simctl io <udid> screenshot`; the web view
  through WebKit's inspector proxy (reference.md "WebKit inspector").

## 3. Android (emulator, Boox)

- Build: `npm run android:build` builds the arm64 release APK, signed with the debug keystore (never a release key), and
  prints its path. First build about 6 min, rebuilds about 1 min. Toolchain and env: `scripts/android-env.sh`, reference.md
  "Android setup". `npm run android:release` is the user's release path (`docs/release-android.md`): never run it.
- Emulator (arm64, API 32 `google_apis` image): give yours its own adb server (`ANDROID_ADB_SERVER_PORT=<free port>`) so you never see or stop another worker's devices.
- Real touch (#1309): `npm run touch -- android <tap|hold|swipe|drag|shot> …` through `adb shell input`, coordinates are screenshot
  pixels (1860 x 2480 on the Boox). It works only on an allow-listed device or an emulator, and only while Kan-do Dev is in
  front: the foreground is read before every input and the daily app is refused. A card drag is `drag` (`input draganddrop`
  over 1000 ms); a 0.9 s hold opens the card menu. DOM checks: `adb forward tcp:<port> localabstract:webview_devtools_remote_<pid>`.
- The Boox is connected by USB by the user; its facts and quirks (auto-freeze, Syncthing) are in reference.md "Boox".

## 4. Kan-do Dev on the devices (#1308)

`npm run devices:deploy` builds `main` (or `-- --ref <pr|sha|origin/branch>`) in its own cached worktree and installs
Kan-do Dev on every present allow-listed device; `-- --dry-run` prints the devices and the plan and builds nothing,
`--platform ios|android`, `--launch`, `--foreground`. It never builds or installs the daily app, never uninstalls, never
touches signing. After a merge that touches the native-mobile list the coordinator's after-merge step starts it. One-time
steps and limits: `docs/release.md` "Kan-do Dev (devices)". Its data is disposable and stays in the app's private folder.

## 5. E-ink (Boox)

E-ink mode (`html[data-eink]`, `utils/eink.ts`, `assets/css/eink.css`, DESIGN.md "E-ink mode") is automatic in the Android build;
`?eink=1` or the setting switches it on in a browser. It is an override layer: no motion (`transition-duration` 0,
`prefers-reduced-motion` true, `document.getAnimations()` empty), stronger lines, no low-contrast greys, shadows or translucent
tints as the only cue (an e-ink panel shows about 16 greys). Check a change in a browser first (`?eink=1`) at 881 x 639 (the Boox in landscape) and about 661 px wide (portrait, phone layout); ghosting and refresh can only be judged by eye on the device, so say so in the PR rather than claim it.
A stepped spinner is accepted. Screenshots: `npm run touch -- android shot <file>` or `adb exec-out screencap -p`.

## 6. Device check (the helper of a lead)

The device-check helper of agent-workflow runs this section after the lead's `device-check.sh due <pr>` said `due:` (a changed file
matches `WF_DEVICE_GLOBS`). It holds the machine's device lock (`device-check.sh lock`) and unlocks it at the end, also after a failure.
No code edits, commits or pushes; leave no tracked build output. Matrix (the profile's "Devices"): an iPhone and an iPad
simulator; an Android emulator or the allow-listed Boox, and only Kan-do Dev on devices.

| Device | Check | How |
|---|---|---|
| iPhone 17, iPad Pro 11 simulators | builds, starts, scroll views as the PR claims | `npm run ios:build`, `npm run ios:scrollviews` (both tables; compare with a `--before` table of `main` when the PR changes scrolling) |
| the same, when the diff touches gestures | the gesture works | `npm run touch -- ios drag`, `swipe` or `hold`, and `shot`; screenshots before and after |
| Android emulator or Boox | the APK builds, starts and shows the board | `npm run android:build`; install only on an emulator or through `npm run devices:deploy -- --ref <pr>`; `npm run touch -- android shot <file>` |

Write the rows into `## Device check` (`Device | Check | Result | Evidence`, one line of evidence: the table row or a screenshot
path). `blocked (<reason>)` instead of a result when: no simulator runtime or Xcode account, the device is absent, locked or not on
the allow-list, the lock is busy after the wait, or a tool is missing (`idb`, `adb`). Never fix the cause by installing signing or
registering a device; say what the user must do (reference.md lists the one-time steps).
