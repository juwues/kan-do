---
paths:
  - "src-tauri/**"
  - "tests/e2e/helpers/tauriStub.ts"
  - "tests/e2e/{desktop-*,feedback*,data-safety,data-settings,github-settings,settings-github-link,updates,whats-new}.spec.ts"
  - "tests/config/{tauri-*,csp-*}.test.ts"
  - "lib/feedback/**"
  - "components/feedback/**"
  - "composables/useFeedback.ts"
  - "composables/useElementPicker.ts"
  - "composables/useScreenshotCapture.ts"
  - "lib/dataBackendTauri.ts"
  - "app.vue"
  - "lib/nativeMenu.ts"
  - "composables/useNativeMenu.ts"
  - "plugins/desktop-shell.client.ts"
  - "lib/nowWindow.ts"
  - "lib/overlayWindow.ts"
  - "composables/useNowWindowSync.ts"
  - "components/overlay/**"
  - "pages/overlay.vue"
  - "components/AppShell.vue"
  - "tests/config/overlay-contract.test.ts"
  - "tests/e2e/now-window.spec.ts"
  - "lib/nativeContextMenu.ts"
  - "lib/nativeShortcuts.ts"
  - "assets/css/utilities.css"
---
# Desktop (Tauri) rules: desktop E2E stub, CSP, in-app feedback

Running the desktop app or rendering desktop-only pages: the `desktop-verify` skill. Data file and `cargo test`: `.claude/rules/persistence.md`. Held by tests: the stub covers every `generate_handler!` command (`tauri-stub-contract.test.ts`), CSP hosts (`tauri-csp.test.ts`, `web-csp.test.ts`), menu ids (`native-menu-contract.test.ts`), the drag region and its permission (`tauri-window-chrome.test.ts`), overlay plugins, `ensure_main_window` on every `data_*` command and the pill's size (`overlay-contract.test.ts`), no `stopPropagation` in the context-menu and shortcut listeners (`rule-contracts.test.ts`), no create, delete or text edit in the Reminders module (a unit test).

- **Desktop E2E**: specs fake IPC with `tests/e2e/helpers/tauriStub.ts` (`mockIPC` cannot run in `addInitScript`); a desktop spec that needs a board puts it into the stub's data envelope, which wins over seeded localStorage. Keep the stub in step with the Rust commands it fakes.
- **CSP** (ADR 012): a new host the *webview* calls needs `connect-src` in `csp` and `devCsp` (plus `capabilities/default.json` for the http plugin); GitHub and release hosts stay Rust-side. CSP breakage shows only in the built bundle.
- **In-app feedback** (ADR 010, ADR 014): the send routes are documented at `sendRoute` (`composables/useFeedback.ts`); the draft is memory-only; a screenshot masks `[data-private]` for the capture only; Rust pins the feedback token's writes to issues and the `feedback-assets` branch.
- **Native menu and window chrome** (ADR 018): a new menu item needs its id in Rust `MENU_ACTIONS` and `MENU_ACTION_IDS` and must not take a shortcut the web app handles. Desktop-only CSS keys on `html[data-shell="desktop"]`. A new full-screen layer sets `data-window-drag-layer` (the title-bar row drags through it, `lib/windowDrag.ts`); desktop content never sits in that row. The real menu bar contents are a manual check.
- **Floating Now window** (ADR 020, `src-tauri/src/overlay.rs`): the pill window never touches data: a new client plugin returns early on `isOverlayWindow()` or is listed in `overlay-contract.test.ts`; a new `data_*` command takes `window: tauri::Window` and calls `ensure_main_window`. Names shared with Rust live in `lib/nowWindow.ts`. Its position and the main window's state (`tauri-plugin-window-state`) are machine-local files in the app config dir, never the data file. The glass, drag and focus behaviour are a manual check.
- **Live Activity** (ADR 026, `src-tauri/live-activity/`, `src/live_activity.rs`): the default way to show the Jetzt task outside the app, the pill its fallback. Names shared by TypeScript, Rust and Swift: `live-activity-contract.test.ts`. Needs Xcode 27.3 and a bundled app (`scripts/live-activity.mjs`); `tauri dev` always shows the pill. Look and buttons are a manual check.
- **Native feel:** under the desktop marker text is `user-select: none` except fields and content marked `data-selectable`: mark any new text the user may copy (never `data-private`, that is the screenshot mask). The production-only shell block (`plugins/desktop-shell.client.ts`, `lib/nativeContextMenu.ts`, `lib/nativeShortcuts.ts`) cancels the browser menu and the reload, print and zoom chords; the zoom chords step "Größe der Anzeige" instead (`zoomShortcut`). Pressable controls show the arrow cursor (unlayered block in `utilities.css`, held by `tests/config/desktop-cursor.test.ts`); a new deliberate cursor joins the block's `:not()`.
- **Kan-do Next** (`docs/release.md` "Kan-do Next"): the internal test app, `KANDO_NEXT=1` plus `src-tauri/tauri.next.conf.json`. Code for it reads `__KANDO_NEXT__` directly (a literal, tree-shaken elsewhere); its menu item is an optional `MenuLabels` field, sent only by that build. Its scenarios and build notes never touch the Keychain: a Notion scenario's stub token stays in memory; `tests/config/dev-only-build-output.test.ts` holds that none of it ships elsewhere.
- **Apple Reminders** (ADR 022, `src-tauri/src/reminders.rs` module header): only `reminders_request_access` may prompt, nothing calls it at start. Agents never grant the permission or read real Reminders: `cargo test --lib reminders` plus `-- --ignored` (reads the status only).
- **Apple Intelligence** (ADR 023, `src-tauri/src/apple_intelligence.rs`, `swift/AppleIntelligence.swift`): Foundation Models is Swift-only, so `build.rs` compiles one Swift file into a static library, only when the SDK has the framework (else a stub answers unavailable; `KANDO_NO_APPLE_INTELLIGENCE=1` forces it). Keep `FoundationModels` weak-linked and every use behind `#available`. Prompt changes and the eval bench: `.claude/rules/ai.md` (the prompt is generated into Swift, never edited there). Real model: `cargo test --lib apple_intelligence -- --ignored`.
