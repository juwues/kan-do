# Screenshots (issue-workflow profile partial)

<!-- Full text of the profile section "Screenshots" (`.claude/issue-workflow.md`); read when: a shot beyond the board or task sheet: phone browser chrome, desktop-only pages, motion, completion effects, WebKit; embedding shots in a PR or issue comment.
     A section named in quotes without a file name ("Risk areas", "Decisions", "Copy") is a section of the profile. -->

The profile's `npm run shots` covers the board and the task sheet (German, light, both widths). Special cases beyond it:
- phone browser chrome (Safari's toolbar and status bar tint, safe areas; Playwright shows no browser bars): the iOS simulator runs the local dev server, `xcrun simctl boot <device>`, `xcrun simctl openurl <device> "http://localhost:<port>/…"`, `xcrun simctl io <device> screenshot <file>`
- desktop-only pages (`/settings/data`, `/settings/github`): `desktop-pages-shots.spec.ts` (skill `desktop-verify`)
- seeking animations by hand (`getAnimations()`): set `currentTime = t` on each; it already includes the delay, so never add the delay again
- motion (stack collapse and other script animations), in Design and Build alike: `npm run motion:film` (paused, seeked filmstrips plus jump/pop checks; usage in `scripts/motion-film.mts`). It has no nav or app-bar target: use a seeked filmstrip there.
- a defect that depends on the frames, not the endpoints (a box that skews or lags mid-glide): `npm run motion:probe` (usage in `scripts/motion-probe.mts`), a per-frame table of box sizes and positions; it judges nothing
- completion effects at 390px (headless): the mobile board shows one column page; focusing a card in Erledigt switches to that page (`focusin`). To replay a completion effect on that card, push its id into the board store's transient `confirmingTaskIds` (`store/board.ts`) through the page's Pinia instance; say in the round that the shot replays an already-done card. A real completion on desktop: the drag helpers in `.claude/rules/e2e.md`. Seek motion by timing (e.g. 150/350/600 ms) when `motion:film` has no target.
- an own Playwright script (what `npm run shots` does not cover) renders English by default: `locale: 'de-DE'` in the context; a seed rewrites `localStorage` and reloads, so wait for `seed` to leave the URL
- WebKit (the desktop app's engine): Playwright WebKit screenshots never paint `backdrop-filter`, so they verify layout and the no-blur fallback only; check blur in Chromium, the real WKWebView look is the user's manual check

## Embedding shots in a PR or an issue comment

From the profile section "Pull requests".
- screenshots: `gh pr create --attach '<path>.png#alt'` with `![alt](<same path, without #alt>)` in the body file (gh ≥ 2.99).
  - Use absolute, space-free paths in both: copy the shots to `/tmp/kd-<n>/` first (a path with spaces, like the scratchpad under "Application Support", is not matched).
  - Paths inside a `--body-file` resolve against the file's own directory: a mismatch leaves the local line and appends a second copy.
  - Never commit screenshots, open a screenshot branch or link `blob/<branch>/…` image URLs (any branch link dies after merge).
  - Later: `gh pr edit <n> --body-file <f> --attach <path>`
- issue comments with images: `gh issue comment <n> --body-file <f> --attach <path>`
