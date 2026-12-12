---
paths:
  - "scripts/e2e-gate.mjs"
  - "scripts/e2e-gate-reporter.mjs"
  - ".claude/hooks/e2e-*"
  - "scripts/e2e-server.mjs"
  - "scripts/ci-e2e-plan.mjs"
---

# Pre-merge E2E gate

The tiers (docs-only skip, style-only, smoke + mapped specs, sprint, `E2E_GATE=full` as the only whole-suite switch) are in the header of `scripts/e2e-gate.mjs` and the `$comment` of `.claude/hooks/e2e-gate.json`; repo scoping, the machine-wide lock and the resume of a failed run are in `.claude/hooks/e2e-before-merge.sh` and its tests (`tests/scripts/e2e-before-merge-hook.*.test.ts`, split for speed, #1127). `tests/scripts/e2e-gate.test.ts` holds the map coverage, the risk flags and the card geometry rule (#971); `tests/scripts/ci-e2e-plan.test.ts` holds the output shape (`tier`, `specs`) CI reuses (`scripts/ci-e2e-plan.mjs`).

- A new `map` rule is `risk: true` when its area is in the profile's "Risk areas" (a marker, nothing reads it since the `fast` tier is gone, #962).
- A `.vue` whose only change is its leading doc block (`vueChangeKind` = `doc`, #1207) selects `docBlock.specs` (`hover-answer`, `ui-catalog`, `ui-shell`: every spec that visits `/ui`, so a new one goes into the list) and nothing else of the component rules; only the first comment of the file counts, a comment in `<script>`/`<template>` is code. A doc block changed next to a `<style>` change adds the same specs. The sprint tier (PR into `next`) counts a doc-only `.vue` as style-only and runs no doc specs. A doc sweep of the kit no longer runs the suite (#1206 selected 98 specs, now 12).
- A rule whose specs measure geometry that a stylesheet alone can move (card width, gaps) gets `style: true`: the style-only tier then runs it too (#971: #969 changed the card width and the gate selected none of the specs that measure it).
- A PR into the sprint branch `next` gets tier `sprint` (#955, widened by #1159): the targeted selection (smoke set + `map` rules + helper importers + label/testid matches + touched specs + the `E2E-specs:` line) against `next`, minus the `design` and `visual` specs that a `map` rule names (`design-detect`, `state-structure`, `visual-regression`: rendered scan, ARIA snapshots, screenshots, deferred to hardening or already run in the build; a touched or named one still runs; `ui-catalog` and the other `/ui` specs are not deferred, they test the catalog page) and the doc-block specs; a style-only one runs only its touched and named specs. A spec that reaches `next` red was not selected: fix the `map`, never add a sprint-only list. The hardening PR `next` -> `main` gets the normal tiers.
- `GATE BUSY` (another merge holds the lock) failed nothing: retry the merge when that run ends.
- `visual-regression.spec.ts` is skipped in CI (macOS baselines): a green CI run says nothing about it. A UI PR that moves visible pixels runs it on its own and commits the regenerated PNGs.
