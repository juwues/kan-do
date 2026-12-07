# ADR 024: The AI eval bench is Python (Pydantic AI, pydantic-evals) with a local Langfuse

## Status

Accepted (#1105, #1106; epic #1109). The setup was chosen by the user on 2026-12-07 from the design `docs/superpowers/specs/2026-12-07-ai-eval-bench-design.md`; the research behind it is in `docs/ai/research/`.

## Context

"Unterteilen" (#948) asks Apple's on-device model for the steps of a task. Its prompt was tuned by feel: no dataset, no numbers, no record of how one version compares to the last, and the model changes with every OS update without a way to pin it. The user wants two things from one piece of work: hands-on practice with the prompt, eval and tracing workflow companies use, at a small but realistic scale, and a systematic way to improve Kan-do's AI features. It must look like industry practice scaled down, never like overkill, and the app build and its CI must not depend on what the bench uses.

Fixed points: the model runs only on a Mac (hosted CI runners are VMs and cannot run it), task text never leaves the device, the repo is public, and secrets live in the macOS Keychain (ADR 007).

## Decision

- **A Python bench in `ai/`**: a `uv` project with its own lockfile, **Pydantic AI** for model calls and structured output, **pydantic-evals** for the dataset, the tasks and the evaluators. Two tasks: `on_device` runs the app's exact request path through the cargo example `ai_eval` (ADR 023, #1104) as one subprocess per run; `baseline` sends the same prompt to a second model as a reference: by default a model already on the Mac in LM Studio (`thinkingmachines/inkling-2-mini`), with another LM Studio model, Ollama or the Mistral API (EU) as a configured alternative (user, 2026-12-07: the workflow matters more than the best result for now; one setting, `KANDO_AI_MODEL`). Code evaluators first (binary, unit-tested); LLM judges only later, each aligned against the user's labels (#1107).
- **A self-hosted, local Langfuse** (v4, Docker Compose under colima, `ai/langfuse/`), initialised headlessly: the dataset mirrored from the YAML, one experiment run per task with the scores, the prompt registry, and later the review queue. Never Langfuse Cloud; the bench refuses a non-local host.
- **Git stays the source of truth** for the shipped prompt (`ai/prompts/subtask-split.json`); Langfuse is the workbench (`ai:prompt:push` / `:pull`). The app never fetches prompts at runtime.
- **A guard instead of a model in CI**: every full eval run writes `ai/results/subtask-split.summary.json` with the prompt file's SHA-256; a Vitest test in the app's CI fails when the prompt and the summary disagree. A path-filtered workflow (`ai.yml`) lints and tests `ai/` only when it changes; the app's jobs never install Python.
- **Only synthetic data** in the dataset; the default second model runs locally, and the Mistral API, when configured, gets only the committed dataset, with its key from the Keychain.

Options compared (design doc "Approaches"):

| Option | For | Against |
|---|---|---|
| A: TypeScript, Mastra on the Vercel AI SDK + Langfuse | the app's language; a later cloud feature on the same framework | US startup, Thoughtworks "Assess", overlaps Langfuse; weaker eval library |
| **B: Python, Pydantic AI + pydantic-evals + Langfuse** (chosen) | where the eval tooling and the AI engineering practice are; strongest structured output and eval library; Apple's own `apple-fm-sdk` targets Python evals | a second toolchain (isolated in `ai/`) |
| C: Haystack + Langfuse + Mistral (EU-first) | EU origin | built for retrieval pipelines, heavy for one prompt; Python as well |

Not taken: LangChain/LangGraph (LangGraph moved down to Trial; LangSmith is closed), promptfoo (OpenAI-owned, redundant next to Langfuse), Arize Phoenix (Elastic License 2.0), Opik (five services to self-host), Pydantic Logfire (closed source), Agenta (pivoted away from evals).

**Deferred**: the language of future cloud AI features is not decided here. It gets its own ADR when the first cloud feature is designed; the default is TypeScript in the existing Nitro server unless the feature needs a Python-only library (user, 2026-12-07).

## Consequences

- Python and `uv` are needed for the bench only, on the developer's Mac and in the path-filtered workflow; Docker (colima) only for Langfuse; LM Studio only for the default second model (the on-device run works without it). The app's build, its bundle and `ci.yml` stay free of both.
- A prompt change costs an eval run on a Mac before its PR can pass CI; the summary file is committed with it.
- The language check of the steps is a small heuristic (`ai/src/kando_ai/language.py`); a judge may replace it when the review shows it misses failures.
- Langfuse's data lives in local Docker volumes: nothing is backed up or shared, and `ai:langfuse:down -- --volumes` deletes it.
- How to run everything: `docs/ai/README.md`.
