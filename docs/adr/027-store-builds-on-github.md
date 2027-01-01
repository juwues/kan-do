# ADR 027: Store builds on GitHub, signed by Apple

## Status

Accepted (2027-01-01, requested by the maintainer, modelled on his project chessnut-companion). Not yet proven: a signed export and an upload, which need his App Store Connect key.

## Context

The Mac App Store build (ADR 025) needed the maintainer's Mac, two certificates, a provisioning profile and a drag into Transporter. The iOS app had no store build at all. Both should also come from GitHub, whose Macs are free for this public repository.

## Decision

- **Apple keeps the certificates.** `xcodebuild -exportArchive` with an App Store Connect API key uses cloud-managed certificates and creates the profiles itself. GitHub holds one key, no `.p12` and no profile. The key needs the role Admin: Apple allows no smaller one for this.
- **Two machines.** `build` runs npm and cargo code without a secret and hands over an unsigned archive. `upload` gets the key, runs only Node and Xcode, and waits for an approval in the environment `app-store`, open to `main` only.
- **One way for both apps.** iOS: `cargo tauri ios build --archive-only --no-sign`. Tauri makes no Mac archive, so the script puts the app of `npm run app-store -- --local` into one, and signs it ad hoc with the store entitlements first, because Xcode reads from that signature which ones to ask for. The signed Mac app is checked for them before anything is uploaded.
- **By hand, from a green commit.** The workflow takes the newest commit of `main` whose whole CI run passed. It ends in TestFlight; submitting for review stays a click of the maintainer.
- **The local way stays** (`npm run app-store`), as a fallback without GitHub.

## Consequences

- An approval is worth an upload under the maintainer's name: read the commit before approving.
- The Mac app still leaves the Live Activity out (ADR 026, #1383). Its extension needs an App ID of its own, which this signing could create; that waits until a first upload has worked.
- Rejected: certificates as GitHub secrets (two private keys to store, renew and lose), fastlane (a Ruby tool chain for what one Xcode command does), and Tauri's own iOS upload path (the key would be present while npm and cargo code runs).

Steps: [docs/app-store.md](../app-store.md).
