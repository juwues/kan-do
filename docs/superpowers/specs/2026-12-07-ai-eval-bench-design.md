# AI eval bench: industry-style prompt, eval and tracing workflow for Kan-do's AI features

Date: 2026-12-07 · Status: approved by the user 2026-12-07 · Research: `docs/ai/research/` (industry practice, frameworks, LLMOps platforms, evaluating Apple Foundation Models)

## Intent

The user wants two things from one piece of work:

1. **Hands-on practice** with the prompt, eval and tracing tooling and the workflow that companies use for their AI features, at a small but realistic scale, built around a common AI framework (user).
2. **A systematic way to improve Kan-do's AI features**, starting with "Unterteilen" (#948, the only one today) and reused for the ones to come (user).

It should look like industry practice scaled down, never like overkill for a personal app (user).

## Goals

- One shared source of truth for the "Unterteilen" prompt, read by the app build and by the eval bench, and carrying a version.
- An eval bench that runs the app's exact on-device code path against a dataset and stores every run, so prompt versions can be compared by numbers.
- The core loop of the field, practised for real: look at outputs → note failures → failure taxonomy → code checks first → at most one or two LLM judges, each checked against the user's own labels → change the prompt → compare → ship.
- A guard that a prompt change does not reach `main` without an eval run.
- A first real improvement round on "Unterteilen" through the new loop.

## Non-goals

- No cloud AI feature, no AI in the web build, no change to what the app sends anywhere.
- No production telemetry or tracing from users' apps (privacy-first; task text never leaves the device).
- No fine-tuning, no prompt optimisers (DSPy etc.), no A/B tests, no online evals.
- The cloud language for future cloud AI features is **not** decided here (user, 2026-12-07): it gets its own ADR when the first cloud feature is designed; default TypeScript in the existing Nitro server unless the feature needs something only Python has.

## Anti-goals (a failure even if it technically works)

- Real task text of the user in the public repo or at a cloud provider.
- An eval that tests a copy of the prompt instead of the shipped one.
- A dashboard full of generic scores ("helpfulness", 1-5 scales) that nobody acts on.
- A setup the user has to babysit: one command to start, one to run.
- The app build or the app's CI depending on Python.

## Constraints

- The model runs only on-device: macOS 26+ with Apple Intelligence; the dev Mac runs macOS 27. GitHub-hosted runners are VMs and cannot run it (Apple developer forum thread 790860), so on-device runs happen on the user's Mac.
- The model changes with OS updates and cannot be pinned: every run records the OS build; evals are re-run after an OS update.
- The repo is public (MIT): the committed dataset is synthetic or invented. Real tasks are out of scope for this epic (my call: bringing them in needs an export path, a never-committed local dataset and a guard that keeps them from Mistral; a later issue if wanted). Nothing the bench sends to Mistral is ever real task text.
- Steps come in the **app's language** (German app: German steps, English app: English steps), whatever the language of the task's title: #948's UAC already says so. The `@Guide` wording "in the language of the task" contradicts it and is a defect, not an open question. Every dataset case carries its expected language = its `locale`.
- Context window 4096 tokens (Apple TN3193); one on-device request at a time.
- `@Guide` descriptions in Swift must be compile-time literals.
- Today the prompt is spread over three languages: instructions in Swift (`src-tauri/swift/AppleIntelligence.swift:60-73`), step description and count in `@Guide` (`:45-48`), input cuts and step clean-up in Rust (`src-tauri/src/apple_intelligence.rs:24-26`, `:72-112`).
- Preferences for tools: open source first, EU origin before non-EU (user).
- Secrets follow the repo's practice: API keys in the macOS Keychain, never in git or persisted state.

## Approaches

Three setups were compared (research in `docs/ai/research/`):

- **A, TypeScript:** Mastra on the Vercel AI SDK + Langfuse. Same language as the app; a later cloud feature would ship on the same framework. Against: US startup, Thoughtworks "Assess", overlaps with Langfuse.
- **B, Python bench:** Pydantic AI + pydantic-evals + Apple's `apple-fm-sdk` + Langfuse. **Chosen (user, 2026-12-07).** Why: Python is where the eval tooling and the AI engineering job market are; Pydantic AI has Thoughtworks' strongest praise for structured output, pydantic-evals is the strongest eval library; Apple's own Python SDK targets evals. The app never runs Python (local AI goes through Swift, later maybe C#/WinRT on Windows), so Python stays in the bench, which is a common industry split. Cost: a second toolchain, isolated in `ai/`.
- **C, EU-first:** Haystack (deepset, Berlin) + Langfuse + Mistral. Dropped: Haystack is built for retrieval pipelines (RAG), heavy for "split a task", Python only as well.

