---
paths:
  - "src-tauri/src/ios_*.rs"
  - "src-tauri/src/mobile.rs"
  - "src-tauri/gen/apple/**"
  - "src-tauri/gen/android/**"
  - "src-tauri/tauri.ios.conf.json"
  - "src-tauri/tauri.android.conf.json"
  - "scripts/ios-*"
  - "scripts/android-*"
  - "plugins/desktop-shell.client.ts"
  - "lib/androidStorage.ts"
  - "assets/css/eink.css"
---

# Native mobile (iOS, Android)

These paths are `WF_NATIVE_MOBILE_GLOBS` in `.claude/issue-workflow.sh`, the one list shared by this rule, the iOS proof check and the device check; add a path there and here together (`tests/scripts/native-mobile-wiring.test.ts` fails otherwise). The how (builds, proofs, touch, devices) is the skill `mobile-verify`; the decisions and the log are `docs/features/ios-spike.md` and `docs/features/android-boox-spike.md`.

- **Signing material is off limits** for an agent: keystores, certificates, provisioning profiles, the updater key. `tauri ios build` writes the Personal Team into `src-tauri/gen/apple/app.xcodeproj/project.pbxproj`: that line is never committed (`git checkout` the file after a device build).
- **The daily app `io.github.jaylouiz.kando` is never touched** by a dev build, deploy or touch test, and is never uninstalled or cleared (user, 2026-12-16). Dev builds and tests use Kan-do Dev, `io.github.jaylouiz.kando.dev` (#1308); `npm run touch` and `npm run devices:deploy` enforce it, a hand-made `adb` or `xcrun devicectl` command must too. Only allow-listed devices (`~/.config/kan-do/devices`).
- **wry creates the web view with the root `WKScrollView` `bounces = false`**, and WebKit rewrites it only when `overscroll-behavior` changes: that is why `src-tauri/src/ios_scroll.rs` sets it once at start. Rubber-banding is a native property: change `ios_scroll.rs` or the `overscroll-behavior` rules together and prove them on the iPhone and the iPad simulator.
- **`data-platform`** (`ios` or `android`, plus the shared `data-shell="desktop"`) is set on the root in `plugins/desktop-shell.client.ts`, from `window.__KANDO_PLATFORM__` that the Rust plugin `kando-platform` injects (never the user agent: an iPad says "Macintosh"). Platform styles key on that attribute (`assets/css/utilities.css`, `assets/css/eink.css` under `html[data-eink]`), not on a media query or `navigator`. Android's e-ink mode is a token override layer only; no new palette.
- **A computed style is no proof of native behaviour** (#1270 passed on the phone, the iPad did not bounce at all, #1300). A change here is proven by the `## iOS native proof` tables and real touch, not by an E2E spec: no E2E spec runs native code.
- After editing `src-tauri/gen/apple/project.yml`, run `mkdir -p Externals assets` and `xcodegen generate` in `src-tauri/gen/apple`, then `git checkout app_iOS/Info.plist` (generate rewrites it and drops the Reminders keys and display name).
