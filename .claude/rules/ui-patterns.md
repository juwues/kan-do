---
paths:
  - "components/**/*.vue"
  - "pages/**/*.vue"
  - "layouts/**"
  - "app.vue"
---

# Pattern check (#586)

Applies every time you create or change a UI element: lane work and ad-hoc edits alike. A **Pattern** (GLOSSARY.md) is a recurring UI solution to one **user task** (GLOSSARY.md; not one of the six Jobs of PRODUCT.md); two elements share one when they do the same user task, whatever they look like. You decide alone and never ask the user; the record is how they veto afterwards.

1. **Name the user task** in user terms (confirming a destructive action, showing a task's state, adding a task, asking a question about one card). A user task with a named rule in DESIGN.md "Behaviour" (a confirm or a question is "Ask in place": never a modal) is bound by it before any component is chosen: read that section first.
2. **Search by user task, not by name**, in this order: (a) `npm run ui:find -- <user-task words>` searches the manifest (derived from the doc blocks, #117; every component's `@description`, `@usage`, `@avoid`; prints name, tier, kind, category, `@usage`, `@avoid`, variants; prefer a `kit` hit, a `feature` hit is a part of one screen and is reused only inside its own feature; read the `@avoid` of a near hit, it names the neighbour); (b) `/ui` (dev route) for how the candidates look and their variants; (c) DESIGN.md "Components" and "Behaviour", `rg -i '@(description|responsibility).*<user-task words>' components/`, `ls components/<area>`. Try two or three wordings before you conclude there is none; a `new` line names them.
3. **Decide one outcome per user task**:
   - **reuse**: the existing element does it as is; use it.
   - **align**: build the new element but follow the existing Pattern (same structure, tokens, copy form, a11y behaviour); name what stays different.
   - **diverge**: break from the Pattern on purpose, with a reason a reviewer can weigh (a different user situation, not taste).
   - **new**: nothing does this user task; say what you searched for.
4. **Write one line per user task** (no outcome needs the user's approval):
   ```
   Pattern: <user task> → reused <Element>
   Pattern: <user task> → aligned with <Element> (<what stays different>)
   Pattern: <user task> → diverged from <Element>: <reason>
   Pattern: <user task> → new (no existing pattern; searched: <terms>)
   Pattern: none (<why no element does a user task here: copy fix, spacing, bug fix>)
   ```
   `<Element>` is a component name or a DESIGN.md Components heading. Lane work: the lines go in the PR body (the PR guard `wf_pr_body_check` requires them when the diff touches these paths). Ad-hoc work: in your final report.
   After a new or changed component run `npx vitest run tests/config` before the screenshots: the ratchets (raw button, call-site `:ui` look, size xs) fail otherwise only in the Stop hook.
5. **A `diverged from` line is also a design reason**: run skill `design-rule` on it (challenge, verdict, proposal; it never writes a rule). The PR body then carries `Rule candidate: #<n>` or `Rule candidate: none (<reason>)`.

Profile: `.claude/issue-workflow.md` "Pattern check".

## Doc block

Every component's header doc block (`@component`, `@kind`, `@category`, `@description`, `@usage`, `@avoid`, `@responsibility`): allowed `@kind` / `@category` values are in `scripts/ui-manifest.mjs`, checked by `tests/config/component-conventions.test.ts`; the manifest behind `npm run ui:find` and `/ui` is derived on every run (nothing to regenerate or commit); terms in `GLOSSARY.md`.

`@usage` and `@avoid` (and a catalog entry's `usage`/`avoid`) are doc text (#1188, `scripts/doc-text.mjs`): one prose paragraph, or a list of `- ` lines (one point per bullet; an indented line continues the bullet above it), or a lead line followed by bullets. Code goes between backticks (a tag, a prop, a token, a file), never bare. `/ui` renders bullets as a list and backticks as inline code; `ui:find` prints each bullet on its own line. Model: `components/ui/SegmentedChoice.vue`, `components/ui/ChoiceChip.vue`, `catalog/action/UButton.catalog.ts`. What goes where (#1189): `@description` is one or two short sentences (aim under 200 characters): what the component is and the job it does, with the user-task words `ui:find` is searched by. It leaves out what the page shows by itself (variants, states, sizes, consumers, the screen it lives on, alternatives) and history. `@usage` holds how to mount and wire it (the example tag first: a kit component's first bullet opens with a code run `<Name …>` whose attributes it declares; `tests/scripts/ui-doc-content.test.ts`), `@avoid` the cases it is not for, each naming the alternative, and the hard don'ts; the page shows Avoid as a part of Usage. `/ui` links every component named in `@usage`/`@avoid` to its page (CamelCase words and backticked names; #1193), so Avoid is the one place that says "use X instead": an entry's `alternatives` may not name a component its Avoid leaves out (a test pins it), so the page has no list of its own for them. Behaviour and look go to `@responsibility`. No issue or PR ids (`#123`, `kd#45`) in these three tags: `checkDocBlock` and `tests/config/component-conventions.test.ts` reject them (also in `dev-tools/`, `pages/` and the catalog entries); `@responsibility` may keep an id that points to the spec behind an invariant.

## Component names carry the folder (#481)

Nuxt auto-imports a nested component with its folder as prefix: `components/setup/Foo.vue` is `SetupFoo`, not `Foo`. Import it explicitly (or use the prefixed name) when you create one in a subfolder.
