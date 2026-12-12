# Board drag and resting board in the desktop webview (WKWebView), 2026-12-09

Frame timing of Kan-do's board in the real desktop webview (Tauri on WKWebView, macOS), against the same build, board and harness in Chromium. Measured for the decision between a native (Swift) frontend and staying in the webview, with smooth motion and performance as the criteria. Earlier numbers (#275, `npm run perf:audit`) were Chromium only.

Every number below is **measured** unless marked *estimated*. Nothing in the app's behaviour was changed; the harness is opt-in (see "How to rerun").

## Correction (#1135, #1137): the sort-step cost was a restyle, not `getAnimations()`

The split below charges each DOM call with the time spent inside it, so a call that forces a pending style recalculation carries that recalculation. At a sort step `getAnimations()` was simply the first such call. Measured in the build of #1135 (same harness, Low Power Mode off, 120 Hz uncapped):

- A patch that made dnd-kit read `document.getAnimations()` once per task instead of once per card moved the same 17 / 49 ms (70 / 300 tasks) into `document.getAnimations()`. A build without any `getAnimations()` call moved it into `getBoundingClientRect()` (56 to 60 ms on 300 tasks).
- Deleting CSS rules by selector before the drags found the cause: six `:has()` rules on the card (`.task:has(…)`, `.task-footer:has(…)`, `.chip-slot:has(…)`) make WebKit restyle every card when dnd-kit moves a card in the DOM. Without them the 300-task spike fell from 72 to 22 ms; without only the list-level `.task-list:has(…)` nothing changed.
- #1135 replaced those rules with classes the card sets itself (no visible change), and `tests/config/rule-contracts.test.ts` now refuses a `:has()` on a card. #1137 added `content-visibility: auto` to board cards on desktop pointers.

| WKWebView, 120 Hz | 70 cross | 70 reorder | 300 cross | 300 reorder |
|---|---|---|---|---|
| before: fps, long frames, worst frame | 114.9, 11 of 273, 30 ms | 116.7, 6 of 183, 24 ms | 90.2, 16, 104 ms | 91.6, 10, 87 ms |
| #1135: fps, long frames, worst frame | 119.8, 6, 15 ms | 121.8, 0, 6 ms | 117.0, 9, 35 ms | 119.4, 6, 17 ms |
| #1135 + #1137: fps, long frames, worst frame | 121.0, 7, 10 ms | 122.2, 3, 7 ms | 119.6, 8, 21 ms | 121.7, 5, 12 ms |
| steady frame (split), before → #1135 → + #1137 | 2.22 → 2.25 → 2.08 ms | 2.28 → 2.19 → 2.06 ms | 3.65 → 4.11 → 2.82 ms | 3.81 → 3.95 → 2.81 ms |

The "Short answer" and section 5 below keep their original wording; read "`getAnimations()`" there as "the restyle the first call after a sort step forces".

## Short answer

