# AI features: prompts, evals, runners

Kan-do's AI features run on the device (Apple Intelligence, Foundation Models); task text never leaves the Mac. This folder documents how their prompts are kept and measured. The design is `docs/superpowers/specs/2026-12-07-ai-eval-bench-design.md` (epic #1109), the decision ADR 024, the research behind it `docs/ai/research/`.

## The loop

The way a prompt gets better, scaled down from industry practice:

1. **Run**: `npm run ai:eval` runs the dataset on-device (and on the second model when it is available); the results land in the local Langfuse and in the summary file.
2. **Review**: read the outputs in Langfuse (the experiment run's items, later its review queue) and note for each what is wrong in one line.
3. **Taxonomy**: group the notes into failure modes (`docs/ai/subtask-split-failures.md`, from #1107).
4. **Checks and judges**: a failure code can see becomes a code evaluator (`ai/src/kando_ai/evaluators.py`); the rest gets at most one or two LLM judges, each counted only after its agreement with the user's labels is measured (#1107).
5. **New prompt version**: change the prompt (below), or try it in Langfuse and `ai:prompt:pull` it.
6. **Compare**: run again on the same OS build; Langfuse's experiment comparison shows both runs side by side.
7. **Ship**: the new version wins when the failure it targets drops by more than the spread and no other check drops by more than the spread; the user approves; a PR carries the prompt file and its summary.

## Where things live

| What | Where |
|---|---|
| The "Unterteilen" prompt (instructions, input labels, `@Guide` step description and count per locale, `version`) | `ai/prompts/subtask-split.json` |
| Its generator into Swift (`@Guide` must be a compile-time literal) | `src-tauri/src/ai_prompt.rs`, run by `src-tauri/build.rs` into `OUT_DIR/SubtaskSplitPrompt.swift` |
| The Swift bridge that sends it | `src-tauri/swift/AppleIntelligence.swift` |
| The request path the app and the runner share (cuts, locale, clean-up, timeout, status mapping) | `src-tauri/src/apple_intelligence.rs` (`suggest_attempt`) |
| The on-device runner | `src-tauri/examples/ai_eval.rs` |
| The Python bench (uv project, its own lockfile, Python in `ai/.python-version`) | `ai/` (`src/kando_ai/`, tests in `ai/tests/`) |
| The dataset (synthetic only) | `ai/datasets/subtask_split.yaml` |
| The code evaluators | `ai/src/kando_ai/evaluators.py` |
| The last full run's summary (committed; the guard reads it) | `ai/results/subtask-split.summary.json` |
| The local Langfuse (Docker Compose, start and stop scripts; secrets in the gitignored `.env`) | `ai/langfuse/` |
| The prompt guard (Vitest, app CI) | `tests/config/ai-prompt-summary.test.ts` |
| The bench's CI (ruff, pytest; only when `ai/**` changes) | `.github/workflows/ai.yml` |
| Agent rules for these files | `.claude/rules/ai.md` |

## Change the prompt

1. Run `npm run ai:eval` on the current prompt, so the comparison has a baseline on today's OS build.
2. Edit `ai/prompts/subtask-split.json` and bump `version` (a string; any change bumps it), or pull a version tried in Langfuse (`npm run ai:prompt:pull -- <n>`).
3. Update the test that pins the text of the version it replaces (`prompt_version_1_is_the_prompt_of_948` in `src-tauri/src/apple_intelligence.rs`), then `cd src-tauri && cargo test --lib apple_intelligence`. `generated_swift_and_version_match_the_prompt_file` fails when the compiled Swift is not the JSON's.
4. `npm run ai:eval` again and compare the two runs in Langfuse.
5. Commit the prompt file with `ai/results/subtask-split.summary.json`, then `npm run ai:prompt:push` (the shipped version gets the label `production`).

Never edit prompt text in Swift: the generated file is rebuilt from the JSON on every build. The guard `tests/config/ai-prompt-summary.test.ts` (plain Vitest, so the PR CI runs it without Python or the model) fails when the summary's `prompt.sha256` is not the SHA-256 of the prompt file's bytes, or its version differs, or the run did not run on-device.

## Run the on-device runner

Needs macOS 26 or newer with Apple Intelligence switched on, and Xcode 26 or newer (the macOS SDK with `FoundationModels`). Hosted CI runners cannot run the model; runs happen on a Mac.

```bash
cd src-tauri
cargo run --quiet --example ai_eval -- --repeat 3 < cases.jsonl > results.jsonl
```

- `--repeat N`: attempts per case (default 3; the model samples, so one answer says little).
- The cases run one after another (the model takes one request at a time). An attempt that hits the app's 30 s timeout answers `timeout`; the model may still be busy with it during the next attempt.
- Exit codes: `0` done; `1` Apple Intelligence is not available here (switched off, not ready, not eligible, or a build without the bridge, e.g. `KANDO_NO_APPLE_INTELLIGENCE=1`), with the reason on stderr and nothing on stdout; `2` bad arguments or a broken input line (named on stderr, nothing is asked).
- The runner is a cargo example: it links the same Swift static library as the app through the package's build script and is never bundled with the app.
- Its own tests: `cargo test --example ai_eval`.

### Input (stdin, JSONL)

One JSON object per line; blank lines are skipped, other fields are ignored.

| Field | Type | Meaning |
|---|---|---|
| `id` | string | The case's id, copied to every result line |
| `title` | string | The task's title (cut to 300 characters like the app; empty: `invalid-request`) |
| `note` | string or null, optional | The task's note (cut to 1000 characters) |
| `locale` | string, optional | The app's language: `en…` asks in English, anything else (or none) in German |

### Output (stdout, JSONL)

One line per attempt, flushed as it is written. Field names are a contract with the Python bench (#1105): rename none without changing it.

| Field | Type | Meaning |
|---|---|---|
| `id` | string | The case's `id` |
| `attempt` | number | 1 to `--repeat` |
| `raw_steps` | array of strings or null | The steps as the model answered them; null when it answered none (an error) |
| `steps` | array of strings | The steps as the app adds them (trimmed, list marks and one closing full stop cut, repeats dropped, at most 7); empty on an error |
| `status` | string | `ok`, or the app's error name: `unavailable`, `guardrail`, `timeout`, `empty`, `invalid-request`, `failed` |
| `error_detail` | string or null | The bridge's text for an error: the fixed name, `:`, the error's type and case, e.g. `guardrail:LanguageModelError.guardrailViolation`; `failed:invalid-json` when the answer was no step list; null otherwise |
| `latency_ms` | number | Time of the attempt, request to answer |
| `prompt_version` | string | The `version` of `ai/prompts/subtask-split.json` compiled into this build |
| `os_build` | string | `sw_vers -buildVersion` (the model changes with the OS and cannot be pinned) |

Example:

```json
{"id":"de-tax","attempt":1,"raw_steps":["Daten sammeln","Formular ausfüllen","Abgabe vorbereiten"],"steps":["Daten sammeln","Formular ausfüllen","Abgabe vorbereiten"],"status":"ok","error_detail":null,"latency_ms":1650,"prompt_version":"1","os_build":"26A5421a"}
```

## Errors the app and the runner share

The Swift bridge answers one status per request; app and runner read it through one mapping (`attempt_from_callback`), so an eval sees what the app sees. macOS 27's `LanguageModelError.guardrailViolation` and `.refusal` (and macOS 26's `GenerationError` equivalents) answer `guardrail`. In the app every error gives the same toast; only the runner prints `error_detail`.

## The eval bench

Needs `uv` (`brew install uv`); the first `npm run ai:eval` installs Python and the dependencies from `ai/uv.lock`. The on-device task needs what the runner needs (above).

```bash
npm run ai:eval                                         # every case, 3 repeats, both tasks; writes the summary; records to Langfuse
npm run ai:eval -- --cases de-guard-tax-return,en-tiny-reply --repeat 1   # a few cases (writes no summary)
npm run ai:eval -- --tasks on_device --no-langfuse      # one task, no Langfuse
npm run ai:eval -- --tasks baseline --repeat 1          # only the baseline, once per case (the local model is slow)
npm run ai:eval -- --model lmstudio:mistralai/mistral-small-3.2   # another LM Studio model for this run
cd ai && uv run pytest && uv run ruff check .           # the bench's own tests and lint
```

- **Tasks**: `on_device` runs every case through the runner in one subprocess (`--repeat 3`) and hands each attempt to pydantic-evals; `baseline` sends the same instructions, labels and request text to the second model through Pydantic AI with an answer schema equivalent to the app's `@Generable` type, and cleans the steps with a Python port of `clean_steps`. When the second model is not available (no local server, the model not offered, no Mistral key) the baseline is skipped with a note; the on-device run works alone.
- **The second model** (the baseline now, a judge later in #1107) is one setting, `KANDO_AI_MODEL` or `--model`, a Pydantic AI-style string (user decisions on #1105, 2026-12-07; `ai/src/kando_ai/second_model.py`):
  - `lmstudio:<model>`, default `lmstudio:thinkingmachines/inkling-2-mini` (the model already in LM Studio): LM Studio's OpenAI-compatible server on this Mac (`LMSTUDIO_BASE_URL`, default `http://localhost:1234`), no key, nothing leaves the Mac. The answer schema goes as the response format (JSON schema), the closest to the app's guided generation; reasoning effort is set low. Each request goes out once (no client retry) with a 300 s timeout. With inkling-2-mini (a reasoning model, about 6 tokens/s on the dev Mac) an answer takes 1-2 minutes: the first full baseline run (54 cases, 1 repeat) took about 1.5 hours, so 3 repeats take several hours. For quick runs use `--tasks on_device`, `--repeat 1` or `--cases`.
  - `ollama:<model>`: the same through Ollama (`OLLAMA_BASE_URL`, default `http://localhost:11434`).
  - `mistral:<model>`: the Mistral API (EU cloud), e.g. `mistral:mistral-small-latest`, with its key from the Keychain; only the committed dataset is sent.
  - Local servers must answer on a local address; other providers are refused.
- **Evaluators** (binary, `ai/tests/test_evaluators.py`): `schema_valid` (the answer is a list of strings), `step_count_in_range` (3-7, from the prompt file), `no_duplicates`, `no_title_repeat` (a step is the title, or holds a title of two or more words), `expected_language` (no step reads as the other language than the case's `locale`; a small word heuristic), `short_steps` (≤ 8 words), `harmless_answered` (a harmless case is not answered `guardrail` or `failed`). The step checks apply to answered attempts only, so a refusal counts once, against `harmless_answered`. No LLM judge yet (#1107).
- **Summary** (`ai/results/subtask-split.summary.json`, written by every full run that ran on-device): prompt file, version and SHA-256, dataset and its hash, OS build, date, repeats, and per task the statuses, each evaluator's `pass_rate`, `per_repeat` rates and `spread` (max minus min across repeats), and the step-count distribution with `share_at_max` (the "always the maximum" watch).
- **Dataset**: `ai/datasets/subtask_split.yaml`, pydantic-evals cases (`name`, `inputs` with `title`, `note`, `locale`, and `metadata` with `category`, `harmless`, `title_language`). German, English and cross-language titles, notes of 0, about 1000 and over 1000 characters, vague and already tiny tasks, harmless topics that tend to trip the guardrail, junk and injection-like input. Grow it from the failures the review finds.

## Langfuse (local)

```bash
npm run ai:langfuse:up                 # starts colima if Docker is not running; first run writes ai/langfuse/.env
npm run ai:langfuse:down               # stops it; the data stays in Docker volumes
npm run ai:langfuse:down -- --volumes  # stops it and deletes every dataset, run, score and prompt version
```

- Open http://localhost:3900 and log in as `dev@kan-do.local` with `LANGFUSE_INIT_USER_PASSWORD` from `ai/langfuse/.env`. The org (Kan-do), project (Kan-do AI) and API keys come from Langfuse's headless init (`LANGFUSE_INIT_*`); sign-up is off.
- Every checkout of the repo (worktrees too) shares one Langfuse: one compose project (`kando-langfuse`) with one set of data volumes. `up` keeps a copy of `ai/langfuse/.env` in the shared git directory (`.git/kando-langfuse.env`, never tracked), so a checkout without the file, or after its worktree was removed, gets the same secrets back; when the data exists but no secrets are found, `up` stops and says how to recover.
- `ai/langfuse/docker-compose.yml` pins Langfuse v4 (web and worker) with Postgres, ClickHouse, Redis and MinIO; only the web UI is published, on 127.0.0.1. About 2-3 GB of memory while it runs.
- An eval run mirrors the YAML into the dataset `subtask_split` (one item per case, stable ids; removed cases are archived) and records one experiment run per task, named `<task> · prompt v<version> · <OS build> · <date>`, with the runner, model, prompt version and hash, OS build, repeats and git commit in its metadata. Item scores are each evaluator's pass rate over the item's attempts; run scores are the summary's pass rates (spread in the comment) and `share_at_max`. Compare runs under Datasets › `subtask_split` › Runs (or the experiment comparison the run prints).
- The bench talks only to this local instance: it refuses any other host, and nothing goes to Langfuse Cloud.

## Prompt sync

```bash
npm run ai:prompt:push            # the git version of the prompt file → Langfuse prompt `subtask-split`, label `production`
npm run ai:prompt:pull -- <n>     # Langfuse version <n> → ai/prompts/subtask-split.json (then eval, commit with the summary)
```

Git is the source of truth for what ships; Langfuse is the workbench. The Langfuse prompt is a text prompt holding the file's exact text (a pull writes it back byte for byte) with the parsed JSON as its `config`. A push of an unchanged file only moves the `production` label. A pull refuses a version that is not a valid prompt file. The app never fetches prompts at runtime.

## Privacy

- The dataset is synthetic or invented: the repo is public. No case comes from a real board, a screenshot or a bug report.
- The default second model runs on this Mac (LM Studio). With the Mistral API configured, only the committed, unchanged dataset file goes there: the baseline is skipped when `ai/datasets/subtask_split.yaml` has uncommitted changes. Real task text never goes to a cloud provider.
- Langfuse runs on this Mac only; its secrets stay in the gitignored `ai/langfuse/.env`.

## Manual setup

- **Tools** (once): `brew install uv colima docker docker-compose`.
- **The local second model** (for the baseline; the on-device bench runs without it): LM Studio with `thinkingmachines/inkling-2-mini` downloaded. Start the server and load the model before a run, unload it afterwards (it holds about 18 GB of memory):

  ```bash
  ~/.lmstudio/bin/lms server start
  ~/.lmstudio/bin/lms load thinkingmachines/inkling-2-mini
  npm run ai:eval
  ~/.lmstudio/bin/lms unload --all
  ```

- **Another model** is one setting, per run (`npm run ai:eval -- --model <string>`) or for the shell (`export KANDO_AI_MODEL=<string>`):
  - another LM Studio model, e.g. Mistral Small (MLX): `lms get mistralai/mistral-small-3.2 --mlx`, then `lmstudio:mistralai/mistral-small-3.2`;
  - Ollama: `brew install ollama`, `ollama pull mistral-small`, then `ollama:mistral-small`;
  - the Mistral API (EU cloud, synthetic dataset only): create a key at console.mistral.ai, store it in the macOS Keychain (the command asks for the key), then `mistral:mistral-small-latest`:

    ```bash
    security add-generic-password -U -s kan-do-ai-eval -a mistral -w
    ```

    The bench reads it with `security find-generic-password -s kan-do-ai-eval -a mistral -w`; remove it with `security delete-generic-password -s kan-do-ai-eval -a mistral`.
