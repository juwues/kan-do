# ADR 025: A Mac App Store build from the same code, with its own iCloud folder

## Status

Accepted (2026-12-29, requested by the maintainer, who also chose the bundle id). The id cannot change once the App Store Connect record exists.

## Context

The desktop app ships as a notarized DMG with its own updater (ADR 009, 013). The Mac App Store asks for something else: the App Sandbox, public APIs only, no self-updater (guidelines 2.4.5, 2.5.1). And a second device should share the board without the user having to find a synced folder first; the custom data folder (ADR 008) stays.

## Decision

- **One Cargo feature, no fork.** The default feature `direct` holds what the store forbids: the updater and single-instance plugins, web inspector (`tauri/devtools`), the private WebKit and AppKit selectors (120 Hz, the pill's `_setPreventsActivation:`), the pill's transparent web view, and starting `gh`. The store build is `--no-default-features`; Rust reads `crate::APP_STORE`, the page `isAppStoreApp()` (`window.__KANDO_APP_STORE__`). Every other build keeps the default features and does not change.
- **Packaging is an overlay.** `src-tauri/app-store/` (config, entitlements, Info.plist) on top of `tauri.conf.json`, like Kan-do Next; `npm run app-store` builds, signs, checks the bundle and packs the `.pkg`. Uploading stays a manual step of the maintainer (since ADR 027 also from GitHub, after his approval).
- **Sync is the app's own folder in iCloud Drive**, not a new sync protocol: container `iCloud.io.github.jaylouiz.kando`, its `Documents` folder, public, so it shows as "Kan-do" in iCloud Drive. The existing data file engine runs on it unchanged (conflicts, backups, upload state; ADR 008, 011). `data-location.json` stores a marker in the bookmark's place (`mac_folder::ICLOUD_BOOKMARK`), resolved at every launch before the first read. The direct Mac app and the iPhone and iPad app reach the same folder through "Ordner ändern…".
- **iCloud is an offer.** One tick in the first run (off by default), one button in the settings, and "Board aus iCloud öffnen" on a Mac whose iCloud already holds a board. A board in iCloud always wins over a first run; an existing board asks.
- **A custom folder keeps its access** over a restart through a security-scoped bookmark. Files are read and written with file coordination, and an offloaded file is downloaded, as on iOS.
- **Its own identity.** Bundle id `io.github.jaylouiz.kando`, the one of the iPhone and iPad app: one store listing can cover all of them later, and the direct app stays installable beside it. So the store app starts with its own container and Keychain entries.
- **No automatic move from the direct app.** The sandbox offers `container-migration.plist`, but it *moves* files and would empty a working app. The way over is choosing the same folder, or export and import; API tokens are entered again.

## Consequences

- In the store build the board renders at 60 Hz, and the floating Now window is opaque instead of glass; pressing it may bring Kan-do to the front.
- Both apps at once on one folder behave like two devices: the conflict handling decides.
- iCloud needs the provisioning profile, so an ad-hoc build (`--local`) shows it as switched off. The iCloud path can only be proven with the maintainer's certificate.
- A folder change on two devices within iCloud's delay can produce a conflict copy; nothing is lost (ADR 011).
- Rejected: CloudKit records (a second data model and a merge engine beside the working one), and Apple's key-value store (1 MB in total).

Steps and store texts: [docs/app-store.md](../app-store.md).