- **The webview's frame rate is set by two WebKit policies, not by Kan-do's work.** By default WKWebView renders at most 60 fps, also on the 120 Hz ProMotion display (WebKit's "Prefer Page Rendering Updates near 60fps" flag), and **macOS Low Power Mode halves that again to 30 fps**. Low Power Mode is on on this Mac, also on mains power, so the user's app currently runs its animations at 30 fps. With the private flag switched off and Low Power Mode off, the same window reaches 120 Hz.
- **Steady drag frames are cheap in WKWebView**: 1.8 to 2.1 ms of main-thread time per frame on 70 tasks and 3.6 to 4.3 ms on 300 tasks, at full CPU speed. That fits the 8.3 ms budget of a 120 Hz frame. WKWebView costs 15 to 45 % more than Chromium per steady frame.
- **The jank comes from one hot spot in a dependency.** At every sort step (the card crosses a column boundary or passes another card), dnd-kit calls `Element.getAnimations()` on every card whose position changed. In WebKit that takes 14 ms on 70 tasks and 54 ms on 300 tasks per step (23 and 64 to 79 ms in Low Power Mode). In Chromium it costs nearly nothing. This makes the 4 to 6 long frames per drag in WKWebView; Chromium has none.
- **Verdict:** with that hot spot fixed and the 60 fps flag switched off, a steady 120 Hz drag on a 70-task board is plausible in the webview (*estimated*). A native frontend would avoid WebKit's Low Power Mode halving, the reliance on a private WebKit flag, and about 1 to 2 ms of JS and DOM work per frame. Kan-do's own per-frame work is not what limits smoothness.

## Device and software

| | |
|---|---|
| Mac | MacBook Pro 14" (Mac15,6), Apple M3 Pro, 36 GB |
| macOS | 27.0 (build 26A5421a) |
| Displays | built-in Liquid Retina XDR, ProMotion (`NSScreen.maximumFramesPerSecond` 120, refresh interval 8.33 to 41.7 ms), 1512x982 pt at 2x; external LG HDR QHD 2560x1440 at 60 Hz, 1x, main display |
| Power | on mains power. **Low Power Mode on** (`pmset lowpowermode 1`) for most runs; the user switched it off for the runs marked "LPM off" |
| Tauri / wry / tao | 2.13.0 / 0.58.2 / 0.38.0 |
| WebKit (system) | 22625.1.29.11.25 |
| Chromium | Playwright 1.65.2, HeadlessChrome 159.0.8154.6 |
| App | commit 6acf55fe, production build (`npm run generate`), served by the harness's static server |
| Window | 1200x800 pt; on the built-in display (DPR 2) unless stated otherwise. Chromium viewport 1200x800 at DPR 2 |

Boards (synthetic, never the user's data): **70 tasks** (Offen 34, Jetzt 1 with a running timer, Wartet 12, Erledigt 23; 1,897 DOM nodes in WKWebView) and **300 tasks** (149 / 1 / 50 / 100; 7,079 nodes). Same task shape as `perf:audit`. The focus overlay is on, which is the app default.

## 1. requestAnimationFrame cadence in the Tauri window

Idle board, a bare rAF loop for 3 to 5 s. The first value is the Hz of the median interval, which WebKit's 1 ms clock rounds (17 ms reads as 58.8 Hz). The value in brackets is the mean rate.

| Display | Low Power Mode | WebKit 60 fps preference | rAF |
|---|---|---|---|
| built-in 120 Hz | on | on (default) | **30 Hz** (30.0) |
| built-in 120 Hz | on | off | 59 Hz (59.8) |
| external 60 Hz | on | on (default) | **30 Hz** (30.0) |
| external 60 Hz | on | off | 30 Hz (30.0) |
| built-in 120 Hz | off | on (default) | **60 Hz** (60.0) |
| built-in 120 Hz | **off** | **off** | **120 Hz** (119.6) |
| external 60 Hz | off | on (default) | 60 Hz (60.0) |
| Chromium (headless) | either | n/a | 60 Hz (fixed by headless mode) |

- **Capped at 60 Hz:** yes. WebKit's feature `PreferPageRenderingUpdatesNear60FPSEnabled` defaults to on in WKWebView. The sandbox log reads `PreferPageRenderingUpdatesNear60FPSEnabled true -> true`.
- **It can be lifted:** switching the feature off through the private `-[WKPreferences _setEnabled:forFeature:]` (the feature object comes from `+[WKPreferences _features]`, key `PreferPageRenderingUpdatesNear60FPSEnabled`) gives 120 Hz on the ProMotion display. The change applies to a live webview; no recreation is needed. In `src-tauri` this takes about 30 lines of objc2 in `setup()` on the main window's `WKWebView` (`with_webview`). `src-tauri/src/perf_probe.rs` does exactly this, but only in debug builds started with `KANDO_PERF_WEBKIT=fps-uncapped`. Shipping it means using private API: guard every selector with `respondsToSelector:` (the probe does) and expect a macOS update to remove or rename the feature. The app would then fall back to 60 Hz, not break.
- **Low Power Mode halves WebKit's rendering rate** (30 instead of 60, 60 instead of 120). This was confirmed by toggling Low Power Mode with everything else unchanged. Neither `WKWebView` nor `WKPreferences` has a selector that turns this throttle off. It is WebKit policy, so Safari does the same. Low Power Mode also slows the CPU: the main-thread probe loop ran 36,000 iterations/s with it on and 48,000 to 54,000/s with it off. Steady drag frames cost 40 to 60 % more in Low Power Mode (table 2b).

## 2. Frame timing during a board drag (WKWebView)

**Drag:** synthetic pointer events dispatched between frames, one move per frame, as real input arrives:

- **Cross:** the first Offen card to Wartet in 90 steps, passing over Jetzt.
- **Reorder:** the first Offen card down past three cards in 60 steps.

Each drag is followed by 10 held frames and the release. "Long frame" means a frame interval over 1.5x the display interval. "Main-thread time" runs from the frame's first rAF callback to the end of its rendering update. All 80+ drags landed where intended (the card ended up in Wartet, or the order changed).

### 2a. As the user runs it today (Low Power Mode on, WebKit default: 30 Hz)

| Board | Drag | fps | long frames | main-thread ms/frame: median / mean / p95 / max |
|---|---|---|---|---|
| 70 | cross (3 drags) | 30.0 | 0 of 270 | 2 / 3.6 / 5 / 36 |
| 70 | reorder (3) | 30.0 | 0 of 180 | 2 / 3.5 / 5 / 30 |
| 300 | cross (3) | 28.0 | 10 (3.7 %), worst interval 163 ms | 5 / 10.4 / 18 / 152 |
| 300 | reorder (3) | 28.0 | 7 (3.9 %), worst 165 ms | 5 / 9.9 / 17 / 119 |

At 30 Hz the 33 ms budget hides the 70-task spikes. Low Power Mode on with the 60 fps flag off (60 Hz): 70 tasks 59.7 / 60.3 fps with 9 / 6 long frames (3.3 %), max 35 ms. 300 tasks 52.6 / 50.9 fps, max 120 / 135 ms.

### 2b. Full CPU at 120 Hz (Low Power Mode off, 60 fps flag off; 2 drags each, split instrumentation on)

| Board | Drag | fps (of 120) | long frames | main-thread ms/frame: median / mean / p95 / max |
|---|---|---|---|---|
| 70 | cross | **116.3** | 6 of 180 (3.3 %) | 2 / 2.4 / 3 / 23 |
| 70 | reorder | **117.5** | 4 of 120 (3.3 %) | 2 / 2.6 / 3 / 19 |
| 300 | cross | 98.7 | 6, 10 frames over budget | 3 / 5.6 / 9 / 78 |
| 300 | reorder | 99.8 | 4, 7 over budget | 3 / 6.3 / 9 / 71 |

The long frames sit at fixed points in every repeat:

- **Cross drag:** move steps 38, 41 and 52, where the card leaves Offen, crosses Jetzt and enters Wartet.
- **Reorder:** steps 17 and 47, the sort swaps.

**The drop** (the set-down after release, worst frame per drag, Low Power Mode on): WKWebView 20 to 32 ms on 70 tasks. On 300 tasks: 123 to 163 ms for a cross drop, 25 to 97 ms for a reorder. Chromium 3 to 4 ms and 8 to 11 ms. The drop phase was not split by API. That it has the same cause as the sort steps is *inferred*.

### 2c. Where the time goes (WKWebView vs Chromium, Low Power Mode off)

**Instrument:** in split mode the harness wraps the DOM calls a drag makes and sums the time spent inside each:

- **forced:** reads that force style, layout or a hit test (`getBoundingClientRect`, `elementFromPoint`, offset/client/scroll getters, `getComputedStyle`)
- **writes:** attribute, class, inline style and node moves
- **other:** Web Animations, selector queries, DOM order

It also takes the JS phase (rAF callbacks plus their microtasks, so Vue's render flush and dnd-kit's effects) and the engine's own rendering after it (style and layout left over, compositing, painting, layer commit). WebKit's `performance.now()` has 1 ms resolution, so these are means over all frames.

**Steady frames** (all frames within 1.5x budget; ms per frame):

| | total | script | forced reads (of it `elementFromPoint`) | DOM writes | engine rendering |
|---|---|---|---|---|---|
| WKWebView 70, cross | 1.83 | 0.45 | 0.93 (0.9) | 0.02 | 0.43 |
| WKWebView 70, reorder | 2.08 | 0.37 | 1.23 (1.2) | 0.00 | 0.47 |
| WKWebView 300, cross | 3.57 | 0.39 | 2.14 (2.1) | 0.02 | 1.02 |
| WKWebView 300, reorder | 4.32 | 0.37 | 2.64 (2.6) | 0.02 | 1.30 |
| Chromium 70, cross | 1.56 | 0.38 | 0.72 (0.7) | 0.02 | 0.41 |
| Chromium 300, cross | 2.88 | 0.56 | 1.29 (1.3) | 0.02 | 0.98 |

**Spike frames** (over 1.5x budget):

| | frames | total | `Element.getAnimations()` | script | forced reads | engine rendering |
|---|---|---|---|---|---|---|
| WKWebView 70, cross | 6 | 20.0 | **14.7** | 2.5 | 0.8 | 1.8 |
| WKWebView 70, reorder | 4 | 18.3 | **13.8** | 2.3 | 1.3 | 1.0 |
| WKWebView 300, cross | 6 | 66.3 | **53.7** | 6.0 | 2.2 | 3.8 |
| WKWebView 300, reorder | 4 | 65.5 | **53.0** | 5.3 | 1.8 | 5.0 |
| WKWebView 300, cross, Low Power Mode on | 6 | 99.8 | **78.7** | 8.0 | 3.3 | 8.8 |
| Chromium 70 / 300 | 0 | worst frame 5.6 / 12.8 ms | | | | |

**Chromium's own trace of a cross drag** (per frame, tracing overhead included):

| Board | style | restyled elements | layout | hit test | prepaint + paint | layerize | commit |
|---|---|---|---|---|---|---|---|
| 70 | 0.74 ms | 26 | 0.02 ms | 0.24 ms | 0.13 ms | 0.37 ms | 0.12 ms |
| 300 | 0.68 ms | 26 | 0.04 ms | 0.65 ms | 0.24 ms | 0.81 ms | 0.31 ms |

The largest single style recalculation in the move phase was 1.8 ms for 25 elements. There was no whole-page restyle: the `:has()` and board-wide rules fixed in #275 and #285 no longer show up in a drag. WebKit has no such trace for an agent (no Web Inspector without a GUI). The split above is the WKWebView equivalent.

**Where it comes from:** `@dnd-kit/dom` 0.5.3. `Sortable.animate()` (`sortable.js`, the index or group effect) runs for every sortable whose index changed. It calls `element.getAnimations()` to cancel running shift transitions, then `refreshShape()`. That builds a `DOMRectangle`, and `getProjectedTransform()` (`utilities.js`) calls `element.getAnimations()` again. One sort step therefore makes two calls per shifted card. In WebKit each call costs about 0.1 to 0.25 ms (*estimated* from the totals and call counts), in Chromium nearly nothing. The steady part is dominated by dnd-kit's per-move `document.elementFromPoint` (its `elementFromPoint` computed value, used to find scrollable ancestors for auto-scroll). Its cost grows with the size of the DOM.

## 3. Chromium comparison (same build, board and harness, headless at 60 Hz)

| Board | Drag | fps | long frames | main-thread ms/frame: median / mean / p95 / max |
|---|---|---|---|---|
| 70 | cross (3) | 60 | 0 | 1.8 / 2.0 / 2.9 / 8.5 |
| 70 | reorder (3) | 60 | 0 | 1.8 / 1.9 / 2.9 / 5.1 |
| 300 | cross (3) | 60 | 0 | 3.4 / 3.8 / 7.0 / 16.1 |
| 300 | reorder (3) | 60 | 0 | 3.4 / 3.8 / 6.1 / 10.8 |

These rows are with Low Power Mode on. With it off: 70 tasks mean 1.56 / 1.58 ms, max 5.6 / 3.8 ms. 300 tasks mean 2.88 / 2.96 ms, max 12.8 / 6.7 ms.

**The gap, per frame at full CPU:** steady frames cost about 15 % more in WKWebView on 70 tasks (1.83 vs 1.56 ms) and about 25 to 45 % more on 300 tasks (3.6 to 4.3 vs 2.9 ms). Sort steps cost 18 to 20 ms vs under 6 ms on 70 tasks, and 66 ms vs under 13 ms on 300 tasks. Drop frames are 20 to 30 ms vs 3 to 4 ms, and up to 160 ms vs 10 ms. Headless Chromium cannot run at 120 Hz, so the comparison is main-thread cost per frame, not delivered fps.

## 4. Resting board with a task in Jetzt (all-day state)

The window is in the background: the harness sends the window a `blur`, which lights the focus overlay as the app does when it loses focus. Low Power Mode off, 20 s. WKWebView has no frame or task counters for a page. The harness runs a MessageChannel ping-pong: its iterations per second fall by the main-thread time other work takes, and its gaps of 1.5 ms or more show the larger blocks. Chromium uses its own counters (`Performance.getMetrics` and a trace, as `perf:audit` does).

| | overlay lit | frames/s | main-thread time/s | blocks of 1.5 ms or more | DOM mutations/s |
|---|---|---|---|---|---|
| WKWebView 70, Jetzt | yes | ~1 (*estimated* from 1.2 mutations/s and no running animation) | blocks 3.7 ms; probe 54,500 it/s vs 53,900 without Jetzt (no difference within the 50,600 to 57,200 spread) | 1.2/s, 2 to 9 ms | 1.2 |
| WKWebView 300, Jetzt | yes | ~1 (*estimated*) | blocks 5.2 ms; probe 52,900 it/s (−2 %, within noise) | 1.3/s, 2 to 10 ms | 1.2 |
| WKWebView 70, no Jetzt | no | 0 (*estimated*) | blocks 2.8 ms | 0.9/s | 0 |
| Chromium 70, Jetzt | yes | 1.0 | 5.5 ms (1 layout, 1 style recalc/s) | | 1.2 |
| Chromium 300, Jetzt | yes | 1.0 | 21.2 ms | | 1.2 |
| Chromium 70, no Jetzt | no | 0 | 3.5 ms | | 0 |

The resting board is quiet in both engines: one timer tick per second and one rendering update. The tick's cost grows with the board (Chromium: 5.5 ms/s on 70 tasks, 21 ms/s on 300; #286, the per-second store write). WKWebView's probe cannot resolve a few ms/s; its blocks show the same single tick of 2 to 10 ms.

**Open observation:** in two earlier runs the resting phase came right after ten drags. WKWebView then showed a few main-thread blocks of 40 to 65 ms (70 tasks) and 220 to 260 ms (300 tasks) within the first seconds. Likely garbage collection, a debounced data write, or the overlay relighting; not pinned down. A fresh board never showed them.

## 5. Remaining cost causes, ranked, with candidate fixes (named, not implemented)

1. **dnd-kit's per-card `getAnimations()` at every sort step and drop** (WebKit only). 14 ms of a 20 ms frame on 70 tasks, 54 of 66 ms on 300 tasks, worse in Low Power Mode.
   - **Fix:** patch `@dnd-kit/dom` (a local patch, or upstream) so that `Sortable.animate()` and `getProjectedTransform()` stop calling `element.getAnimations()` per element. Either read `document.getAnimations()` once per frame and filter by target (the library already caches it this way in `forceFinishAnimations`), or remember which elements it started a transition on (a `WeakMap`) and skip the rest. A smaller step: no shift animation for sortables outside the viewport.
   - **Gain (*estimated*):** sort-step frames 20 → ~5 ms on 70 tasks (no missed frame at 60 Hz, at most one at 120 Hz) and 66 → ~12 ms on 300 tasks. The drop frames likely shrink too (inferred).
2. **WebKit's 60 fps preference.**
   - **Fix:** switch `PreferPageRenderingUpdatesNear60FPSEnabled` off through private `WKPreferences` API in `src-tauri` (as `perf_probe.rs`).
   - **Gain:** 60 → 120 Hz on the ProMotion display (measured; drag on 70 tasks reaches 116 to 118 fps). It only helps once fix 1 removes the sort-step frames, and it depends on private API.
3. **dnd-kit's per-move hit test** (`document.elementFromPoint`, for auto-scroll ancestors). The biggest part of a steady frame: 0.9 to 1.2 ms of 1.8 to 2.1 ms on 70 tasks, 2.1 to 2.6 ms of 3.6 to 4.3 ms on 300 tasks.
   - **Fix:** `content-visibility: auto` with `contain-intrinsic-size` on the cards (or on the column lists), so hit testing, layout and painting skip off-screen cards (most of Offen is off-screen at this window size). Or a dnd-kit setting or plugin that looks for scroll ancestors only near a scroll edge.
   - **Gain (*estimated*):** steady frame −0.5 ms on 70 tasks, −1.5 to 2 ms on 300 tasks.
4. **Engine rendering after JS** (style, layout, compositing, commit): 0.4 to 0.5 ms on 70 tasks, 1.0 to 1.3 ms on 300 tasks. Chromium restyles about 26 elements per frame, with no whole-page restyle.
   - **Fix:** CSS containment (`contain: layout paint` on columns and cards); the dragged card already moves on its own layer (dnd-kit's `will-change: translate`).
   - **Gain (*estimated*):** ≤ 0.3 ms per frame.
5. **The `:has()` rules.** Not visible in drag frames any more: the board-wide ones went in #275 and #285. The remaining `.task-list:has(…)` in `assets/css/dnd.css:74` is scoped to one list.
   - **Gain (*estimated*):** ~0.
6. **Low Power Mode halving.** Not fixable inside the webview: there is no SPI, and it is WebKit policy. It also slows the CPU, so every frame costs 40 to 60 % more.

## 6. Verdict

**Can the webview reach a steady display-rate drag on this Mac?** Plausibly yes, for the user's board size, with two changes (*estimated*):

- **Fix 1 (dnd-kit's `getAnimations` hot spot)** removes the only long frames on a 70-task board.
- **Fix 2 (the 60 fps flag)** lifts the cap to the ProMotion rate.

Steady frames already take 1.8 to 2.1 ms of an 8.3 ms budget. On 300 tasks, steady frames fit as well (3.6 to 4.3 ms). Sort steps would still miss about one 120 Hz frame each after fix 1 (*estimated*).

**What remains that only a native frontend removes:**

- **WebKit's Low Power Mode throttle.** Measured: 30 fps by default and 60 fps uncapped while Low Power Mode is on, and it is on on this Mac on mains power. As long as the user keeps Low Power Mode on, the webview animates at 30 fps whatever Kan-do does. A native Core Animation app is not subject to WebKit's throttle. Whether macOS caps native ProMotion animation in Low Power Mode was **not measured** here.
- **The private-API dependency** for anything above 60 Hz.
- **The JS/DOM layer itself:** about 1 to 2 ms per frame (hit test, Vue, dnd-kit), and a second process for rendering (WebContent to UI process layer commit).

Input-to-photon latency was not measured, so whether that second process adds a felt frame of lag is unknown.

**For the decision:** the measured gap is a WebKit power policy plus one fixable dependency hot spot, not a general WebKit slowness for this board. Fix 1 is cheap and shows its effect in Chromium-independent numbers. Fixes 1 and 2 plus one look at the Low Power Mode question are the next measurement, ahead of a rewrite.

## Method and limits

- **WKWebView run:** a sandboxed `tauri dev` per board (docs/testing/tauri-dev-sandbox.md). Throwaway `HOME`, identifier `io.github.jaylouiz.kan-do.sandbox-3192`, `KANDO_SANDBOX_BACKGROUND=1`, the window on screen but behind every other window (`alwaysOnBottom`) and never focused. An invisible window does not render, and a covered window counts as hidden to WebKit, so `KANDO_PERF_WEBKIT=no-occlusion` switches WebKit's window-occlusion detection off (private `_setWindowOcclusionDetectionEnabled:`). The page then reports `visibilityState: visible` and renders normally. In every run the front app was never the sandbox app (`lsappinfo front` before and after), and the real data folders' checksums were unchanged.
- **Same harness in both engines:** `scripts/webview-perf/harness.js` is injected by the harness's static server into the production build. The WKWebView window's `devUrl` points at that server; Chromium navigates to it. Board data: a pre-written data file for the desktop, `localStorage` for Chromium, both from `scripts/webview-perf/board.mjs`.
- **Synthetic pointer events:** these are `isTrusted: false`, so they cause no `:hover` restyles and skip the OS input path. Real-pointer drags were not run (they would take the user's pointer). Hover restyles on cards under a real pointer would add some work per frame.
- **WebKit's `performance.now()` is coarsened to 1 ms:** per-frame medians are rounded, so means are given for the breakdowns.
- **Split mode wraps DOM APIs** (a few µs per call); the plain runs in 2a do not.
- **Load and run-to-run spread:** the user worked in other apps during all runs, and Chromium ran on the same machine. Repeats differed by up to ~20 %. Low Power Mode doubled spike costs (table 2c).
- **Low Power Mode by run:**
  - on: tables 2a and 3 (first rows), and the 2c row marked "Low Power Mode on"
  - off: table 2b, 2c (except that row), table 4, and the Chromium "Low Power Mode off" values in 3
  - Section 1 lists it per row.
- **Questions this machine could not answer:** input latency, the native Low Power Mode behaviour, and a Web Inspector timeline of WKWebView (it needs Safari's GUI).

## How to rerun

```bash
npm run generate                                   # the production build the harness serves (.output/public)
# Chromium (headless, no window):
node scripts/webview-perf/run-chromium.mjs --sizes 70,300 [--only split|rest] [--trace] [--out /tmp/chromium.json] [--drop-rules <regex>]
# WKWebView (sandboxed tauri dev, window behind every other window, never focused; first run compiles the debug app):
node scripts/webview-perf/run-webview.mjs --sizes 70,300 --display builtin --webkit no-occlusion[,fps-capped] \
     [--only split|rest] [--plan raf] [--no-jetzt] [--out /tmp/webkit.json] [--drop-rules <regex>]
```

- `--only split` runs the per-API breakdown, `--only rest` the resting board, `--plan raf` only the rAF cadence; no option runs the full plan (rAF, 3+3 drags, 2+2 split drags, rest).
- `--drop-rules <regex>` (#1160) deletes every style rule whose selector matches the regex (nested `@media`/`@layer`/CSS nesting and `@import`ed sheets included) before the drags: the bisection that found the `:has()` cause in 4 runs (`--drop-rules ':has\('`, then narrower). The run is labelled `…-drop`, the env report carries `droppedRules` (count, sample selectors, unreadable sheets) and the runner warns when the count is 0: a regex that matches nothing is a baseline, not a finding. Without the flag nothing changes.
- In the split summaries every `topApi` entry reads `name ms ×calls`, both per frame (#1160). A style flush is charged to whichever API triggers it (#1135: a patched `document.getAnimations` cost the same as the original), so the time alone says nothing about the API: a high time at a low count points at a flush, a high count at the API itself. Drop the suspected rules or calls before assuming a per-call cost.
- `--display external` puts the window on the main display.
- `--webkit` takes `no-occlusion` (needed for any number), `fps-capped` (60 fps preference back on, the pre-#1136 baseline), `fps-uncapped` (off; the default of every build since #1136, `src-tauri/src/webview_rate.rs`) and `fps-missing` (runs the lookup with a key WebKit lacks: a warning, the preference untouched). These options are read only by debug builds, in `src-tauri/src/perf_probe.rs`.
- Each run prints a JSON summary per board and writes the raw frames to `--out`.
- Check `pmset -g | grep lowpowermode` before comparing runs.
