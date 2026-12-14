---
paths:
  - "scripts/e2e-gate.mjs"
  - "scripts/e2e-gate-reporter.mjs"
  - ".claude/hooks/e2e-*"
  - "scripts/e2e-server.mjs"
  - "scripts/ci-e2e-plan.mjs"
---

# Pre-merge E2E gate

The tiers (docs-only skip, style-only, doc-block-only `.vue`, smoke + mapped specs, sprint, `E2E_GATE=full` as the only whole-suite switch) are in the header of `scripts/e2e-gate.mjs` and the `$comment` of `.claude/hooks/e2e-gate.json`; repo scoping, the machine-wide lock and the resume of a failed run are in `.claude/hooks/e2e-before-merge.sh` and its tests (`tests/scripts/e2e-before-merge-hook.*.test.ts`). `tests/scripts/e2e-gate.test.ts` holds the map coverage, the risk flags and the card geometry rule; `tests/scripts/ci-e2e-plan.test.ts` holds the output shape (`tier`, `specs`) CI reuses (`scripts/ci-e2e-plan.mjs`).

- A new `map` rule is `risk: true` when its area is in the profile's "Risk areas" (a marker; the test checks it).
- A new spec that visits `/ui` goes into `docBlock.specs`, so a doc-block-only change runs it.
- A rule whose specs measure geometry that a stylesheet alone can move (card width, gaps) gets `style: true`, so the style-only tier runs it too.
- A spec that reaches `next` red was not selected: fix the `map`, never add a sprint-only list.
- `GATE BUSY` (another merge holds the lock) failed nothing: retry the merge when that run ends.
- `visual-regression.spec.ts` is skipped in CI (macOS baselines): a green CI run says nothing about it. A UI PR that moves visible pixels runs it on its own and commits the regenerated PNGs.