Considered and not taken: LangChain/LangGraph (LangGraph moved down to Trial on the Thoughtworks Radar, its eval tool LangSmith is closed), promptfoo (OpenAI-owned since 2026-03, redundant next to Langfuse), Arize Phoenix (Elastic License 2.0), Opik (five services to self-host), Pydantic Logfire (closed source), Agenta (pivoted away from evals in 2026-07).

## Design

### Components

```
ai/prompts/subtask-split.json  ──build.rs──▶  generated Swift (instructions, @Guide literals, version)  ──▶ app
            │                                              │
            │                                   cargo example `ai_eval` (same Swift lib + Rust cuts/clean-up)
            │                                              │  JSONL in → JSONL out
            ▼                                              ▼
   ai/ (uv project, Python) ── pydantic-evals Dataset + evaluators ── task: on-device runner | Mistral baseline (Pydantic AI)
            │                                              │
            └──────────── Langfuse (local, Docker) ◀───────┘  prompts, datasets, experiment runs, scores, review queue
```

1. **Prompt as data.** `ai/prompts/subtask-split.json` holds, per locale (`de`, `en`), the instructions, the input labels (`Aufgabe`/`Notiz`, `Task`/`Note`), the `@Guide` step description, the step count range, and a `version` (string, bumped on every change). `src-tauri/build.rs` generates a Swift source file from it (literals, so `@Guide` stays compile-time) and compiles it with `AppleIntelligence.swift`. The app behaves exactly as before. A Vitest or cargo test fails when the JSON and the generated Swift disagree.
2. **On-device runner.** A cargo example (`src-tauri/examples/ai_eval.rs`, not bundled with the app) links the same Swift static library and the same Rust functions (`request_text`, `request_locale`, `clean_steps`, the timeout). It reads JSONL cases (`id`, `title`, `note`, `locale`) on stdin and writes JSONL results: raw steps, cleaned steps, status, an error detail, latency, prompt version, OS build. Each case runs 3 times by default (`--repeat`), because sampling is not deterministic. The existing `cargo test -- --ignored` real-model test stays.
   - Errors (my call): the Swift bridge maps macOS 27's `LanguageModelError` guardrail and refusal cases to `guardrail` for app and runner alike (today they land as `failed`). This is not visible to users: every error name gives the same toast (`composables/useSubtaskSuggestion.ts:59`). The callback's text for a non-zero status additionally carries the error's type name after the fixed name (e.g. `guardrail:LanguageModelError.guardrailViolation`); the app's Rust side keeps using only the fixed name, the runner prints both. App and runner share one status mapping, so the eval never tests a copy.
