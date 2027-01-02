# Design quality (issue-workflow profile partial)

<!-- Full text of the profile section "Design quality" (`.claude/issue-workflow.md`); read when: a Design step that fills a slot, Build step 4 and the gate in step 5, review of a UI PR.
     A section named in quotes without a file name ("Risk areas", "Decisions", "Copy") is a section of the profile. -->

Impeccable plugin (`/impeccable <verb>`). Mode for app surfaces: Operate.
- brief: `/impeccable shape <goal>`; interview when interactive, asserted from the issue, PRODUCT.md and DESIGN.md when a worker.
- current-state review: `/impeccable critique <target>` and `/impeccable audit <target>`; on the options of a Design round `critique` alone.
- variant lenses: `distill` (simpler), `onboard` (first run, empty states), `adapt` (390px behaviour); copy is not a lens, it has its own step (section "Copy"). Use them as thinking lenses while drafting; do not run them on code in Design.
- element look: `/impeccable generate <n> <action> <element>` or `/impeccable live` on a running dev server. Element-level look only (a header, a card), never structure or flow; it writes styled variants into source, it is no wireframe tool.
- build: before creating a UI element, search the kit first: `npm run ui:find -- <user-task words>` (manifest), then `/ui` (Pattern check, `.claude/rules/ui-patterns.md`). Then `/impeccable <outcome and target, plus what to keep>` with the spec's brief and ACs; refinement verbs only where the spec calls for them: `layout`, `typeset`, `clarify`, `adapt`, `harden`, `animate`, `colorize`. Run `/impeccable hooks status` first; if off, tell the user (`/impeccable hooks on`).
- gate (UI PRs): one design review of the built result, `/impeccable critique <target>` with its design-review assessment, on the after screenshots at 1280 and 390, as soon as the change renders and before the first full E2E pass.
  - Run it as one isolated sub-agent; an orchestrated worker that may not spawn one runs it inline and says so in the PR body.
  - No run on `origin/main`, no scores, no scored `audit`: the detector, axe and the rendered scan cover what can be measured.
  - Fix every P0 and P1 the PR introduced. Procedure: `docs/design/impeccable-gate.md`, read it before the gate.
  - **Hard gate:** no `gh pr create` for a UI PR without the review's findings in the PR body, or the concrete error.
- polish / detector: `/impeccable polish <target>`, re-run `audit`.
  - Source scan `npm run design:detect` (pinned `impeccable` devDependency) runs in `npm run verify` and the Stop hook. Exit 2 = findings: fix or record a justified ignore (`npx impeccable hooks ignore-value <rule> <value>`).
  - Rendered scan `tests/e2e/design-detect.spec.ts` (open findings in its `KNOWN_FINDINGS` with an issue) and ARIA state snapshots `tests/e2e/state-structure.spec.ts` run in the pre-merge gate for every UI-path PR (`design` in `.claude/hooks/e2e-gate.json`). An ad-hoc URL scan: CLAUDE.md "Commands".
  - Detector notes (`.vue` regex-only, the rejected html engine, baseline and ignores, WCAG 2.2 touch targets, upgrading): `docs/design/impeccable-gate.md`.
- design records: a pattern repeated 3+ times with the same intent → `/impeccable extract <area>`; a changed DESIGN.md rule, token or pattern → `/impeccable document` (asks before overwriting); per-issue detail goes to the component's doc block, not DESIGN.md.
- hooks: Impeccable's own detector hook stays on, also on proto branches. Per edit it reports only its immediate tier; contrast and tiny text come from the Stop hook's rendered scan and the pre-merge `design-detect` spec.
