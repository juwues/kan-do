# Releasing kan-do for Android (beta)

One command builds the arm64 APK on your Mac, signs it with **your release key** and publishes it as a GitHub **pre-release** of `juwues/kan-do`. There is no updater and no CI job for Android: you install an APK by hand, and a newer APK installs over the older one. Why Android exists and how it runs on the Boox: [the spike](features/android-boox-spike.md). The desktop release stays as it is: [docs/release.md](release.md).

> **One rule:** no agent ever generates, reads, copies, prints or stores the Android **release keystore** or its password (the same rule as the updater key and the Developer ID certificate in [docs/release.md](release.md)). You create it once (below). An agent may run `npm run android:release -- --dry-run` and, for a pre-release, `npm run android:release -- 0.27.0-beta.1` (one literal alpha or beta version; the guard hook refuses everything else). A stable Android release is not published by the script yet and is yours.

## One-time setup (you)

1. **Create the keystore.** It holds the key every Android release is signed with; keep it outside the repository:
   ```bash
   mkdir -p ~/.android
   /opt/homebrew/opt/openjdk@17/bin/keytool -genkeypair -v -storetype PKCS12 -keystore ~/.android/kan-do-release.keystore \
     -alias kan-do -keyalg RSA -keysize 4096 -validity 10000 -dname "CN=Kan-do, O=Kan-do, C=DE"
   ```
   `keytool` asks for a password twice (choose a strong one; the key uses the same password as the keystore). `keytool` ships with the Homebrew JDK that `scripts/android-env.sh` uses; it is keg-only, so call it by its full path (a bare `keytool` hits the macOS stub, "Unable to locate a Java Runtime"; `brew install openjdk@17` if missing).
2. **Store the password in the Keychain** (the release script reads it from there; it is never printed or written to disk):
   ```bash
   security add-generic-password -a "$USER" -s kan-do-android-keystore-password -w   # prompts for the password
   ```
   Alternatively export `KANDO_ANDROID_KEYSTORE_PASSWORD` for the run; a value already set wins over the Keychain. A keystore elsewhere or under another alias: `KANDO_ANDROID_KEYSTORE=<path>` and `KANDO_ANDROID_KEY_ALIAS=<alias>` (defaults: `~/.android/kan-do-release.keystore`, `kan-do`).
