# AI features: prompts, evals, runners

Kan-do's AI features run on the device (Apple Intelligence, Foundation Models); task text never leaves the Mac. This folder documents how their prompts are kept and measured. The design is `docs/superpowers/specs/2026-12-07-ai-eval-bench-design.md` (epic #1109), the research behind it `docs/ai/research/`. Later sub-issues extend this page (the Python bench, Langfuse, the guard).

## Where things live

| What | Where |
|---|---|
| The "Unterteilen" prompt (instructions, input labels, `@Guide` step description and count per locale, `version`) | `ai/prompts/subtask-split.json` |
| Its generator into Swift (`@Guide` must be a compile-time literal) | `src-tauri/src/ai_prompt.rs`, run by `src-tauri/build.rs` into `OUT_DIR/SubtaskSplitPrompt.swift` |
| The Swift bridge that sends it | `src-tauri/swift/AppleIntelligence.swift` |
| The request path the app and the runner share (cuts, locale, clean-up, timeout, status mapping) | `src-tauri/src/apple_intelligence.rs` (`suggest_attempt`) |
| The on-device runner | `src-tauri/examples/ai_eval.rs` |

## Change the prompt

1. Edit `ai/prompts/subtask-split.json` and bump `version` (a string; any change bumps it).
2. Update the test that pins the text of the version it replaces (`prompt_version_1_is_the_prompt_of_948` in `src-tauri/src/apple_intelligence.rs`), then `cd src-tauri && cargo test --lib apple_intelligence`. `generated_swift_and_version_match_the_prompt_file` fails when the compiled Swift is not the JSON's.
3. Run the runner (below) before and after, on the same OS build.

Never edit prompt text in Swift: the generated file is rebuilt from the JSON on every build.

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
