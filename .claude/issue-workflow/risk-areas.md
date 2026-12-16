# Risk areas (issue-workflow profile partial)

<!-- Full text of the profile section "Risk areas" (`.claude/issue-workflow.md`); read when: Specify sizing and its "E2E at risk" line, Design weighing a variant, Orchestrate assigning a reviewer, review of a PR that touches a risk glob.
     A section named in quotes without a file name ("Risk areas", "Decisions", "Copy") is a section of the profile. -->

Changes here are expensive or fragile; they raise the tech-check rating and get a separate reviewer (globs: `WF_RISK_GLOBS` in `.claude/issue-workflow.sh`, kept in step with this list):
- `store/` (esp. `tasks.ts` merge logic), `composables/useTaskSync.ts`, `integrations/`, server API routes
- drag-and-drop (`useBoardDndKit.ts`, stacks, WIP limit on Jetzt): `.claude/rules/drag-and-drop.md`
- persisted data shape, `PERSISTED_KEYS`, desktop data file and its guard (`src-tauri/`)
- the frozen `custom-forest` palette; DESIGN.md principles, named rules and tokens
- anything that moves visual-regression baselines (`tests/e2e/snapshots/`)
- native mobile (iOS, Android): the files of `WF_NATIVE_MOBILE_GLOBS` (`.claude/issue-workflow.sh`: `src-tauri/src/ios_*.rs`, `mobile.rs`, `gen/apple`, `gen/android`, the two mobile configs, `scripts/ios-*`, `scripts/android-*`, `plugins/desktop-shell.client.ts`, `lib/androidStorage.ts`, `assets/css/eink.css`) and any `data-platform="ios"` / `"android"` rule in `assets/css`; `src-tauri/**` is also a risk glob. No E2E spec runs native code (the desktop shell rule of the gate runs desktop specs only; a diff of the native-mobile scripts alone skips the gate, `inert` in `e2e-gate.json`, #1316), so the proof is the iPhone + iPad table of `npm run ios:scrollviews` (`## iOS native proof`, #1310), real touch (`npm run touch`, #1309) and the device check: skill `mobile-verify`, rule `.claude/rules/native-platforms.md`
- E2E per risk area: `.claude/hooks/e2e-gate.json` maps each area above (and shared test and build infrastructure) to the specs that exercise it; a new risk area or a new file in one gets its `map` rule in the same PR (a guard test fails on an unmapped file).
- E2E at risk: Specify names the specs at risk in the spec's "E2E at risk" line, including specs that measure geometry right after the changed action (a card moved by a sort glide) and, for a look on a component, the `tests/config` ratchets and E2E specs that pin it (`rg` the component name and its font size before choosing where the look lives). The builder lists them as `E2E-specs:`; the reviewer checks that line against the diff and adds what is missing.
