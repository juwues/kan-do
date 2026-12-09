# Native frontend for the Mac app? Assessment (2026-12-09)

**Question:** Would a different runtime or framework (Swift, Rust or both, instead of Nuxt in Tauri's webview) make the Mac app feel snappier, mainly in terms of performance? The look stays as it is.

**Status:** assessment, not a decision. Measured in the real desktop webview on 2026-12-09: [`2026-12-webview-drag-profile.md`](2026-12-webview-drag-profile.md) (summary in "Measured in the desktop webview" below). Fixes: #1135, #1136, #1137.

---

## TL;DR

- 🎯 **Native would help in one place you'd really feel: drag and drop, plus any JS-driven motion.** Everything else is either already native in the webview or too small to perceive.
- 🦀 **Moving the task data into Rust gives no speed gain.** The data is tiny, and the time goes into rendering, not computing.
- 🍎 **If you go native, use Swift (SwiftUI/AppKit), not a Rust UI framework.**
- 💸 **A native frontend is a rewrite of about 65k lines plus a second UI kept forever** (the web and phone versions stay).
- 🔬 **Measured: the webview can drag at ~117 fps on a 70-task board** once two WebKit throttles are lifted. What holds it back today is fixable without a rewrite: Low Power Mode (a user setting, halves the frame rate), WebKit's 60 Hz cap, and one dnd-kit hot spot.
- ➡️ **Next step: fix those three in the webview (#1135, #1136, #1137), then re-measure.** Decide on native only if a steady display-rate drag stays out of reach.

---

## Where the time goes today

Tauri on macOS renders with **WKWebView**, Safari's engine. Scrolling, typing and CSS animations of `transform`/`opacity` already run on the system compositor, so in those areas the app already performs like a native one.

Costs measured so far, in Chromium (issue #275, #376):

| Cost | Kind |
|---|---|
| A drag restyles ~17,500 elements (26,000 before the #275 fixes) | CSS style / layout |
| Opening the task sheet restyled ~4,800 elements (1,160 after fixes) | CSS `:has()` rules |
| Resting board with a Jetzt task: 60 frames, 42 layouts/s (fixed: 1/1) | animation of `width`, rAF loop |
| Statistik page: ~100 ms render + compute; the rest was code-chunk loading (fixed by idle preload) | mostly loading |

**Pattern:** the costs are in the DOM rendering pipeline (style recalc, layout, Vue diffing), not in app logic.

---

## Measured in the desktop webview (2026-12-09)

Sandboxed Tauri window (WKWebView) vs headless Chromium, same production build, synthetic boards. Full method and numbers: [`2026-12-webview-drag-profile.md`](2026-12-webview-drag-profile.md).

**Frame rate (`requestAnimationFrame`) on the 120 Hz built-in display:**

| Low Power Mode | WebKit default | 60 fps preference off |
|---|---|---|
| On (the user's setting, also on mains power) | 30 Hz | 60 Hz |
| Off | 60 Hz | **120 Hz** |

**Board drag:**

| Board | As run today (Low Power Mode on, 60 Hz cap) | WKWebView at 120 Hz | Chromium at 60 Hz |
|---|---|---|---|
| 70 tasks | 30 fps, no long frames | ~117 fps, 4–6 long frames (18–23 ms) per two drags | 0 long frames |
| 300 tasks | 28 fps, 3.7 % long frames up to 152 ms | ~99 fps, 66–78 ms frames when cards shift | 0 long frames (max 13 ms) |

**Resting board with a Jetzt task:** about 1 frame/s and a few ms/s in both engines. Fine.

**What the numbers say:**

- 🔋 **Low Power Mode halves WebKit's frame rate.** It's a user setting; "Only on Battery" doubles the rate on mains power at once.
- 🎚️ **WebKit caps at 60 Hz by default.** A private WebKit preference lifts it to 120 Hz → #1136.
- 🐢 **The long frames are one dnd-kit hot spot:** `getAnimations()` on every shifted card at each sort step, 14 ms (70 tasks) / 54 ms (300 tasks) in WebKit, near 0 in Chromium → #1135.
- 🎯 **Steady frames are dnd-kit's per-move hit test** (1.8–4.3 ms), which shrinks if off-screen cards are skipped → #1137.
- ✅ **No whole-page restyles** and no measurable `:has()` cost any more in WKWebView.
- ❓ **Not measured:** input latency, hover cost with a real pointer, a native app's behaviour in Low Power Mode, a few unexplained 40–260 ms pauses right after drags.

**Verdict:** after #1135 and #1136, a steady 120 Hz drag on a 70-task board is plausible in the webview (estimated). Only a native frontend would remove the rest: WebKit's Low Power Mode throttle (if native isn't throttled too), the private-API dependency, and ~1–2 ms of JS/DOM work per frame.

---

## Where native would make a difference

| Area | Gap vs native | Why |
|---|---|---|
| **Drag and drop** | 🟠 Moderate (measured) | dnd-kit runs on the JS main thread. Measured: ~117 fps on 70 tasks with long frames when cards shift, all from one fixable hot spot (#1135). A native drag moves a Core Animation layer and restyles nothing. |
| **Frame rate of JS motion** | 🟡 Fixable (measured) | WKWebView caps at 60 Hz on 120 Hz displays, and Low Power Mode halves it. The cap lifts through a private WebKit preference (#1136). |
| Cold launch | 🟡 Small to moderate | Webview start and Nuxt hydration take several hundred ms; you notice it once per launch. |
| Scrolling, typing, CSS animations | 🟢 None | Already composited natively. |
| Memory (~100–200 MB vs ~40 MB) | 🟢 Not perceptible | Only matters on paper. |

---

## The options

### 1. Stay in the webview and fix the remaining costs ✅ recommended first

- Targets, from the measurements: dnd-kit's per-card `getAnimations()` (#1135), the 60 Hz cap (#1136), skipping off-screen cards in the hit test (#1137). The suspected restyle and `:has()` costs did not show up in WKWebView.
- Correction after #1135: the sort-step cost was a restyle after all. Card-level `:has()` rules made WebKit restyle every card at each sort step; `getAnimations()` was only the first call to force it. With those rules replaced and off-screen cards skipped (#1137), a 300-task drag runs at 120 to 122 fps in WKWebView (was 90); details in `2026-12-webview-drag-profile.md`, "Correction".
- Cost: days. Keeps the web and phone versions, every test, the design system and the agent tooling.

### 2. Native frontend in Swift with the current look

- The **only** route that removes the DOM pipeline at its root: no CSS cascade, no layout passes, motion at 120 Hz on Core Animation.
- Custom styling in SwiftUI is fine; rebuilding the Nuxt UI look by hand is real work.
- Cost: a rewrite of ~65k lines of Vue/TS, including the sync logic (`useTaskSync`, the source adapters), a second UI next to the web and phone versions forever, and no Playwright, visual regression, Impeccable gate or i18n tooling on that side. Agents are less reliable at SwiftUI than at Vue.

### 3. Rust UI framework (GPUI, iced, Slint, egui, Dioxus native) ❌

- These draw their own pixels. GPUI (the framework behind the Zed editor) proves 120 fps is possible.
- But macOS text editing, IME, accessibility (VoiceOver) and system behaviour have to be rebuilt or go missing. The app would be fast but feel *less* like a Mac app than it does now.

### 4. Rust as the data core (tasks in memory in Rust, statistics computed there) ❌ for speed

- **The data is tiny:** the real data file is 110 KB, with 69 tasks, 70 completion records and 84 work sessions. Statistics over that take well under 1 ms in JS, and still only milliseconds at 100× the size.
- **It would be slower:** Vue has to hold the data in JS to render it. Every read or change through Rust crosses the Tauri bridge as async JSON, which is tens to hundreds of µs per call instead of nanoseconds. You'd also end up with two copies to keep in sync.
- **Where a bigger Rust core would make sense (not for speed):**
  - work that must keep running while macOS throttles a hidden webview (sync, timers, the Now window's data; ADR 020 works around this today);
  - one data owner for several native surfaces (menu-bar extra, widget, native Now window);
  - truly heavy features later (full-text search over years of history, local embeddings).

### 5. Hybrid: small native surfaces 💡 cheap way to try native

- Candidates: the floating Now window as a Swift `NSPanel` (its data already arrives as a snapshot relayed through Rust, ADR 020), a menu-bar extra, widgets.
- You get hands-on SwiftUI experience without betting the app on it.

---

## Recommendation and decision path

1. ~~**Measure** the board drag in the real desktop webview, plus the rAF cadence on a ProMotion display, a resting board, and Chromium for comparison~~ → done 2026-12-09, `2026-12-webview-drag-profile.md`.
2. **Fix** the top causes inside the webview: #1135, #1136, #1137. Quick win meanwhile: Low Power Mode on "Only on Battery".
3. **Re-measure.** If the drag reaches a steady display rate → done; no rewrite.
4. **If not:** build a spike, the board's four columns with drag in SwiftUI, and compare it side by side with the Tauri board. Only a gap you can feel justifies option 2, together with the decision whether the Mac app may diverge from the web app.

Moving the data into Rust (option 4) does not change this path either way.
