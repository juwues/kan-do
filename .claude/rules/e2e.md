---
paths:
  - "tests/e2e/**"
  - "tests/fixtures/**"
  - "server/utils/notionStub.ts"
  - "server/utils/notionSandbox.ts"
  - "plugins/e2e-seed*"
---
# E2E rules (Playwright: seeding, Notion stub, drag simulation, fixtures)

Helpers carry their own docs (`tests/e2e/helpers/`: `seed.ts`, `clock.ts`, `appNav.ts`, `dnd.ts`, `contrast.ts`, `tauriStub.ts`). ESLint holds `networkidle` (wait for the element or state the next line needs, `expect.poll` for stored state), `locator.dragTo()` / `DragEvent` (use `page.mouse`, pattern `docs/testing/e2e-dnd-patterns.md`) and `waitForTimeout` in stack specs; `tests/scripts/e2e-gate.test.ts` holds the map entries and the 390 phone specs.

## Seeding

- **Default**: a Local board (`seedLocalBoard`) for every UI test not about an integration; seed with `context.addInitScript`, never `page.evaluate` after `goto`. A spec that reloads and must keep its changes passes `{ once: true }`. Read GitHub stub calls filtered (`githubCalls(page, { method, path })`), never by position.
- **Focus overlay off in seeds**: helpers and `?seed=` modes write `focusEnabled: false`; opt in with `{ focus: true }` / `&focus=1`. A spec that writes `board-store` by hand with a Jetzt task runs with the overlay on.
- **App timers run on the page clock**: `installClock(context)` before the seed, then `elapse` / `elapseWindow`; never wait a timer out in real time, never `pauseAt` in a touch spec. Install the clock only where a timer matters (it delays hydration timeouts) and poll a focus a keyboard step depends on. A CSS animation is not on the page clock: finish it through `document.getAnimations()`, scoped to the element and filtered to `iterations !== Infinity` (a page-wide wait never ends where a spinner animates, e.g. `/ui`). A reka `RadioGroup` is not checked by `keyboard.press('Arrow…')` (it checks a tick after focus, only while the key is down): `keyboard.down`, wait for `aria-checked`, `keyboard.up`.
- **Phone board**: it opens on page 1 while Jetzt holds a task (`SEED_TASKS` has one): reach Offen with `showColumnPage(page, 0)`. A card on an off-screen page times out `locator.click()`: scroll its page in, or `page.mouse.click` its centre. The Mehr panel is portalled: scope to `morePanel(page)`, never the bar.
- **Contrast of a rendered label**: `expectContrast` (`helpers/contrast.ts`); never rebuild it per issue.

## Notion stub and app hooks

- Server-side, on with `E2E_NOTION_STUB=1` (the Playwright config sets it) or a `notion_test_stub[:<session>]` token; state is in memory per token, `seedNotionBoard` gives each test its own. Token flags (`fail=<status>`, `create-fail=<status>`, `pages=<n>`, `status=native`, `latency=<preset|ms>`, `data=recorded`; recorded responses: `docs/testing/notion-sandbox.md`): `server/utils/notionStub.ts`. Fixtures in `tests/fixtures/notion/`. Real Notion without user clicks: the `notion-sandbox` skill. The seed plugin and the stub stay out of every shipped build: `tests/config/dev-only-build-output.test.ts` (a new seed mode needs no marker).
- **No `/_nuxt/` imports**: specs run against a production build (`scripts/e2e-server.mjs`), so nothing relies on dev-only behaviour; a spec never `import()`s app source in `page.evaluate`. `window.useNuxtApp()` works in every build; a composable hook goes into `window.__kandoE2E` (`plugins/e2e-seed.client.ts`), listed in its header.

## Flakes and failures

- **Gate failure that passes solo** is a load race: reproduce with `--repeat-each=12 --workers=6`; if a quiet repeat never fails, throttle the CPU through CDP (`Emulation.setCPUThrottlingRate` 6 to 20) in a `tmp-<x>.spec.ts`: it reproduced two flakes at once that 30 repeats missed.
- **Frame-sampler (motion guard) red**: a random one needs dropped frames (`MOTION_GUARD_THROTTLE=8`). The same box list and step in every CI run is deterministic, not load: log the boxes per frame (rAF probe) before any load repro. A CI-only one is often Linux fonts re-wrapping text during a width change: open the failed run's trace screencast (artifact `playwright-report-<shard>`, `data/*.zip`, `screencast/*.jpeg`) and compare line wraps; a narrower viewport (960 px) reproduces it on macOS.
- **CI-only (Linux)**: reproduce in Linux Chromium first: `npm run test:e2e:linux -- tests/e2e/<name>.spec.ts` (the CI image against a host build, in its own colima profile `kando-e2e` that the run starts and stops, #1281; header of `scripts/e2e-linux.mjs`; `E2E_LINUX_CPUS=1` exposes CI's races); the merge gate runs the specs on `linux` of `.claude/hooks/e2e-gate.json` this way, and a spec that went red only on Linux CI joins that list in its fix PR. A sideways-scroll flake: probe with `window.scrollTo(15, 0)` and assert `scrollX` stays 0. Never size layout in `100vw` (a classic scroll bar makes it wider).
- **Toast text**: assert only inside the list, `page.locator('[data-slot="viewport"]').getByText(...)`: Nuxt UI keeps a hidden live-region copy of every toast, so a page-wide match is doubled or passes only in the first frames. ESLint `kan-do/no-page-wide-toast-text` flags a page-wide literal that matches a toast text (#1243); the `baseline #1243` disable comments mark older specs not yet moved.
- **Real-time races (CI-only)**: never sample a CSS animation in real time (page clock or `MOTION_GUARD_THROTTLE`); a second click right after a hold timer starts is pressed inside the page, not as a separate Playwright round trip.
- After a layout change that hides elements, run the dependent spec once with `--timeout=8000` to list every break.

## A new spec

A spec imports `test` and `expect` from `./helpers/test` (ESLint refuses `@playwright/test` there, #1241). Prefer extending a mapped spec over a new file (a new file needs its `map` entry; a 390 spec its place in the app-shell rule of `.claude/hooks/e2e-gate.json`). A throwaway spec (a screenshot, or a Playwright-only proof such as CPU throttling that needs `tests/e2e` as `testDir`) is named `tmp-<x>.spec.ts`: git ignores it and the gate-map guard skips it (#1243), so it may stay while you work; any other name is a real spec and needs its `map` entry. Artifacts go to `test-results/<port>/` and `playwright-report/<port>/`, so runs on different ports never wipe each other's traces.

## Seed modes

`?seed=<mode>` (`npm run dev`, `/tasks?seed=local`; `notion` and `mixed` need `npm run dev:e2e`): every mode and option is listed in the header of `plugins/e2e-seed.client.ts`. E2E helpers: `seedLocalBoard`, `seedNotionBoard`, `seedMixedBoard`, `seedNewDayBoard` (with `newDayBackTasks()`). The Local seed has no not-planned tasks: `seedNewDayBoard` has (`nd-held-1`). `demo` is for trying the app, never an E2E fixture. After a Playwright upgrade: `npx playwright install chromium`.

## E2E server

`npm run test:e2e` builds and serves a production build on `PORT` (default 3000; the gate and `npm run release` run the same). Playwright reuses whatever serves that port, so in a worktree or beside a dev server use `PORT=<free port>`. The build lives in `.e2e-build/<port>` and touches no dev server; a restart right after a kill can fail while the old cleanup still removes that directory: wait for the port to be free. Against a running server (`BASE_URL`), `global-setup.ts` warms a cold `nuxt dev`; visual shots differ by ~1 px there.
