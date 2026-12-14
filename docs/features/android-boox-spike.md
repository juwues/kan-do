# Spike: kan-do on Android (Boox Go 10.3, e-ink)

Status: in progress (branch `juwues/Android-build`, started 2026-12-14). Goal: find out whether the desktop app runs as an Android build on the Boox Go 10.3 (Gen 1), with the same experience, reduced motion and, where cheap, higher contrast; data shared with the Mac through a network share. If it runs well it becomes a regular release artifact on GitHub (a later step, not part of the spike).

## Target device (verified facts, `~/dev-workspace/boox/`)

| | |
|---|---|
| Android | 12 (API 32), `arm64-v8a` only |
| Screen | 10.3" e-ink, 1404 × 1872 px, density 300 → about 749 × 998 CSS px portrait (998 × 749 landscape) |
| WebView | `com.google.android.webview` (updatable Chromium); Google Play services removed |
| Network | isolated `Robo-AP` hotspot (192.168.42.12); only `tcp/22000` (Syncthing) reaches the home server |
| Sync app | Syncthing-Fork (`com.github.catfriend1.syncthingfork`), exempted from Onyx auto-freeze |
| Quirk | Onyx auto-freezes sideloaded apps at boot; an app without background work (kan-do) just thaws on tap |

ADB: the user connects the device by USB to the Mac when an install is needed (`/opt/homebrew/bin/adb`).

## Decisions (coordinator, judged; revisit only with new evidence)

1. **Tauri 2 Android target**, not a separate wrapper. Same Nuxt SPA (`npm run generate`), same Rust data file with its conflict safety (ADR 008/011). Desktop-only plugins are already gated by `cfg(desktop)` / the non-mobile target table in `Cargo.toml`; macOS-only modules stay `cfg(target_os = "macos")`. The macOS build must stay unchanged.
2. **Sync = the data file in a Syncthing folder.** "Network share" on this device can only mean Syncthing (the hotspot blocks SMB). Topology: Mac → SMB share `/Volumes/nas/...` (already mounted, `//Samba@home-server/nas`) = server path `/mnt/ext-ssd/nas/...` ↔ Syncthing (server, `sendreceive`) ↔ Boox Syncthing-Fork ↔ `/storage/emulated/0/Kan-do/`. kan-do already detects Syncthing `.sync-conflict-` copies (ADR 011); the hash guard turns concurrent edits into the two-version choice. `.stignore` excludes `.kan-do-data.json.tmp*`.
3. **Android data folder = a plain filesystem path** on shared storage, with "All files access" (`MANAGE_EXTERNAL_STORAGE`, fine for a sideloaded app, no Play policy). Rust keeps `std::fs`; no SAF/content-URI layer. The folder picker maps a SAF tree URI of primary storage to its path, or offers a path field; the worker judges.
4. **Android has no Keychain.** Spike target is the Local board. Tokens (Todoist/Notion) may go to an app-private file (sandboxed, never the synced folder) if cheap; otherwise integrations stay off on Android and that is a documented limit. An Android build must never mark a shared source `broken` into the synced file just because it has no token.
5. **E-ink display mode** (one mode, two effects): *reduced motion* (everything the app does under `prefers-reduced-motion: reduce`, plus JS-driven motion) and *higher contrast* (text and borders to the strongest tokens, no low-contrast greys, no shadows or translucent overlays as the only cue). Turned on automatically in the Android build, testable on web/desktop with a switch (`?eink=1` or a setting). Token overrides only, no new palette; recorded in DESIGN.md as an agent-decided record.
6. **Signing:** the spike ships a debug-keystore-signed release APK (arm64). A release keystore and the GitHub release job are a follow-up the user decides on (agents never create or hold release signing keys).

## Phases

| Phase | Work | Who | Done when |
|---|---|---|---|
| 1a | Toolchain (JDK 17, Android SDK + NDK, Rust `aarch64-linux-android`), `tauri android init`, Android config overlay, compile, data folder on Android, lifecycle flush (app paused/stopped) | Worker A | a signed arm64 APK builds; `cargo test` and the macOS build still pass |
| 1b | E-ink display mode (frontend) | Worker B (own worktree) | mode switch works in the browser at 749×998 and 998×749; `npm run verify` green; screenshots |
| 2 | Install on the Boox, smoke test (board, drag, sheet, Jetzt timer, mobile swipe), screenshots via `adb exec-out screencap`, e-ink judgement and fixes | Coordinator + worker | works on the device; findings fixed or listed |
| 3 | Sync: Syncthing folder on server + device, test folder on Mac share, two-device edit and conflict round trip | Worker | an edit on one side shows on the other; a concurrent edit ends in the two-version choice, nothing lost |
| 4 | Report: feasibility verdict, limits, release follow-up (keystore, CI job, release notes) | Coordinator | report to the user; follow-ups as issues |

The user's real Mac data folder is never moved or pointed at during the spike; sync tests use a separate test folder (`Kan-do-spike`).

## Log

- 2026-12-14: plan written.
