# Releasing kan-do (desktop)

One command publishes a release from your Mac, and the installed app finds it on the public `juwues/kan-do` repository (no token needed), asks you, saves your data, installs it and relaunches. Decisions and rationale: [ADR 009](adr/009-release-pipeline-and-updater.md). Epic: #221, issue #225.

> **One rule:** no agent ever generates, reads, copies or stores the updater signing key or its password, the Developer ID certificate (`.p12`) or the notarization credentials, and no agent triggers the release workflow or runs a **stable** release (#413 follow-up: the user's decision of 2026-11-17). An agent may run `npm run release <version> -- --dry-run` and, for a pre-release, `npm run release <version> -- --stage alpha|beta` (named explicitly; the guard hook refuses a missing or `stable` stage). Everything else of this document, and every secret, is yours.

The Mac App Store version is a separate build: [docs/app-store.md](app-store.md).

## One-time setup (you)

1. **Signing key.** Generate it with a password:
   ```bash
   npm run tauri -- signer generate -w ~/.tauri/kan-do-updater.key
   ```
   This writes the private key to that file and prints the **public** key (also in `~/.tauri/kan-do-updater.key.pub`).
2. **Store the key and its password in the Keychain** (the release script reads them from there; they are never printed or written to disk by the script):
   ```bash
   security add-generic-password -a "$USER" -s kan-do-updater-key -w "$(cat ~/.tauri/kan-do-updater.key)"
   security add-generic-password -a "$USER" -s kan-do-updater-key-password -w   # prompts for the password
   ```
   Alternatively export `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` for the run; values already set win over the Keychain.
3. **Back the key up a second time** (password manager, encrypted disk image, ...). **If the key is lost, installed apps can no longer verify updates**: you would have to generate a new key, put the new public key into the app and reinstall by hand everywhere. There is no recovery.
4. **Paste the public key** into `src-tauri/tauri.conf.json` as `plugins.updater.pubkey` (replacing `REPLACE_WITH_UPDATER_PUBLIC_KEY`) and commit it to `main`. Until then the app reports "Updates sind in diesem Build nicht eingerichtet" and the release script refuses.
5. **GitHub CLI:** `gh auth login` (the account needs push access to `juwues/kan-do`).
6. **Tauri CLI >= 2.11.5.** Older versions do not record the version in the update signature, and the app (`requireSignedVersion`) would refuse every update. Check with `cargo tauri --version`; install or upgrade with:
   ```bash
   cargo install tauri-cli --version "^2" --locked
   ```
   The release script checks this in the preflight, before the build, and refuses with that command.
7. **Updates token for the app (optional):** the repository is public, so the app checks for updates without a token (unauthenticated, 60 GitHub API requests per hour and IP; a limit shows "try later"). If you want more headroom, open *GitHub-Zugriff* (`/settings/github`) in the desktop app and paste a fine-grained token for `juwues/kan-do` with **Contents: read** only; it is then sent with every check.

## Developer ID signing and notarization (optional)

By default a release is **ad-hoc signed** (`signingIdentity: "-"` in `tauri.conf.json`): it runs, but a first install needs right-click → *Open*, and macOS asks for Keychain access again after every update, because Keychain items are tied to the app's code identity and an ad-hoc identity changes with every build. A **Developer ID Application** certificate plus **notarization** fixes both. It needs the Apple Developer Program (paid). Decisions: [ADR 013](adr/013-signing-notarization-and-ci-release.md); issue #228 phase 2.

Nothing about this is committed: the repository keeps `-`, and the script switches to Developer ID only when `APPLE_SIGNING_IDENTITY` is set. Everything below is yours; agents run `--dry-run`, which reports the state without any credential, and alpha or beta releases, which use the credentials already in your environment without ever reading or printing them.

1. **Enrol** in the Apple Developer Program and note your **Team ID** (developer.apple.com → Membership).
2. **Create the certificate.** Keychain Access → *Certificate Assistant* → *Request a Certificate from a Certificate Authority* (save to disk), then developer.apple.com → *Certificates* → **Developer ID Application**, upload the request, download the `.cer` and double-click it. Check:
   ```bash
   security find-identity -v -p codesigning
   # 1) 0123...  "Developer ID Application: Your Name (TEAMID)"
   ```
3. **Back the certificate up.** Keychain Access → *My Certificates* → export the certificate **with its private key** as `.p12` with a strong password; keep it in your password manager or an encrypted disk image. The private key exists only on this Mac until you do; Apple cannot give it back. (You also need this `.p12` for [CI](#ci-release).)
4. **Create a notarization API key** (recommended over an Apple ID password): App Store Connect → *Users and Access* → *Integrations* → *Team Keys* → new key with the **Developer** role. Note the **Issuer ID** (top of the page) and the **Key ID**; download `AuthKey_<KEYID>.p8` **once** (Apple offers it only once; back it up like the `.p12`). Keep it outside the repository, for example `~/.appstoreconnect/private_keys/`.
5. **Give the script the credentials.** The environment wins over the Keychain:
   ```bash
   export APPLE_SIGNING_IDENTITY="Developer ID Application: Your Name (TEAMID)"
   export APPLE_API_KEY_PATH="$HOME/.appstoreconnect/private_keys/AuthKey_<KEYID>.p8"
   security add-generic-password -a "$USER" -s kan-do-apple-api-issuer -w   # prompts for the Issuer ID
   security add-generic-password -a "$USER" -s kan-do-apple-api-key-id -w   # prompts for the Key ID
   ```
   (or export `APPLE_API_ISSUER` and `APPLE_API_KEY`). The alternative without an API key is `APPLE_ID` + an app-specific password (`APPLE_PASSWORD`, stored as Keychain item `kan-do-apple-app-password`) + `APPLE_TEAM_ID`. If both methods are complete, Tauri uses the Apple ID one.
6. **Rehearse:** `npm run release 0.2.0 -- --dry-run` prints the signing state (`signing: ad-hoc`, `signing: Developer ID "..." notarized via api-key`, or a refusal) and the exact steps `tauri bundle` performs: `codesign` with the hardened runtime and `src-tauri/entitlements.plist`, `ditto`, `xcrun notarytool submit --wait`, `xcrun stapler staple`. Credentials appear as placeholders.

**What the script enforces.** If `APPLE_SIGNING_IDENTITY` is set, the preflight refuses unless it is a *Developer ID Application* certificate (name or SHA-1 hash), the certificate is in the Keychain (not checked in CI, where `APPLE_CERTIFICATE` imports it), and a complete set of notarization credentials exists. This matters because Tauri alone only logs "skipping app notarization" and ships a bundle Gatekeeper then rejects. An ad-hoc build gets none of the `APPLE_*` variables in its build environment, so stray variables in your shell cannot make Tauri try to notarize it. With `--ci` (or `APPLE_CERTIFICATE` set) a 40-hex hash identity is refused outright, because it cannot be resolved against an installed certificate there: set the secret to the certificate name. Locally the hash is resolved against the Keychain. It also refuses a 40-hex hash that the Keychain lists as anything but a *Developer ID Application* certificate (an "Apple Development" hash has the same shape), and an `APPLE_API_KEY_PATH` that is not an existing file (use an absolute path; `~` is not expanded). The Keychain items above are read only when the identity is a Developer ID one: an ad-hoc release and `--bump-only` read nothing from the Keychain. `--require-developer-id` turns an ad-hoc result into a refusal (CI uses it). After a Developer ID build, and before anything is uploaded, the script runs and requires success of (on the built app, then again on the app unpacked from the `.app.tar.gz` and on the app inside the `.dmg`, mounted read-only and detached afterwards, since those are what users receive):

```bash
codesign --verify --deep --strict --verbose=2 src-tauri/target/release/bundle/macos/kan-do.app
spctl -a -vv --type execute src-tauri/target/release/bundle/macos/kan-do.app
xcrun stapler validate src-tauri/target/release/bundle/macos/kan-do.app
```

**The identity switch (one-time).** The first Developer ID release changes the app's code identity once. macOS therefore asks one last time for Keychain access to each stored item (`github-updates`, `github-feedback`, the Notion and Todoist tokens): choose *Always Allow*. From then on the identity is stable across updates (the designated requirement names the bundle id and your Team ID, not the individual certificate, so even renewing the certificate keeps it) and updates no longer prompt. The updater's minisign signature is independent of the Apple signature and keeps working. Going back to ad-hoc would change the identity again.

**Entitlements.** `src-tauri/entitlements.plist` is empty on purpose: WKWebView's JIT runs in Apple's own WebContent process, the Keychain and network need no entitlement outside the sandbox, and no third-party libraries are loaded. Do not add `com.apple.security.cs.allow-jit` or similar "just in case". If the first notarized build fails to launch or notarization reports a hardened-runtime problem, add exactly the key the log asks for, with the reason, in the plist and ADR 013.

**Credential rotation.** Certificate: expires after 5 years; create a new one the same way, update `APPLE_SIGNING_IDENTITY` (and the CI secrets) if the name changed. API key: create a new key, update the Keychain items and `APPLE_API_KEY_PATH`, then revoke the old one in App Store Connect. A leaked `.p12` or `.p8`: revoke it in the Apple developer portal immediately, then create new ones.

## Release notes

One file per version, `release-notes/<X.Y.Z>.md`, written before the release; `npm run release` refuses without a valid one (`--dry-run` shows the validation result). Format and template: `release-notes/README.md`.

- **Highlights** are what the app offers once after an update (toast button "Was ist neu"), in German and English: significant UX updates and new features only. One user-visible change per bullet, one sentence, what changes for the user, no ticket numbers.
- A fix-only release writes `None.` under `## Highlights`: the update toast has no button.
- **Fixes** (optional) are free text for the GitHub release page; the app never shows them.
- **Stage** (#693): a line `Stage: alpha`, `Stage: beta` or `Stage: stable` under `## Fixes` records the release stage on the GitHub release page. The preflight refuses a file whose line differs from the `--stage` flag (default `alpha`). The version stays plain `X.Y.Z` on the single `stable` update channel (ADR 009).

## Releasing

Shortcut: `/prepare-release [version or scope]` in Claude Code picks the version from the unreleased changes, writes and validates the notes, pushes them and hands you the `npm run release <version>` command (steps 1 to 3 below).

1. On `main`, up to date with `origin/main`, clean tree.
2. Write the release notes: `release-notes/<version>.md` in the Highlights format (see [Release notes](#release-notes)). The script validates it; its text verbatim becomes the release body and the `notes` of `latest.json`.
3. Rehearse:
   ```bash
   npm run release 0.2.0 -- --dry-run
   ```
   The `--` matters: without it npm swallows the flag (the script still treats that as a dry run, as a safety net). The dry run runs the preflight, bumps a **temp copy**, prints every command it would run and writes a `latest.json` with fake asset ids to a temp folder. It pushes, uploads and signs nothing and needs no key ("signing key: skipped in dry run"). Refusals are listed but do not stop a dry run.
4. Release:
   ```bash
   npm run release 0.2.0
   ```
   After `npm run verify` the script runs the **full E2E suite** (`PORT=<free port> npm run test:e2e -- --reporter=line --retries=1`: it builds the app first and runs the specs against that production build, 5 to 6 minutes on a quiet machine (10 under heavy load), a neutral environment plus `PORT`) before it bumps or builds anything. PRs are gated by `ci.yml` (lint, typecheck, unit tests) and the tiered pre-merge hook, so this is where the whole suite is mandatory. The run does not start above a one-minute load of 30 (load-sensitive specs fail there although they pass alone). Verify's own load still sits in that average right after it, so the check waits up to 180 s for the load to fall (`Machine load is <n> (limit 30); waiting…`) and goes on as soon as it is at or below 30 (#1255); a load that stays above 30 for the whole window refuses (`Release paused: machine load is <n> after waiting 180 s for it to fall`, exit 1, nothing changed): let workers finish, or `RELEASE_IGNORE_LOAD=1` (no check, no wait). A failure prints `Release refused: the full E2E suite failed (<n> failing)` and exits 1 with nothing committed, pushed or uploaded. A pass leaves a `<sha>.full` stamp for `HEAD` (the pre-merge hook writes the same one, so a head that already passed the full suite prints `E2E: full suite already passed for <short sha> (stamp)` and does not rerun; a merge commit is a new SHA, so a normal release after merges runs it). `--skip-verify` skips only `npm run verify` (use it only when you just ran it), `--skip-e2e` skips only the E2E step (prints `E2E: skipped (--skip-e2e)`); neither implies the other. `--dry-run` prints the E2E command (or the stamp line) right after the verify line and never runs it.

**Stage (#693).** `npm run release 0.2.0 -- --stage alpha|beta|stable` (default `alpha`) chooses the stage per release. Every stage runs `npm run verify` and the full E2E suite as above (the `fast` testing mode, which let an alpha or beta release skip them, is gone since #962).

### What the script does

1. **Preflight**, one clear message per refusal: not on `main`, dirty tree, behind `origin/main`, version not plain `X.Y.Z` or not greater than the latest tag, tag already published, `gh` not authenticated, release notes missing or empty or without the matching `Stage:` line, signing key or password unavailable, Developer ID configured without notarization credentials or without its certificate (see [above](#developer-id-signing-and-notarization-optional)), Tauri CLI older than 2.11.5, public key still the placeholder, `npm run verify` red, the full E2E suite red or a tree left dirty by it (version files excepted).
2. Bumps the version in `package.json`, `package-lock.json` (its two root `version` fields only), `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml` and the iOS project's `src-tauri/gen/apple/project.yml` and `app_iOS/Info.plist` (`CFBundleShortVersionString` and `CFBundleVersion`; #1274, so `npm run ios:build` leaves no dirty tree after a release; the Android project has no tracked version, its `versionName` comes from the generated `tauri.properties`) (targeted text edits, npm never runs; `Cargo.lock` follows from the build and is committed). A unit test fails when the lock's root version differs from `package.json`: a lock left behind makes every later `npm install` rewrite it.
3. `tauri build --no-bundle` (frontend and compile, **no credential in its environment**), then `tauri bundle` (package, sign, notarize) for Apple silicon with the key from the environment/Keychain, the only child that sees the updater key and the Apple credentials; `gh` alone gets the GitHub token, every other child (npm, git, `cargo`, `build.rs` of every crate, the post-build checks) a neutral environment ([ADR 013](adr/013-signing-notarization-and-ci-release.md)); checks that the `.app.tar.gz`, its `.sig` and the `.dmg` exist and are non-empty, and that the signature records the release version (the app runs with `requireSignedVersion`, so a bundle signed without it could never be installed; if the check fails, the preflight already refuses a Tauri CLI older than 2.11.5), **before anything is pushed**. A failing build or check lands in the same handler as the publish steps and prints how to recover.
4. **Publishes in an atomic order:** commit `chore(release): v<version>` and push `main` → create a **draft** release on that commit → upload bundle, signature and dmg → read the asset ids back → write and upload `latest.json` (bundle URLs are API asset URLs) → verify that all four assets are `uploaded` and non-empty → only then publish the draft (`--latest`), which creates the tag. `releases/latest` ignores drafts, so installed apps never see a half-published release.

**The web instance follows the release (#946).** After publishing, the script runs `scripts/web-deploy.mjs`: it reads the `Stage:` line of the notes at the tag and moves the branch `production` to the release's commit, which Workers Builds deploys to `kan-do.julius-wuestefeld.de`. Below 1.0 every `beta` and `stable` release goes live, an `alpha` does not; from 1.0 only `stable`. Any other version goes live (or back, a rollback) only by hand: `npm run web:deploy -- <X.Y.Z> --manual`; a CI release (draft published on the Releases page) needs `npm run web:deploy -- <X.Y.Z>` once after publishing. Without `--manual` it never moves production backwards; versions before 0.25 (before #946) cannot go live this way. `main` itself goes to the dev instance (`kan-do-dev.julius-wuestefeld.de`, Cloudflare Access).

The bundle is ad-hoc signed unless `APPLE_SIGNING_IDENTITY` names a Developer ID certificate, in which case it is also notarized and stapled ([above](#developer-id-signing-and-notarization-optional)).

## First install from the DMG

A **notarized** release (Developer ID) opens without any of this: drag `kan-do.app` to `/Applications` and double-click. For an **ad-hoc** release: the DMG you download in a browser is quarantined by macOS. Open it, drag `kan-do.app` to `/Applications` (or `~/Applications`), then either right-click → *Open* once or run:

```bash
xattr -dr com.apple.quarantine /Applications/kan-do.app
```

Updates the app downloads itself are not quarantined. Install into a folder you can write to: a non-writable location makes the update ask for an administrator password.

## Download link

The web app's `/welcome` links to `https://github.com/juwues/kan-do/releases/latest` (`lib/appDownload.ts`, #737), the page of the newest **published** release (drafts are ignored). It is not a direct DMG URL because asset names carry the version (`kan-do_<version>_aarch64.dmg`), so `releases/latest/download/<name>` changes with every release. A stable direct link would need a version-less alias asset (e.g. `kan-do.dmg`) uploaded by `scripts/release.mjs`, plus the new URL in `lib/appDownload.ts`.

## Verify a release (checklist)

- [ ] `gh release view v<version> --repo juwues/kan-do` lists the dmg, the `.app.tar.gz`, its `.sig` and `latest.json`.
- [ ] The release is marked *Latest* and not a draft.
- [ ] An installed older version, without an `updates` token (the case every user has): *Nach Updates suchen* shows the new version, the dialog says data is backed up first, *Installieren und neu starten* installs and relaunches.
- [ ] After the relaunch `/settings/updates` shows the new version; your tasks are intact and the `pre-update` backup exists in `backups/`.
- [ ] `~/Library/Logs/io.github.jaylouiz.kan-do/kan-do.log` contains the check and install steps (status names and versions, never tokens or task titles).
- [ ] Ad-hoc release: macOS asks once for Keychain access after the update (the ad-hoc signature changes with every build). Choose *Always Allow*; this is expected (#223). Developer ID release: it asks once at the identity switch and never again.
- [ ] Developer ID release, on a Mac that never saw the app: opening the DMG-installed app passes Gatekeeper without right-click → *Open*, `spctl -a -vv /Applications/kan-do.app` says `accepted source=Notarized Developer ID`, and an update from release N to N+1 shows no Keychain prompt.
- [ ] **First release under `io.github.jaylouiz.kan-do` (#42, [ADR 019](adr/019-bundle-identifier-and-migration.md)), on a Mac with 0.11.0 installed, with real data and tokens (back up `~/Library/Application Support/com.julius.kan-do/` first):**
  - `codesign -dv /Applications/kan-do.app 2>&1 | grep Identifier` says `Identifier=io.github.jaylouiz.kan-do`, for the ad-hoc and for the Developer ID build; notarization accepted the new bundle.
  - The in-place update from 0.11.0 starts; tasks, board, settings and `backups/` are as before, `/settings/data` shows `~/Library/Application Support/io.github.jaylouiz.kan-do`, and with a custom data folder the same custom folder.
  - The four tokens work without re-entering them (Notion sync, Todoist if used, `/settings/github` shows both as present). Count the Keychain prompts (reading and deleting each legacy entry: up to eight, *Always Allow*) and note the number in ADR 019, which still lists it as `unverified`.
  - `~/Library/Application Support/com.julius.kan-do/` still exists unchanged; `~/Library/Logs/io.github.jaylouiz.kan-do/kan-do.log` has `data copied from the legacy folder and verified` and `Keychain step done`.
  - A second start migrates nothing (no new log lines about copying) and shows no Keychain prompt.
- [ ] Offline: no toast at launch. With an `updates` token set: the check still finds the release (the token is sent, not required).

## CI release

`.github/workflows/release.yml` builds, signs, notarizes and uploads on a macOS runner so that a release does not need your Mac. It runs the same `scripts/release.mjs` in `--ci` mode, so the preflight, signing, asset names and `latest.json` are identical to a local release. The repository is public, so its Actions minutes (macOS included) are free; a local `npm run release` stays the default, and `ci.yml` and its docs-only path filters are untouched by it.

**Flow.** CI starts from a pushed tag on a commit that already bumped the version, so the commit and the tag are two steps of yours:

1. Write `release-notes/<version>.md` and merge it to `main`.
2. `npm run release 0.2.0 -- --bump-only` (add `--dry-run` first): runs the preflight, `npm run verify` **and the full E2E suite**, bumps the version files, commits `chore(release): v0.2.0` and pushes `main`. It builds nothing and needs no key.
3. `git tag v0.2.0 && git push origin v0.2.0`. (Or start the workflow from the Actions tab with the version; the tag must exist. A tag push and a dispatch of the same version share one concurrency group, so they never build at once.)
4. An ubuntu `gate` job resolves the version and looks the release up first, so an already published release costs no macOS minutes. The macOS job then checks the tag is on `main`, builds, signs, notarizes, verifies (`codesign`, `spctl`, `stapler`) and creates a **draft** release `v0.2.0` with `.app.tar.gz`, `.sig`, `.dmg` and `latest.json`. It stops there: **publishing the draft is your click** on the Releases page (after the [checklist](#verify-a-release-checklist)).

A local `npm run release` also fires the workflow (publishing creates the tag); the `gate` job notices the release is already published and the macOS job is skipped. It skips `npm run verify` and the E2E suite on purpose (`--ci` never runs E2E: the tagged commit was gated by `--bump-only`; `ci.yml` runs on PRs and pushes to `main`, and the pre-merge hook gates PRs locally).

**Secrets** (repository → Settings → Secrets and variables → Actions). They reach the job only through the environment of the build step, where the script hands each to exactly one child; the workflow never echoes them. The workflow **requires Developer ID** (`--require-developer-id`): an empty, renamed or missing `APPLE_*` secret fails the run instead of shipping an ad-hoc build over a Developer ID release. A manual dispatch with *allow_adhoc* ticked builds ad-hoc on purpose, and the run then carries a warning annotation.

| Secret | Content |
|---|---|
| `TAURI_SIGNING_PRIVATE_KEY` | the updater key file's contents (`~/.tauri/kan-do-updater.key`) |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | its password |
| `APPLE_CERTIFICATE` | the Developer ID `.p12`, base64: `base64 -i cert.p12 \| pbcopy` |
| `APPLE_CERTIFICATE_PASSWORD` | the `.p12` password |
| `APPLE_SIGNING_IDENTITY` | `Developer ID Application: Your Name (TEAMID)` |
| `APPLE_API_ISSUER`, `APPLE_API_KEY` | Issuer ID and Key ID of the notarization API key |
| `APPLE_API_KEY_P8` | the contents of `AuthKey_<KEYID>.p8` (the script writes it to a mode-600 temp file only while `tauri bundle` runs and deletes it right after; the compile step never sees it) |
| or `APPLE_ID`, `APPLE_PASSWORD`, `APPLE_TEAM_ID` | Apple ID notarization instead of the API key |

Setting a secret is yours (`gh secret set NAME < file`); agents never do. **Rotation:** replace the secret value (same command), then re-run or push a new tag; revoke the old credential at its source (Apple portal, App Store Connect). **The updater key is the exception:** it must never change (see setup step 3), only its storage location in Actions.

The workflow pins the Tauri CLI exactly (`TAURI_CLI_VERSION` in `release.yml`, >= 2.11.5); the install step is skipped only when `cargo tauri --version` already equals it. Bump the value deliberately.

**Trust model.** Third-party actions in both workflows are pinned by commit SHA with the version as a comment (`tests/config/deploy-triggers.test.ts` enforces it); bump them deliberately. **If you ever store the signing secrets in GitHub, store them in an `environment:` with a required reviewer, not as repository secrets:** add `environment: <name>` to the `release` job and move the secrets there, so every run waits for your approval before it can read them.

A repository secret is readable by any workflow a repository writer can run (a workflow file on another branch included, and `workflow_dispatch` can run from any branch); the environment's required reviewer is what stops that. Pull requests from forks never see secrets (`ci.yml` uses `pull_request`, read-only, never `pull_request_target`). Review changes to `.github/workflows/` before merging. The workflow can only write repository contents (`permissions: contents: write`).

**Manual check on the first CI release:** a tag push produces a draft with the four assets, and `latest.json` has the same shape as the local script's (`gh release download v0.2.0 -p latest.json` and compare keys with a previous release).

## Recovery

- **The script failed before publishing** (including a failed build, which leaves the version files bumped). Nothing is public. A draft release may be left on GitHub. Fix the cause and re-run the **same command**: it deletes the stale draft for that version, accepts a tree that is already bumped for that version (and a version-bump commit that is not pushed yet) and continues.
- **Failed after the push.** The bump commit is on `main`, no tag exists. Re-run the same command; it detects the commit and skips committing.
- **"Release refused".** Fix what the message says. The script prints nothing else for a refused run.
- **The CI release failed or was cancelled.** Nothing is public (it only ever creates a draft). Fix the cause and re-run the failed workflow run (or start it again with the version): it deletes the stale draft for that version and recreates it. A bump commit or tag that is wrong is fixed with a higher version, not by moving the tag.
- **Notarization is rejected or times out.** `xcrun notarytool log <submission id> --key-id ... --key ... --issuer ...` shows why (the id is in the build output). A hardened-runtime complaint means an entitlement is needed ([above](#developer-id-signing-and-notarization-optional)); the first-ever submission of a team can take hours, re-run later.
- **A published release is broken.** Do not edit it. Release a higher version. (Deleting a published release does not recall installed apps.)
- **Signing key lost.** See setup step 3: new key, new public key in `tauri.conf.json`, manual reinstall of every installed app.
- **Token rotated or revoked.** Paste a new `updates` token in *GitHub-Zugriff*, or delete it (updates work without one). A 401 marks a stored token as rejected for the session and the app shows one calm line; saving a new token clears it.
- **404 from GitHub in the app.** There is no published (non-draft) release yet. The app says so and does not mark a stored token as rejected.
- **"GitHub nimmt gerade keine weiteren Anfragen an".** The unauthenticated limit (60 requests per hour and IP, shared by everything on that network) is used up; a later check works. A stored `updates` token raises the limit.
- **403 with "rate limited".** GitHub's request limit; try again later.
- **If the real update cannot parse `latest.json`** from the signed-storage redirect, stop and hand issue #225 back. The documented fallback is a manifest on a dedicated branch (ADR 009, direction B); it is a decision, not a silent switch.

## Android

The Android build (Boox, see docs/features/android-boox-spike.md) is released with its own script, `npm run android:release -- <X.Y.Z-beta.N>`: a GitHub pre-release with the tag `android-v<version>` that the desktop release, its workflow and the updater never see. Setup (the release keystore is yours, an agent never creates or reads it), versions, installing and upgrading: [docs/release-android.md](release-android.md).

## Kan-do Next (internal test app)

Kan-do Next (#953, epic #957) is not a release: an internal build of the `next` branch for testing sprint results, installed
beside the real app as `~/Applications/Kan-do Next.app`. After a merge into `next` an agent runs:

```bash
npm run next:install            # detached; a macOS notification says "Next build N ready" (or the first error line)
npm run next:install -- --dry-run [--ref <ref>]   # the plan only: fetches, builds, quits and writes nothing
```

`scripts/next-install.mjs` builds `origin/next` in its own cached worktree (`~/Library/Caches/kan-do-next`, also the Cargo
target, the build reports `builds/<N>.md` and the logs) with `KANDO_NEXT=1` and the overlay `src-tauri/tauri.next.conf.json`.
It stays inside the one rule above: the build child gets the release script's neutral environment (no updater key, no
Apple credential, no token), the bundle is signed ad hoc, there are no updater artifacts, no DMG, no tag, no push and no
GitHub release. It quits only the app with the bundle id `io.github.jaylouiz.kan-do.next` and replaces only
`~/Applications/Kan-do Next.app`; the production app is never quit, read or replaced.

Its `npm ci` runs with the npm the built ref pins (`npx --yes npm@<packageManager> ci`), never the machine's own: npm 11.6 rejects the committed lockfile (an optional-peer conflict it plans differently, #1041) that the pinned npm wrote and CI accepts.

The app has its own identifier, so its own data folder and Keychain service; the identifier migration never runs for it
(`NEXT_IDENTIFIER`, `src-tauri/src/identifier_migration.rs`), and its updater is off (empty `pubkey`). It starts on the
Local seed board; *Testdaten neu laden* in the app menu puts that board back (the previous state goes to `backups/`). Its
data is disposable: no migration. Integrations in Next only against the Notion sandbox (`docs/testing/notion-sandbox.md`):
it starts without any token, so connect the sandbox integration, never the real workspace.

**Scenarios** (#1036): the command palette (`Cmd+K`) has the group *Szenario laden*: the Local board (also with sub
tasks), the day close (also all done), the new day (three variants), the demo board, Notion and Local + Notion. They are
the dev seed modes (`lib/seedScenarios.ts`, the same fixtures as `?seed=`). Picking one opens one confirm row (it replaces
all data of the app; the previous data file goes to `backups/`), then the window reloads onto the board. The Notion
scenarios run on an in-app stub (`lib/kandoNextNotionStub.ts`, the server stub's logic from `lib/notionStubCore.ts`): no
token, no request to Notion, writes kept across restarts. The stub token lives in memory only: the Keychain (e.g. the
sandbox token) is never written or deleted, and a later non-Notion scenario brings that token back on the next start.
The same group exists in `nuxt dev` in a browser (it loads the `?seed=` URL), never in `tauri dev`, production or the web.

**New in this build** (#1037): `next:install` writes `build-info.json` (every PR on `next` since `main`: number, title
without the `type(scope):` prefix, at most three steps of its `## Try this` section, or its `Try in Next:` lines) and
hands its path to the build (`KANDO_NEXT_BUILD_INFO`, baked in as `__KANDO_NEXT_BUILD__`). On the first start of a build
with PRs the app has not shown, a toast names the build and the count; its button and the palette row *Neu in diesem
Build* open the list, new PRs first. The app remembers the shown PRs in `localStorage` (`kando-next-seen-prs`, outside the
data file), so scenarios and resets keep it.

## Kan-do Dev (devices)

Kan-do Dev (#1308) is not a release either: `main`, a PR head or a commit as a side-by-side app on the user's Boox,
iPhone and iPad, id `io.github.jaylouiz.kando.dev`, name *Kan-do Dev*, the Kan-do Next icon, a Kan-do Next frontend
(`KANDO_NEXT=1`: it starts on the Local seed board, the palette has *Szenario laden*). Its data is disposable and stays in
the app's private folder; a deploy never points it at a folder, least of all the Boox's Syncthing folder
`/storage/emulated/0/Kan-do`.

```bash
npm run devices:deploy                         # detached: main on every allow-listed device that is present; a notification follows
npm run devices:deploy -- --ref 1308           # a PR head (fetched into refs/kan-do-devices/pr-1308); or a sha, or origin/<branch>
npm run devices:deploy -- --platform android   # one platform; --launch also starts the app; --foreground; --dry-run (devices and plan only)
```

`scripts/devices-deploy.mjs` (logic and checks: `scripts/devices-deploy/core.mjs`) builds in its own cached worktree
(`~/Library/Caches/kan-do-devices`, also the Cargo target and `logs/`) and patches the dev id, name and icon into the
generated mobile projects **there only**: Android's `applicationId` (the `namespace` and Kotlin package stay, Tauri's JNI
glue lives in them), iOS's `CFBundleDisplayName` and its bundle id, which Tauri rewrites into the pbxproj from its
`identifier` at every build, so the iOS build also gets `--config '{"identifier":"io.github.jaylouiz.kando.dev"}'`. A project whose expected line moved
stops that platform. Android signs with the debug keystore (`scripts/android-build.sh`), iOS with the Personal Team
(`APPLE_DEVELOPMENT_TEAM`, else the team Xcode lists); the build child gets the release script's neutral environment.
One deploy at a time (a call during one queues the latest request); before each build it waits while another `xcodebuild`
or Gradle build runs and builds with `nice`. After a merge that touches the native-mobile list, `wf_after_merge`
(`.claude/issue-workflow.sh`) starts a deploy of `main` and names it in the after-merge report.

What it never does: build, install, launch, uninstall or clear the daily app `io.github.jaylouiz.kando` (the built
artefact's id is checked before any install, and every device command is checked to be an install or a launch of the dev
id); uninstall anything (a failed install, e.g. a locked phone, is reported, not retried); launch without `--launch`;
touch a signing identity, keystore or the updater key; write to a checkout other than its own.

**Touch** (#1309): `npm run touch` drives the dev app with real touch (tap, hold, swipe, drag, screenshot) on the Boox, and on an iOS simulator; never the daily app, never a real iPhone/iPad (`docs/features/android-boox-spike.md`, `docs/features/ios-spike.md` "Real touch").

**Allow-list** `~/.config/kan-do/devices` (outside the repo): one adb serial or iOS UDID per line, `#` comments. Only these
devices get anything; a present device that is not listed is named in the log as skipped (another person's paired phone,
an emulator). Without the file a deploy lists what it found and installs nothing. A platform with no allow-listed device
present is not built.

**Reaching the devices**
- Boox: USB only (`adb`, USB debugging authorized once). It sits on an isolated hotspot (`docs/release-android.md`), so
  wireless adb from the Mac would need a change of the Boox's network, which is the user's call. One-time: exempt
  Kan-do Dev from auto-freeze (the snowflake in the app list). Onyx freezes a new app about 10 s after its first start;
  a frozen app cannot be started from adb, and the deploy's report then says `frozen by the Boox`.
- iPhone and iPad: once paired with this Mac, `devicectl` installs over the network (the device shows as
  `available (paired)`; unlocked when the install runs). One-time per device: connect by USB, Trust, Developer Mode on
  (Settings > Privacy & Security), and register it with the team (`docs/features/ios-spike.md` "Build and run").
- Xcode needs the Apple ID signed in (Xcode > Settings > Accounts, the Personal Team) whenever it has to make a
  profile: for Kan-do Dev's first build and again when the 7-day profile ran out. Without it the build fails with "No
  Accounts" and the report names this step. The deploy never touches the account, certificates or profiles itself.
- Apple's free Personal Team ([compare memberships](https://developer.apple.com/support/compare-memberships/), read
  2026-12-16): 10 App IDs per 7 days, 3 devices, 3 apps per device, profiles that expire after 7 days. Kan-do Dev takes one
  more App ID and one more app slot per device next to the daily app; it stops opening 7 days after its last install, and
  the next deploy renews it.

## Where things live

| What | Where |
|---|---|
| Release script | `scripts/release.mjs`, helpers in `scripts/release/*.mjs` (signing state: `signing.mjs`) |
| CI release (#228) | `.github/workflows/release.yml`, guard `tests/config/release-signing.test.ts` |
| Signing config (#228) | `src-tauri/tauri.conf.json` `bundle.macOS`, `src-tauri/entitlements.plist`, [ADR 013](adr/013-signing-notarization-and-ci-release.md) |
| Updater (Rust) | `src-tauri/src/updater.rs`, log setup `src-tauri/src/logging.rs` |
| Updater UI | `pages/settings/updates.vue`, `components/updates/UpdateDialog.vue`, `composables/useAppUpdater.ts` |
| Release notes (#226) | `release-notes/`, parser `lib/releaseNotesFormat.mjs`, gate `scripts/release/notes.mjs`, app `lib/releaseNotes.ts`, `composables/useWhatsNew.ts`, `components/updates/WhatsNewDialog.vue`, `lib/updateNotes.ts` |
| Log file | `~/Library/Logs/io.github.jaylouiz.kan-do/kan-do.log` (5 files, about 1 MB each) |
| Android release | `scripts/android-release.mjs`, `scripts/release/android.mjs`, [docs/release-android.md](release-android.md) |
| Kan-do Next (#953, #954, #1036, #1037) | overlay `src-tauri/tauri.next.conf.json`, icons `src-tauri/icons/next/`, web side `lib/kandoNext.ts`, `plugins/01.kando-next.client.ts`, scenarios and build notes `plugins/kando-next-tools.client.ts`, `lib/nextScenarios.ts`, `lib/kandoNextNotionStub.ts`, `lib/kandoNextNotes.ts`, command `scripts/next-install.mjs` + `scripts/next-install/core.mjs` |
| Kan-do Dev on the devices (#1308) | `scripts/devices-deploy.mjs` + `scripts/devices-deploy/core.mjs`, allow-list `~/.config/kan-do/devices`, cache `~/Library/Caches/kan-do-devices`, after-merge step `wf_devices_after_merge` in `.claude/issue-workflow.sh` |