3. **Python bench in `ai/`.** A `uv` project (Python pinned in `.python-version`), dependencies `pydantic-ai`, `pydantic-evals`, `langfuse`, `apple-fm-sdk` (optional second runner, to compare its JSON-schema path with the app's `@Generable` path; not the reference). Contents:
   - `ai/datasets/subtask_split.yaml`: pydantic-evals dataset, synthetic cases covering German, English and mixed-language tasks, notes of 0, ~1000 and >1000 characters, vague tasks, already tiny tasks, harmless tasks that tend to trip the guardrail (tax return, medical appointment, conflict talk), junk and injection-like input. Start with 40-60 cases; grow from failures.
   - Tasks: `on_device` (calls the cargo runner as a subprocess, batch per run) and `mistral_baseline` (Pydantic AI, Mistral Small, same instructions and an equivalent JSON schema; its clean-up is a Python port of `clean_steps`, acceptable because the baseline is never shipped).
   - Code evaluators first: schema valid, 3-7 steps, no duplicates, no step repeats the title, steps in the expected language, step length ≤ 8 words, status not `guardrail`/`failed` for harmless cases, and an "always the maximum count" watch at dataset level.
   - LLM judges: at most two, binary pass/fail, each for one failure mode the error analysis shows (expected candidate: "the first step is tiny and easy to start"). Judge model Mistral (EU), synthetic data only. A judge counts only after its agreement with the user's labels is measured and recorded (true positive and true negative rates on a held-out labelled set; target agreed in the alignment issue).
   - Commands: `npm run ai:eval` (wraps `uv run`), `npm run ai:langfuse:up` / `:down`, `npm run ai:prompt:push` / `:pull`.
4. **Langfuse, self-hosted locally** (Docker Compose under colima, pinned v4 image, `ai/langfuse/`). Headless initialisation through Langfuse's `LANGFUSE_INIT_*` variables creates the org, project and API keys, so no clicking is needed to start. Roles: prompt registry (versions and labels), datasets mirrored from the YAML, experiment runs with scores per prompt version and runner, the review (annotation) queue where the user labels outputs, judge-agreement numbers. Data stays on the Mac. Fallback if the local stack is too heavy: Langfuse Cloud, EU region, free Hobby tier, synthetic data only.
5. **Prompt flow.** Git is the source of truth for what ships (reviewed in PRs). `ai:prompt:push` uploads the git version to Langfuse with label `production`; experiments create further versions there; `ai:prompt:pull <version>` writes a chosen version back into `ai/prompts/subtask-split.json` for a PR. The app never fetches prompts at runtime (offline-first, CSP, privacy).
6. **Guard.** Each eval run writes `ai/results/subtask-split.summary.json` (committed): prompt hash, prompt version, OS build, date, pass rates per evaluator. A Vitest test fails when the hash of `ai/prompts/subtask-split.json` differs from the summary's hash, so hosted CI enforces "a prompt change comes with a run" without running the model. A path-filtered CI job runs `ruff` and `pytest` for `ai/` (evaluator unit tests) only when `ai/` changes; the app's own jobs never need Python.
7. **Docs.** `docs/ai/README.md` (the loop, commands, where things live), an ADR (eval bench: Python + Pydantic AI + Langfuse, cloud language deferred), a path-scoped `.claude/rules/ai.md` for `ai/**` and the Swift prompt, one pointer line in `CLAUDE.md` (budget: CLAUDE.md stays under 15 KB).

### The improvement loop as the user practises it

1. `npm run ai:eval` runs the dataset on-device and on the baseline, results land in Langfuse.
2. The user reviews outputs (first session ~50, second ~70 once a judge exists) in the Langfuse review queue: pass/fail and a one-line note each.
3. The notes are grouped into a failure taxonomy (`docs/ai/subtask-split-failures.md`).
4. Code evaluators cover what code can check; one or two judges cover the rest, aligned against the labels.
5. A prompt change is tried as a new version, compared in Langfuse, shipped through `ai:prompt:pull` and a PR with the summary file.

**When a new version beats the old one** (my call): both run on the same dataset with 3 repeats per case on the same OS build; the summary reports each check's pass rate with its spread across repeats. The new version wins when the failure it targets drops by more than the spread and no other check drops by more than the spread. The user approves the ship from the side-by-side comparison in Langfuse.

Known first candidates: the language contradiction (`@Guide` says "in the language of the task", `AppleIntelligence.swift:46`; the instructions force the app language, `:63`, `:69`), the invisible guardrail on macOS 27, and the model always hitting the upper step bound.

## Delivery (epic with sub-issues)

1. Prompt as data and on-device runner (components 1, 2). One PR.
2. Python bench, local Langfuse, dataset v0, code evaluators, Mistral baseline (components 3, 4). One PR.
3. Prompt sync, guard, CI job, docs and ADR (components 5, 6, 7). One PR; may share the PR of 2.
4. Review and judge alignment: the user labels, the agent builds the judge(s) and measures agreement. Needs the user: two review sessions of about an hour each, ~120 outputs in total (user, 2026-12-07): the first (~50) feeds the failure taxonomy, the second runs once a judge exists and gives the held-out set for its agreement numbers.
5. First improvement round on "Unterteilen" through the loop; ships prompt v2 when it beats v1.

Manual steps, bundled after 1-3 are merged: put the Mistral API key into the Keychain (the bench runs on-device without it), two review sessions of about an hour each (the second after the judge exists), approve prompt v2.

## Left to the builder

File and module names inside `ai/`, the exact Langfuse compose file, how the cargo example reaches the Swift library (feature flag or shared build step), the dataset's exact cases, Python version (current stable), whether Mistral Small or Medium serves as baseline and judge (cheapest that works).