3. **Back the keystore up a second time** (the file and its password, in a password manager or an encrypted disk image). **If the key is lost, there are no more updates:** Android only installs an APK over an installed app when both are signed with the same key. You would have to uninstall the app on every device and install a new build signed with a new key (your data file in the sync folder survives, [see below](#what-an-uninstall-keeps)). There is no recovery, and nobody else can create the same key.
4. **Check the key** (and note the fingerprint; every release page prints the same digest):
   ```bash
   /opt/homebrew/opt/openjdk@17/bin/keytool -list -v -keystore ~/.android/kan-do-release.keystore -alias kan-do | grep SHA256
   ```
5. **Toolchain and GitHub:** the Android build needs what `scripts/android-env.sh` lists (JDK 17, Android SDK with build-tools and NDK, the Rust Android target) and `gh auth login` (an account with push access to `juwues/kan-do`). The preflight checks for `apksigner`, `zipalign`, `aapt2` and `keytool`.

## Versions, tags and names

| | Scheme | Example |
|---|---|---|
| Release version | `X.Y.Z-beta.N` (or `-alpha.N`); `X.Y.Z` is stable (not published by the script yet). `X.Y.Z` must equal the app version in `package.json` and `tauri.conf.json` on `main`: the APK is built from that tree and no version file is bumped. | `0.27.0-beta.1` |
| Git tag and release | `android-v<version>`, a GitHub **pre-release**, never "Latest" | `android-v0.27.0-beta.1` |
| APK asset | `kan-do_<X.Y.Z>_android-beta<N>.apk` (`-alpha<N>`; stable `kan-do_<X.Y.Z>_android.apk`) | `kan-do_0.27.0_android-beta1.apk` |
| `versionName` (what Android settings show) | the release version | `0.27.0-beta.1` |
| `versionCode` | `(major * 1000000 + minor * 1000 + patch) * 100 + slot`; slot: alpha.N = N (1 to 29), beta.N = 30 + N (N 1 to 60), stable = 99 | beta.1 of 0.27.0 = `2700031` |

How Tauri sets these: it writes `versionName` from `version` in `tauri.conf.json` and, unless `bundle.android.versionCode` says otherwise, `versionCode = major * 1000000 + minor * 1000 + patch` (26000 for 0.26.0, what the debug-signed spike APK carries). The release overrides the code (`--config '{"bundle":{"android":{"versionCode":N}}}'`) and the name (`KANDO_ANDROID_VERSION_NAME`, read by `src-tauri/gen/android/app/build.gradle.kts`), and checks the built APK with `aapt2 dump badging` before signing. The compiled app keeps the plain desktop version (it stamps that into the data file and uses it for "What's new"), so a beta never looks like a pre-release version to the app. The scheme guarantees: alpha < beta < stable within one app version, every beta number is higher than the last, and any later app version is above every stage of an earlier one (the preflight refuses a code that is not higher than a published Android release). It is above 26000, so it installs over today's debug-signed build as an update only if the signature matches, [which it does not](#first-install-over-the-debug-signed-spike-build).

## Release notes

`release-notes/android/<version>.md`, one per Android release, the same Highlights format as the desktop files (`release-notes/README.md`, "Android") with a `Stage: beta` (or `alpha`) line under `## Fixes`. The text verbatim is the release body; the script appends the APK's SHA-256 and the signing certificate's SHA-256 (both public). The app never reads these files: it bundles only `release-notes/[0-9]*.md`.

## Releasing

1. On `main`, up to date with `origin/main`, clean tree, with `release-notes/android/<version>.md` merged.
2. Rehearse (no keystore needed; refusals are listed but do not stop a dry run):
   ```bash
   npm run android:release -- 0.27.0-beta.1 --dry-run
   ```
   The `--` matters: without it npm swallows the flag (the script still treats that as a dry run). It prints the preflight and every command it would run, builds, signs and uploads nothing.
3. Release:
   ```bash
   npm run android:release -- 0.27.0-beta.1
   ```
   It prints the URL of the published release at the end.

**What the script does.** (1) Preflight, one message per refusal: not on `main`, dirty tree, behind `origin/main`, version malformed or a stable one, version not equal to the app version, `versionCode` not higher than a published Android release, tag or release already taken, `gh` not authenticated, notes missing or without the matching `Stage:` line, build tools missing, keystore file or password missing. (2) `npm run verify` (`--skip-verify` skips only that; the full E2E suite is not repeated: it runs on `main` and in the merge gate). (3) `keytool -list` opens the keystore with the password: a wrong password fails now, not after the build. (4) `scripts/android-build.sh` with the `versionCode` override (the existing build, debug-signed intermediate); the APK must report the expected `versionCode`, `versionName`, the application id and arm64-only. (5) `zipalign`, then `apksigner sign` with the release keystore, then `zipalign -c` and `apksigner verify --print-certs`; the script requires a valid v2 or v3 signature, one signer and **not** the debug certificate, and prints only the certificate's SHA-256 digest. (6) A **draft** pre-release is created on the current commit, the APK is uploaded and read back (name, `uploaded`, size), and only then published with `--prerelease --latest=false`; finally it checks that `releases/latest` still names a desktop release.

**Secrets.** The keystore password goes to exactly two children (`keytool -list` and `apksigner sign`), by the variable name (`--ks-pass env:KANDO_ANDROID_KEYSTORE_PASSWORD`, never as an argument, so it is not in `ps` or in a log). The build (npm, Gradle, every `build.rs`) and every other child get the release script's neutral environment (`scripts/release/signing.mjs`: no password, no token); `gh` alone gets the GitHub token. The release key never appears in Gradle: `build.gradle.kts` signs the intermediate with the debug key and the script re-signs.

### Why it cannot disturb the desktop

- **Tag.** `android-v...` does not match `v*.*.*`, so `.github/workflows/release.yml` (`tags: ['v*.*.*']`) does not run, and `scripts/release.mjs` (`git tag --list 'v*'`, exact `v<version>` release lookup) never sees it. No other workflow has a tag trigger (`grep -n tags .github/workflows/*.yml`), so creating the tag starts nothing else.
- **Updater and download link.** The desktop updater calls `GET /repos/juwues/kan-do/releases/latest` (`src-tauri/src/updater.rs`), the web `/welcome` links to `releases/latest` (`lib/appDownload.ts`). GitHub's documented behaviour: this endpoint and page return the newest release that is neither a draft nor a **pre-release**; the script also passes `--latest=false` and, after publishing, reads `releases/latest` and turns the release back into a draft if it names the Android tag. The first Android release is the proof on the live repository: afterwards `gh api repos/juwues/kan-do/releases/latest --jq .tag_name` must still print the desktop version (the script prints this line). The desktop releases are not pre-releases (`prerelease: false` today), so nothing changes for them. `latest.json` is an asset of the latest desktop release only; the Android release carries one `.apk`.
- **Web.** No `web-deploy` runs; `production` moves only through `scripts/release.mjs` and `npm run web:deploy`.
- **Repository.** No version bump, no commit, no push by the script.

## Installing on the Boox

You need the APK from the release page (`kan-do_<X.Y.Z>_android-beta<N>.apk`). The Boox sits in an isolated network, so the simplest way is by USB with adb from the Mac (`/opt/homebrew/bin/adb`):

```bash
adb install -r kan-do_0.27.0_android-beta1.apk
```

Or copy the file to the Boox (USB, or a Syncthing folder) and open it in the file manager; allow "Install unknown apps" for that file manager once.

1. **Unfreeze.** Onyx freezes sideloaded apps at boot (and froze kan-do right after an install). Long-press the app icon in the launcher and choose **Unfreeze** (a frozen app offers "Unfreeze", a normal one "Freeze"); from then on kan-do is off the auto-freeze list. If it was frozen anyway: `adb shell pm enable io.github.jaylouiz.kando`.
2. **Display.** Per-app Onyx settings the spike chose (EinkWise): Layout "Universal", refresh mode Speed, High Contrast on. The app turns its own e-ink mode (no motion, stronger lines) on by itself.
3. **Data folder permission.** On first start the app uses a private folder. To keep the data in a folder a sync app can see: *Settings* -> *Data* -> *Change folder*. Confirm the question about "All files access" (the system page opens; switch it on for kan-do and go back), tap *Change folder* again and answer the path prompt (empty takes `/storage/emulated/0/Kan-do`). If the folder already holds a data file, choose *Use the existing data*; if it is empty, *Copy my data here*. The permission is needed once; an uninstall revokes it.

Syncing that folder with the Mac (Syncthing) and its limits are in the spike's verdict.

## Upgrading

Install the next APK over the old one (`adb install -r <apk>`, or open the file): same package, same release key, a higher `versionCode`. Data and settings stay; the data location, the permission and the unfreeze setting stay too. A downgrade is refused by Android (uninstall first). There is no in-app update on Android: the *App update* entry is hidden, the build has no updater.

### First install over the debug-signed spike build

The build on the Boox today is signed with the debug key. Android refuses an APK with a different signature over an installed app ("App not installed" / `INSTALL_FAILED_UPDATE_INCOMPATIBLE`), so the **first release-signed install needs an uninstall first**, once (`adb uninstall io.github.jaylouiz.kando`, or long-press the icon in the launcher). Every later release installs as an update.

#### What an uninstall keeps

Read from the code, not assumed:

- **Kept:** the data file, `/storage/emulated/0/Kan-do/kan-do-data.json` and its `backups/` subfolder. They are on shared storage, outside the app's private area, which is the only part Android removes on uninstall; Syncthing-Fork's copy and the server's are untouched. All tasks, the board and every setting that lives in the data file (`PERSISTED_KEYS` in `lib/dataStorage.ts`) are in it.
- **Lost:** everything private to the app. (1) The pointer to the data folder (`data-location.json` in the app's config dir, `src-tauri/src/data_file.rs`): the new install starts in the default private folder with the welcome flow, and shows an empty board until you point it back (steps in [Installing](#installing-on-the-boox), step 3: *Change folder*, same path, *Use the existing data*). (2) The `localStorage` of the webview, which holds the per-device values outside the data file: the language (`kando-locale`), the e-ink switch (`kando-eink`; on again by default on Android), the "What's new" bookmark (`kando-last-seen-version`) and a few interface choices (`kando-classic-scrollbar`, `kando-data-auto-reload`, ...). (3) The "All files access" permission, and most likely the Onyx unfreeze entry (do it again after the install).
- **Order that loses nothing:** make sure Syncthing has synced (or copy the file off with adb), uninstall, install the release APK, grant the permission, point the app at the folder with *Use the existing data*. Do not choose *Copy my data here and replace the existing data* from the first-start private folder: it would overwrite the real file with the empty one (a copy would stay in `backups/`).

## Stable

The script publishes only alpha and beta. A stable Android release is a decision first: it would be a normal (non-pre-release) release, and `releases/latest` must keep naming a desktop release for the updater and the download link, even though `--latest=false` is passed (or the updater learns about platforms). Until that is decided and written down here, `npm run android:release -- 0.27.0` is refused by the preflight.

## Recovery

- **The script failed before publishing.** Nothing is public. A draft may be left on GitHub; fix the cause and re-run the **same command**: it deletes the stale draft of that tag and recreates it.
- **"Release refused".** Fix what the message says.
- **A published beta is broken.** Do not edit it. Release the next beta number (`-beta.2`). A pre-release can also be deleted (`gh release delete android-v0.27.0-beta.1 --cleanup-tag`), which does not recall installed copies.
- **Wrong keystore password.** `keytool could not open ...`: fix the Keychain item (`security add-generic-password -U -a "$USER" -s kan-do-android-keystore-password -w`) or the variable.
- **Key lost.** See setup step 3.

## Where things live

| What | Where |
|---|---|
| Release script | `scripts/android-release.mjs`, helpers in `scripts/release/android.mjs`, tests `tests/scripts/android-release.test.ts` |
| Build and environment | `scripts/android-build.sh`, `scripts/android-env.sh`, `src-tauri/tauri.android.conf.json`, `src-tauri/gen/android/` |
| Release notes | `release-notes/android/<version>.md` |
| Guard hook | `.claude/hooks/guard-commands.pl` (an agent: dry run or one literal alpha/beta version) |
