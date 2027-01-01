# Kan-do in the App Store (Mac, iPhone, iPad)

How the store versions are built and submitted: [from GitHub](#from-github) (both apps, no certificate on your side) or [on your Mac](#on-your-mac-instead) (Mac app only). Why it is built this way: [ADR 025](adr/025-mac-app-store-build.md), [ADR 027](adr/027-store-builds-on-github.md).

> Certificates, profiles and the upload are the maintainer's. An agent may run `npm run app-store -- --dry-run` and `npm run app-store -- --local`, never a signed build, and may set the label `store-check` on a PR (builds both apps unsigned). It never approves a run of the environment `app-store`.

| Fixed value | |
|---|---|
| Bundle ID | `io.github.jaylouiz.kando` (in `src-tauri/app-store/tauri.conf.json`; cannot change once the App Store Connect record exists) |
| iCloud container | `iCloud.io.github.jaylouiz.kando` (can never be renamed or deleted) |
| Category | Productivity |
| Runs on | Mac: Apple silicon, macOS 12 or later. iPhone and iPad: iOS 15 or later |

## Try the sandboxed app first

```bash
npm run app-store -- --local
open src-tauri/target/release/bundle/macos/Kan-do.app
```

No certificate needed. Check: a custom data folder survives a restart, Notion and Apple Reminders connect, export and import work. iCloud says it is unavailable; that is expected without a profile.

## One-time setup

1. **App ID.** [developer.apple.com → Identifiers](https://developer.apple.com/account/resources/identifiers/list) → `+` → App IDs → App. Description "Kan-do", explicit Bundle ID `io.github.jaylouiz.kando`. If the ID is already listed, open it instead. If Apple says it is not available, a free personal team may hold it: stop there and choose another ID, in the config file above.
2. **iCloud container.** Same page, `+` → iCloud Containers → `iCloud.io.github.jaylouiz.kando`. Then open the App ID, tick **iCloud** (with CloudKit support), press *Edit* and assign the container. Save.
3. **App record.** [App Store Connect → Apps](https://appstoreconnect.apple.com/apps) → `+` → New App: tick macOS and iOS, name "Kan-do" (if taken: "Kan-do: Tagesboard"), primary language German, the Bundle ID, SKU `kan-do`. One record holds both apps.
4. **EU trader status** (Digital Services Act): App Store Connect asks once under *Business*. Without an answer the app is not offered in the EU. As a trader your address, phone number and email are shown on the store page. Whether you count as one is yours to decide; a free app without income is usually declared as non-trader.

## From GitHub

**Once:**

1. **API key.** [App Store Connect → Users and Access → Integrations → App Store Connect API](https://appstoreconnect.apple.com/access/integrations/api) → Team Keys → `+`, role **Admin** (a smaller role cannot sign without a certificate of its own). Apple offers the `.p8` file for download once. The key of another app of the same team works too, if you still have its file.
2. **Environment.** [Repository → Settings → Environments](https://github.com/juwues/kan-do/settings/environments) → New environment `app-store`. Tick *Required reviewers* and add yourself; under *Deployment branches and tags* choose *Selected branches* and add `main`. Do this before step 3: without it every workflow of every branch could read the key.
3. **Four environment secrets** in it (not repository secrets):

| Secret | Content |
|---|---|
| `ASC_KEY` | the whole content of the `.p8` file |
| `ASC_KEY_ID` | the key's ID, from the same page |
| `ASC_ISSUER_ID` | the Issuer ID above the list of keys |
| `APPLE_TEAM_ID` | the team ID, [Membership details](https://developer.apple.com/account#MembershipDetailsCard) |

**Every version:** [Actions → App Store](https://github.com/juwues/kan-do/actions/workflows/app-store.yml) → *Run workflow* on `main`. It takes the newest commit with a green CI, builds both apps (about half an hour, plus the wait for a free Mac), then asks for your approval (*Review deployments*) and uploads. For the very first run untick *Upload*: it then only signs, which proves key, App ID and iCloud container. If no `xcode-27` machine turns up, choose `macos-26`.

After processing (Apple sends a mail) the build is in TestFlight. Submitting it for review is yours, in App Store Connect. A version number that is already in the store needs a higher one first (`src-tauri/tauri.conf.json`, raised by a release).

When it fails: *Cloud signing permission error* means the key is not Admin. *No profiles* or a missing iCloud entitlement means step 1 or 2 of the one-time setup. After a failure in *Sign and upload* alone, *Re-run failed jobs* does not build again (the archive is kept for three days).

## iCloud check (TestFlight)

1. Mac 1: *Einstellungen → Speicherorte → In iCloud speichern*. "Kan-do" appears in iCloud Drive in the Finder.
2. Mac 2 (or a second user account with the same Apple Account): the welcome page offers "Board aus iCloud öffnen".
3. Change a task on one Mac, wait, look at the other. Switch iCloud Drive off once: the app must say so and keep the edits.
4. iPhone or iPad: *Ordner ändern…* → iCloud Drive → "Kan-do".

## On your Mac instead

The Mac app without GitHub. Beyond the one-time setup above it needs:

1. **Two certificates.** Xcode → Settings → Accounts → your team → *Manage Certificates* → `+` → **Apple Distribution**, then `+` → **Mac Installer Distribution**. Check with `security find-identity -v`: one "Apple Distribution: …" and one "3rd Party Mac Developer Installer: …". The Developer ID certificate of the DMG does not work here.
2. **Provisioning profile.** [Profiles](https://developer.apple.com/account/resources/profiles/list) → `+` → Distribution → **Mac App Store Connect** → the App ID → the Apple Distribution certificate. Download it and keep it outside the repository.
3. **Transporter**, from the Mac App Store.

```bash
npm run app-store -- --dry-run --profile ~/path/to/Kando.provisionprofile
npm run app-store -- --profile ~/path/to/Kando.provisionprofile
```

The script checks certificates and profile, builds, checks the finished app (entitlements, no private APIs, no quarantine flag) and names the `.pkg`. Drag it into Transporter and press *Deliver*.

The version comes from `src-tauri/tauri.conf.json`; the build number is the time, so a second upload of one version works.

## Store page

Screenshots (2880 x 1800): `npm run shots:server -- prod --port 3111`, then `BASE_URL=http://localhost:3111 node scripts/app-store/shots.mjs <folder>`. The demo tasks are German in both languages.

URLs: support `https://github.com/juwues/kan-do/issues`, privacy policy from `lib/legalLinks.ts` (German `/kan-do/datenschutz/`, English `/en/kan-do/privacy/`). **Before the first submission** the privacy page needs one more paragraph: with "In iCloud speichern" the data file lies in the user's own iCloud account; the developer has no access to it.

### Deutsch

- **Name** (30): Kan-do
- **Untertitel** (30): Dein Board für heute
- **Werbetext** (170): Nur die Aufgaben von heute, eine nach der anderen. Mit iCloud ist dein Board auf all deinen Macs gleich.
- **Keywords** (100): `kanban,aufgaben,todo,tagesplan,fokus,timeboxing,planer,notion,erinnerungen,produktivität,zeit`

> Kan-do zeigt dir nur, was heute dran ist. Du wählst morgens deine Aufgaben, ziehst eine nach „Jetzt“ und arbeitest an genau dieser einen.
>
> EIN BOARD FÜR HEUTE
> Vier Spalten: Offen, Jetzt, Wartet, Erledigt. In „Jetzt“ passt eine einzige Aufgabe.
>
> ZEIT IM BLICK
> Gib einer Aufgabe eine Timebox und sieh, wie viel davon übrig ist. Ein kleines Fenster zeigt sie dir auch über anderen Apps.
>
> DER TAG HAT EIN ENDE
> Schließe den Tag in Ruhe ab. Die Statistik zeigt dir, wie gut deine Schätzungen passen.
>
> DEINE AUFGABEN, DEIN ORT
> Speichere auf deinem Mac, in iCloud oder in einem Ordner deiner Wahl. Verbinde auf Wunsch eine Notion-Datenbank oder Listen aus Apple Erinnerungen.
>
> Kein Konto, keine Werbung, kein Tracking. Oberfläche auf Deutsch und Englisch.

### English

- **Name** (30): Kan-do
- **Subtitle** (30): Your board for today
- **Promotional text** (170): Only today's tasks, one at a time. With iCloud, your board is the same on all your Macs.
- **Keywords** (100): `kanban,tasks,todo,day planner,focus,timeboxing,notion,reminders,productivity,time,board`

> Kan-do shows you only what today is about. Pick your tasks in the morning, drag one to Now, and work on just that one.
>
> A BOARD FOR TODAY
> Four columns: Open, Now, Waiting, Done. Now holds a single task.
>
> TIME IN VIEW
> Give a task a timebox and see how much of it is left. A small window keeps it visible over other apps.
>
> THE DAY HAS AN END
> Close the day calmly. Statistics show you how well your estimates fit.
>
> YOUR TASKS, YOUR PLACE
> Save on your Mac, in iCloud, or in a folder you choose. Connect a Notion database or lists from Apple Reminders if you like.
>
> No account, no ads, no tracking. In English and German.

### Questions App Store Connect asks

- **App privacy.** The board, iCloud, Notion and Apple Reminders are not "collected": the developer never receives them. The feedback form is different, it sends the text, and a screenshot if the user adds one, to the developer: declare *Customer Support* and *Other User Content*, purpose *App Functionality*, not linked to identity, not used for tracking. Compare this with the privacy page before you confirm. The iOS app says the same in `src-tauri/gen/apple/PrivacyInfo.xcprivacy`: change both together.
- **Age rating.** Every question "None" or "No"; the result is the lowest age.
- **Export compliance.** Already answered in both apps (`ITSAppUsesNonExemptEncryption` is false: HTTPS only).
- **Content rights.** The app shows no third-party content; Notion is reached with the user's own token.
- **Price.** Yours to choose. A paid app needs the Paid Apps agreement, tax and bank details first.

### Notes for App Review

> Kan-do needs no account. On first start choose "Beispiel anzeigen" (German) or the sample button in English to see a filled board.
> Notion is optional and uses the reviewer's own integration token. Apple Reminders is optional and asks for permission only when it is connected.
> iCloud: Settings → Speicherorte / task sources → "In iCloud speichern" / "Save in iCloud" moves the app's data file into the app's own iCloud container. The user can also pick any other folder.
> The small floating window (Settings → Board) shows the running task over other apps.
