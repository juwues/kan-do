# Native frontend for the Mac app? Assessment (2026-12-09)

**Question:** Would a different runtime or framework (Swift, Rust or both, instead of Nuxt in Tauri's webview) make the Mac app feel snappier, mainly in terms of performance? The look stays as it is.

**Status:** assessment, not a decision. The measurements it asks for are in [`2026-12-webview-drag-profile.md`](2026-12-webview-drag-profile.md) (in progress).

---

## TL;DR

- 🎯 **Native would help in one place you'd really feel: drag and drop, plus any JS-driven motion.** Everything else is either already native in the webview or too small to perceive.
- 🦀 **Moving the task data into Rust gives no speed gain.** The data is tiny, and the time goes into rendering, not computing.
- 🍎 **If you go native, use Swift (SwiftUI/AppKit), not a Rust UI framework.**
- 💸 **A native frontend is a rewrite of about 65k lines plus a second UI kept forever** (the web and phone versions stay).
- 🔬 **Next step: measure the drag in the real desktop webview, then fix it there.** Decide on native only if a display-rate drag stays out of reach.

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

## Where native would make a difference

| Area | Gap vs native | Why |
|---|---|---|
| **Drag and drop** | 🔴 Large | dnd-kit runs on the JS main thread; every pointer move goes through Vue reactivity and layout. A native drag moves a Core Animation layer and restyles nothing. |
| **Frame rate of JS motion** | 🟠 Possibly large | WebKit has historically capped `requestAnimationFrame` at 60 Hz on 120 Hz (ProMotion) displays. If that still holds, JS-driven motion runs at half the native rate. *To be measured.* |
| Cold launch | 🟡 Small to moderate | Webview start and Nuxt hydration take several hundred ms; you notice it once per launch. |
| Scrolling, typing, CSS animations | 🟢 None | Already composited natively. |
| Memory (~100–200 MB vs ~40 MB) | 🟢 Not perceptible | Only matters on paper. |

---

## The options

### 1. Stay in the webview and fix the remaining costs ✅ recommended first

- Targets: fewer elements restyled per drag (CSS containment, cutting back the `:has()` rules), the dragged card on a pure `transform` layer, checking and lifting the rAF cap (a WebKit preference, possibly settable from `src-tauri`).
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

1. **Measure** the board drag in the real desktop webview, plus the rAF cadence on a ProMotion display, a resting board, and Chromium for comparison → `2026-12-webview-drag-profile.md`.
2. **Fix** the top causes inside the webview.
3. **Re-measure.** If the drag reaches a steady display rate → done; no rewrite.
4. **If not:** build a spike, the board's four columns with drag in SwiftUI, and compare it side by side with the Tauri board. Only a gap you can feel justifies option 2, together with the decision whether the Mac app may diverge from the web app.

Moving the data into Rust (option 4) does not change this path either way.
