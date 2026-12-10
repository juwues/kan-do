---
paths:
  - "catalog/**"
  - "dev-tools/ui-catalog/**"
  - "pages/ui.vue"
  - "tests/e2e/ui-catalog.spec.ts"
  - "tests/e2e/snapshots/ui-catalog/**"
  - "scripts/ui-manifest.mjs"
---
# `/ui` Components engine (#66, epic #58 D2/D3)

The entry format and the dev-only boundary are in the header of `catalog/types.ts`; `entryProblems` (`dev-tools/ui-catalog/validateEntry.ts`, run by `tests/devtools/ui-catalog/entries.test.ts`) enforces the folder and file names, state labels, ids, i18n keys, samples-or-`sampleNote`, every kit component having an entry (`missingEntries`) and every fixture being used; `boardSampleHost.test.ts` guards the sample host's isolation; `tests/config/ui-catalog-build-output.test.ts` keeps the catalog out of production builds. Tier, manifest and used values: `tierOf`, `buildManifest`, `usedValues` in `scripts/ui-manifest.mjs`; page structure: `dev-tools/ui-catalog/catalogNav.ts`.

- **Values are read, never retyped:** Nuxt UI variants come from the merged theme (`#build/ui/<theme>.ts` + `app.config.ts`). Sample copy is `{ $t: 'key' }`.
- **Overlays** (#1154): an entry with `stage: 'menu' | 'window'` renders open on a sample stage (`OverlayStage.vue`): portalled into the stage, non-modal, quiet focus (`stageTheme.ts`); an activation (item, confirm, Escape) closes it and it reopens after a beat, so no handler or real write runs; `opens: 'contextmenu'` opens at a point, `'mount'` mounts a host that opens itself. An overlay whose state is module-level keeps a `sampleNote` naming its issue until its composable has the seam below.
- **Coverage** (#1155): `coverage(manifest, entries)` and `hasLiveSample(entry)` (`catalogModel.ts`) count every manifest row; an entry has a live sample when it renders a matrix, variants or states (a stage entry has them), a `sampleNote` or no entry is a gap. The overview says "N of M with a live sample", a tile shows a skeleton of its kind and a dashed-circle marker, and a nav row carries the marker with ", no live sample" in its name. A note names a concrete technical reason; a gap that is only missing work stays visible by this count, so do not hide it.
- **Scenes** (#1155): `scene: 'card-layer'` renders the entry's component as a layer over a fixture `TaskCard` (`CardLayerScene.vue`: the nudge, the burst); the fixture returns `{ task, layer }`. `replay: true` marks a one-shot animation: a Replay button remounts it, `data-kd-motion` replaces `data-kd-sample` (no resting look, outside the fingerprint). A fixture that seeds a transient store flag may re-arm it (the nudge) so the sample stays up.
- **Fixtures:** derive from `FIXTURE_NOW` and `fixtureData.ts` so a sample looks the same on every visit; a fixture seeds stores only with `host: 'board'` (never the real stores, stacks or `appStorage`).
- **Module-level state** (#1162, #1155 D2): the composable reads `useModuleStateOverride(<KEY>)` first (`composables/useModuleStateOverride.ts`, setup only); a fixture provides an object of its return type with inert actions (model: `dataFolderFixture.ts`, derived through the composable's own views), and a unit test proves the app path without a provider. A block whose handlers reach app state beyond its fixture sets `inertActions` (clicks on its buttons and links do nothing).
- **A new kit component** brings its `catalog/<category>/<Name>.catalog.ts` in the same PR. A doc-block edit needs a `nuxt dev` restart to show on `/ui`.
- **Style fingerprint** (`tests/e2e/snapshots/ui-catalog/<Component>.json`, one file per component, a `design` spec of the gate): a theme token, `app.config.ts` or component style change moves it on purpose: `PORT=<free> npm run test:e2e -- tests/e2e/ui-catalog.spec.ts --update-snapshots` against the production build, then commit the JSON. A merge conflict there: take either side and re-record.
- **Contained overlays** (a menu, popover or dialog shown inside a stage without forking the component): provide Nuxt UI's `portalTargetInjectionKey` and a `UTheme` with `modal: false`, `dismissible: false`, `defaultOpen: true`. Floating UI intersects any `collisionBoundary` with the viewport, so a stage near the fold cannot hold its menu: use `avoidCollisions: false` for a popper preview and pin a context menu in container coordinates. An open overlay flips against the window, not the stage, so shoot stages with a tall window.
- **Nav tree rows** with children are `type: 'trigger'`: a vertical `UNavigationMenu` item with `to` and `children` renders a `span[aria-expanded]` inside the link (axe `aria-allowed-attr`).
- **Watchers in `pages/ui.vue`** key on a string, not a fresh array (`watch(() => [a, b])` compares by reference and fires on every query change, e.g. a `vp=` switch stole focus).
