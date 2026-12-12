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
- **Focus overlay off in seeds (#394)**: helpers and `?seed=` modes write `focusEnabled: false`; opt in with `{ focus: true }` / `&focus=1`. A spec that writes `board-store` by hand with a Jetzt task runs with the overlay on.
- **App timers run on the page clock (#543)**: `installClock(context)` before the seed, then `elapse` / `elapseWindow`; never wait a timer out in real time, never `pauseAt` in a touch spec (#488). Install the clock only where a timer matters (it delays hydration timeouts) and poll a focus a keyboard step depends on. A CSS animation is not on the page clock: finish it through `document.getAnimations()`, scoped to the element and filtered to `iterations !== Infinity` (a page-wide wait never ends where a spinner animates, e.g. `/ui`). A reka `RadioGroup` is not checked by `keyboard.press('Arrow…')` (it checks a tick after focus, only while the key is down): `keyboard.down`, wait for `aria-checked`, `keyboard.up`.
- **Phone board**: it opens on page 1 while Jetzt holds a task (`SEED_TASKS` has one): reach Offen with `showColumnPage(page, 0)`. A card on an off-screen page times out `locator.click()`: scroll its page in, or `page.mouse.click` its centre. The Mehr panel is portalled: scope to `morePanel(page)`, never the bar.
- **Contrast of a rendered label**: `expectContrast` (`helpers/contrast.ts`); never rebuild it per issue.

## Notion stub and app hooks

- Server-side, on with `E2E_NOTION_STUB=1` (the Playwright config sets it) or a `notion_test_stub[:<session>]` token; state is in memory per token, `seedNotionBoard` gives each test its own. Token flags (`fail=<status>`, `create-fail=<status>`, `pages=<n>`, `status=native`, `latency=<preset|ms>`, `data=recorded` for recorded real responses (#995): `docs/testing/notion-sandbox.md`): `server/utils/notionStub.ts`. Fixtures in `tests/fixtures/notion/`. Real Notion without user clicks: the `notion-sandbox` skill. The seed plugin and the stub stay out of every shipped build (#981): `tests/config/dev-only-build-output.test.ts` reads `npm run generate`'s output (CI and `npm run release` run it with `DEV_ONLY_REQUIRE_BUILD=1`); a new seed mode needs no marker, a renamed marker fails its anchor test.
- **No `/_nuxt/` imports (#540)**: specs run against a production build (`scripts/e2e-server.mjs`), so nothing relies on dev-only behaviour; a spec never `import()`s app source in `page.evaluate`. `window.useNuxtApp()` works in every build; a composable hook goes into `window.__kandoE2E` (`plugins/e2e-seed.client.ts`), listed in its header.

## Flakes and failures

- **Gate failure that passes solo** is a load race: reproduce with `--repeat-each=12 --workers=6` before changing anything. A frame-sampler flake needs dropped frames: `MOTION_GUARD_THROTTLE=8` (#672); but a sampler red with the same box list and step in every CI run is deterministic, not load (#1209): log the boxes per frame (rAF probe) before any load repro. A CI-only sampler red is also often fonts, not load (#1226): Linux wraps text differently (a Statistik tile question 3 lines, macOS 2), so a width-dependent re-wrap jumps only there. First open the failed run's trace screencast (artifact `playwright-report-<shard>`, `data/*.zip`, `screencast/*.jpeg`) and compare the line wraps around the step; a narrower viewport (960 px) reproduces it on macOS.
- **CI-only (Linux)**: reproduce in Linux Chromium first (kd#100): `colima start`, the spec in `mcr.microsoft.com/playwright:v<the repo's @playwright/test version>-noble` against a host server (`BASE_URL=http://host.docker.internal:<port>`), the worktree mounted from under `$HOME`; `--cpus 1` exposes CI's races. A sideways-scroll flake: probe with `window.scrollTo(15, 0)` and assert `scrollX` stays 0 (kd#269). Never size layout in `100vw` (a classic scroll bar makes it wider).
- **Toast text**: Nuxt UI keeps a hidden live-region copy of every toast, so `page.getByText(...)` matches twice; scope to the list: `page.locator('[data-slot="viewport"]').getByText(...)` (the message sits in the title or the description slot, so not a slot selector).
- **Real-time races (CI-only, three in one run, #1062 #1067 #1069)**: a toast is asserted only inside `[data-slot="viewport"]` (the `getByText` rule above was broken again), never by a page-wide text match that is 1 only in the first frames; a CSS animation is sampled with the page clock or a slowed motion guard (`MOTION_GUARD_THROTTLE`), never in real time; a second click right after a hold timer starts is pressed inside the page, not as a separate Playwright round trip.
- After a layout change that hides elements, run the dependent spec once with `--timeout=8000` to list every break.

## A new spec

Prefer extending a mapped spec over a new file (a new file needs its `map` entry; a 390 spec its place in the app-shell rule of `.claude/hooks/e2e-gate.json`). A throwaway spec (a screenshot, or a Playwright-only proof such as CPU throttling that needs `tests/e2e` as `testDir`) is named `tmp-<x>.spec.ts` and deleted before the first end of turn: the Stop hook's gate-map test fails on any unmapped spec there (#870, #1169).

## Seed modes

`?seed=<mode>` (`npm run dev`, `/tasks?seed=local`; `notion` and `mixed` need `npm run dev:e2e`): every mode and option is listed in the header of `plugins/e2e-seed.client.ts`. E2E helpers: `seedLocalBoard`, `seedNotionBoard`, `seedMixedBoard`, `seedNewDayBoard` (with `newDayBackTasks()`). The Local seed has no not-planned tasks: `seedNewDayBoard` has (`nd-held-1`). `demo` is for trying the app, never an E2E fixture. After a Playwright upgrade: `npx playwright install chromium`.

## E2E server

`npm run test:e2e` builds and serves a production build on `PORT` (default 3000; the gate and `npm run release` run the same). Playwright reuses whatever serves that port, so in a worktree or beside a dev server use `PORT=<free port>`. The build lives in `.e2e-build/<port>` and touches no dev server; a restart right after a kill can fail while the old cleanup still removes that directory: wait for the port to be free. Stop your own server only by its port's PID (`lsof -ti tcp:<port> -sTCP:LISTEN | xargs kill`). `BASE_URL=http://localhost:<port>` targets a running server instead (no build; `global-setup.ts` warms a cold `nuxt dev`; visual shots differ by ~1 px).
