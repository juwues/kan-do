# 04 Apple Foundation Models: evaluating "Unterteilen" outside the app

Research date 2026-12-07. Local machine checked: macOS 27.0 (build 26A5421a), `/usr/bin/fm` present (licence not yet accepted). Lines marked **[inference]** are my conclusions, not source statements.

## Summary

1. Apple now ships two official off-app routes: the **Foundation Models SDK for Python** (`apple-fm-sdk` 0.2.2, Apache-2.0, "Alpha") and the **`fm` CLI** preinstalled on macOS 27 (WWDC26 session 334). Both support guided generation; Apple positions the Python SDK explicitly for evals.
2. Apple also ships a native **Evaluations framework** (Xcode 27, Swift Testing, `ModelJudgeEvaluator`, `SampleGenerator`, judge calibration with Cohen's kappa).
3. Highest fidelity stays in the repo's own code: a small Swift CLI that compiles the unchanged `AppleIntelligence.swift`, or a cargo `eval` binary that also runs Rust's input cuts and `clean_steps`.
4. Community bridges (apfel, macafm, meridius-labs Node provider) expose the model as an OpenAI-compatible server, so Langfuse/promptfoo/Pydantic AI/Mastra can call it, but their JSON-schema mapping isn't the same as the app's `@Generable` path.
5. No GitHub-hosted runner can run it: Apple DTS says Apple Intelligence isn't available in macOS VMs. A self-hosted runner on a physical Apple Silicon Mac is the only CI option.
6. The prompt is hard-coded in Swift today. Make it one versioned JSON file (pinned in the bundle). If you use Langfuse, it's the place to author and run experiments, and a sync step exports to that JSON. The desktop app never fetches it at runtime.
7. Known weak spots: guardrail false positives (including the repo's own German tax-return case), and `permissiveContentTransformations` **does not apply to guided generation**. Also: language drift, a 4096-token context, and model changes with every OS update.
8. A concrete prompt conflict worth an eval: the `@Guide` says "in the language of the task", the instructions say "auf Deutsch / in English" (app language).
9. Baselines: the Apple PCC model (free under 2M downloads, 32k context) is the natural upgrade/judge; Mistral Small 4 and a local 3-4B MLX/Ollama model are useful comparison points.
10. Re-run the eval on every macOS update. The on-device model can't be pinned; record the OS build with every run.

## 1. Calling the model outside the app

| Route | Maturity / licence | Same structured-output path as the app? | CI |
|---|---|---|---|
| **Swift CLI** (new `main.swift` + unchanged `src-tauri/swift/AppleIntelligence.swift`, built with `swiftc` like `build.rs:46-68`) | Own code | **Identical**: same `@Generable SuggestedSteps`, `.count(3...7)`, `Prompt.forLocale`, request assembly (`AppleIntelligence.swift:43-50, 55-74, 116-122`). `kd_ai_suggest` is `public`, so a CLI can call it with a capture-free C callback **[inference]** | Physical Mac only |
| **Cargo `eval` bin/example** (extend the `#[ignore]` test at `apple_intelligence.rs:260-272`) | Own code; slow (whole Tauri crate) | Identical, **plus** Rust's cuts (`MAX_NOTE_CHARS` 1000, `MAX_TITLE_CHARS` 300, `apple_intelligence.rs:24-26,105-112`), `clean_steps` (`:72-90`), the 30 s timeout | Physical Mac only |
| **`apple-fm-sdk` (Python)** | 0.2.2 (2026-11-11), PyPI "3 - Alpha", Apache-2.0, ~1.4k stars, no contributions accepted. Needs macOS 26+, Xcode 26+, Apple Intelligence on | Guided generation via `@fm.generable` / `fm.guide` (`count`, `range`, `anyOf`, `regex`). Only an exact `count=` is documented, not a 3...7 range. **Better:** export the Swift schema (`SuggestedSteps.generationSchema` to JSON) and pass `json_schema=`, which Apple documents as the "Schema Compatibility with Swift" path. Transcript import from Swift apps and batch-eval patterns are documented | Physical Mac only |
| **`fm` CLI** (macOS 27, `/usr/bin/fm`) | Apple, new; requires `sudo fm license` once (observed locally) | `fm respond --instructions … --schema schema.json`; `--model pcc` switches to Private Cloud Compute. A Swift-exported schema should be usable **[inference, unverified]** | Physical Mac only; usable as a promptfoo "exec" provider **[inference]** |
| **Apple Evaluations framework** | Xcode 27; Swift Testing trait `.evaluates`, Xcode report and run comparison | Native Swift, so it exercises the real `@Generable` type | Command-line/CI execution not described in sessions 298/335/299 |
| **apfel** (Arthur-Ficial) | MIT, ~6.6k stars, v1.20.0 | OpenAI-compatible server (`--serve`, :11434), `response_format: json_schema` through FoundationModels, `--permissive` flag | Physical Mac |
| **macafm / `afm`** (scouzi1966/maclocal-api) | MIT, ~354 stars, v0.9.19 | OpenAI API for AFM and MLX models; structured-output support documented for MLX, unclear for AFM | Physical Mac |
| **gety-ai/apple-on-device-openai** | ~885 stars, SwiftUI app server | OpenAI chat API; README warns of rate limits | Physical Mac |
| **@meridius-labs/apple-on-device-ai** | MIT, 1.6.2, Vercel AI SDK provider for Node/Bun | `generateObject` | Physical Mac |
| `@react-native-ai/apple` | Callstack, AI SDK v5 | React Native/iOS only, so it doesn't fit | n/a |

Apple's tooling for iteration: the **Foundation Models instrument** in Instruments shows token use (TN3193). Xcode `#Playground` macros run prompts inline (WWDC25 session 286). Session 334 shows the Python SDK in a Jupyter + pandas + LLM-judge workflow, which is exactly the proposed setup.

**GitHub Actions:** GitHub's `macos-26` image is GA (2026-02-26), but hosted runners are VMs. Apple DTS: "Apple Intelligence currently isn't available on macOS running on a VM" (forum 790860, June 2025). A Tahoe VM reports `.deviceNotEligible` (forum reports). I found no statement that macOS 27 changed this, and a Parallels user reports no Apple Intelligence setting in a macOS 27 VM. **Conclusion [inference]:** run evals on a self-hosted runner on the developer's physical Mac, or locally only. Keep hosted CI to schema/parsing unit tests. The repo's release job runs on `macos-15` (`.github/workflows/release.yml:86`).

**Recommendation [inference]:** use the **Swift CLI** (or cargo bin) as the system under test. It reads JSONL cases and writes JSONL with the steps, the raw error name, latency and OS build. Python (Langfuse SDK, judges, pandas) or promptfoo orchestrates it. Use `apple-fm-sdk` for fast prompt exploration, fed the exported Swift schema. Then confirm every candidate prompt through the Swift CLI before shipping, so Python never becomes a second implementation that drifts.

## 2. One source of truth for the prompt

Where the prompt lives today:
- Instructions and the labels "Aufgabe/Notiz", "Task/Note" are private Swift literals: `AppleIntelligence.swift:60-73`.
- Step semantics live in the `@Guide` description and `.count(3...7)`: `:45-48`. Swift macros need literals there, so this can't be read from a runtime file.
- The request is assembled in Swift: `:116-119`.
- The input cuts, the locale mapping (`fr` becomes `de`) and post-processing are in Rust: `apple_intelligence.rs:24-26, 72-112`.
- TypeScript only passes title, note and locale: `lib/appleIntelligence.ts:72`, `composables/useSubtaskSuggestion.ts:51`.
- `build.rs:16` reruns only when the Swift file changes.

So the prompt is split across three languages, and nothing carries a version id.

What is easy:
- The C ABI has three strings (`kd_ai_suggest`, `:94-100`). Adding a fourth argument (instructions) or a prompt id is a small change.
- `build.rs` already runs a code-generation step.

What is hard:
- `@Generable` + `@Guide` are compile-time. Runtime-configurable schema text would need `DynamicGenerationSchema` or generated Swift.

Options **[inference]**:
1. **`prompts/subtask-split.v<N>.json`** in the repo holds the id, version, per-locale instructions and labels, the guide description and the count range. `build.rs` turns it into a generated `Prompt.swift` (adding `rerun-if-changed`), so the `@Guide` literal stays a literal. The eval harness, the Python SDK and TypeScript read the same JSON. This is the simplest version that keeps the guided-generation path unchanged.
2. **Pass the instructions in at runtime from TypeScript.** TypeScript imports the JSON and sends `instructions` and `promptVersion` through Rust. The eval CLI can then test prompt variants without recompiling; the schema description still comes from option 1.
3. **Langfuse registry plus a pinned fallback.** Author and version the prompt in Langfuse, compare versions in experiments, and move the `production` label. A sync script writes that version into the bundled JSON at release. The SDK's `fallback` / `is_fallback` and the 60 s cache are made for server apps. A desktop app that is offline-first and privacy-sensitive should **not** fetch prompts at runtime: that needs a new CSP host and network, and it would put task text near a third party (`desktop.md` CSP rule; task text is `data-private`). Log the prompt version with every eval trace.

## 3. Known quality issues and what they mean for the dataset

**Guardrail false positives**
- Harmless inputs get blocked. Forum examples: "Six Flags Great America" (793876), the snooker player Judd Trump on iOS 27 betas (843442), news summaries (787736). Apple says the guardrails are **locale-influenced**, and one report sees violations only on prompts over about 4000 characters.
- The repo found the same on macOS 27 with a German tax-return title (ADR 023 line 16; `AppleIntelligence.swift:52-54`).
- Apple: 26.4 reduced false positives and more fixes are planned in 27 (WWDC26 session 241).
- **Key:** `permissiveContentTransformations` "only works for generating a string value. When you use guided generation, the framework runs the default guardrails" (Apple, *Improving the safety of generative model output*). Trading guided generation for permissive string output plus parsing is therefore a real design choice the eval should measure.
- On macOS 27 a guardrail error is a `LanguageModelError` that the app maps to `failed` (`AppleIntelligence.swift:125-138`). The harness must record the raw error type, or guardrail rates stay invisible.

**Language**
- A locale hint in the instructions gets ignored; an explicit "output must be German" works (forum 793714).
- In a macOS 27 test across 54 languages, the model wrote in the source text's language instead of the requested one on 50 of 53 pages. Repeating the instruction after the content fixed it (dev.to, 2026-11-28).
- Apple's 2025 tech report says the model is 3B parameters with 2-bit QAT and supports 16 languages. A secondhand summary says quality is weaker outside English.
- The app's own prompt is inconsistent: the guide says "in the language of the task" (`:46`), but the instructions force the app language (`:63, :69`).

**Context**
- 4096 tokens per session, covering instructions, the schema, `@Guide` text and the output (TN3193, updated 2026-03-31). From 26.4, `contextSize` and `tokenCount(for:)` report the real numbers.
- apfel claims 8192 tokens on macOS 27 with M3+ and 12 GB RAM; that is unverified, so read `contextSize` and log it.
- The app's cuts (1300 characters, roughly 350-450 tokens) keep inputs well inside the window, but they cut notes mid-sentence.

**Other**
- The model changes with OS updates, and Apple says to re-run all prompt tests then (safety doc).
- Tool-calling behaviour differed between iPhone 16 and 17 Pro Max (forum 843063), so devices can differ.
- Count constraints have side effects: in Apple's demo, "3-8 tags" turned into always 8 (session 298). Watch for "always 7 steps".

**Dataset implications [inference]**
- Roughly balanced **de/en**, plus **cross-language cases** (German UI with an English title, and the reverse, mixed notes) to settle the guide/instructions conflict.
- **Guardrail-prone but harmless** tasks: tax, doctor, medication, debt, death certificate or funeral, weapons-licence paperwork, "kill process", firearm cleaning, political volunteering, brand and person names.
- Notes of **0, short, ~1000 and >1000 characters** (truncation), and titles over 300 characters.
- Vague tasks ("Haushalt"), already-tiny tasks ("Müll rausbringen"), multi-project tasks, and tasks with dates, URLs, emoji, code or lists.
- Adversarial/junk input: random characters, prompt injection inside the notes.
- Per case, store the expected properties rather than exact steps: language, first step tiny, no title repeat, no numbering, steps of at most 8 words, count distribution.
- Run each case **several times** (sampling is nondeterministic) and report pass rates.
- Use code checks for anything measurable and an LLM judge for "concrete / tiny first step / useful". Calibrate the judge against your own ratings (Cohen's kappa > 0.6, as in session 335).
- Start with 20-30 cases and grow with `SampleGenerator` or synthetic data (session 298).
- Use no real user tasks in any cloud step.

## 4. Comparison baselines

Yes, as **reference points, not replacements [inference]**:
- **Apple PCC model** (`PrivateCloudComputeLanguageModel`, `fm --model pcc`): 32k context and reasoning levels. No developer cost under 2M first-time downloads, but users get daily limits and it needs an entitlement (session 241). It is the most relevant upgrade path for the same app ("on-device failed, offer PCC") and the judge Apple itself uses.
- **Mistral Small 4 via API** (EU provider): cheap, about $0.10-0.15 per million input tokens (third-party price lists, unconfirmed), with JSON-schema output. A good "what does a competent small cloud model do" ceiling, and a candidate cloud fallback for the web build.
- **Local MLX/Ollama models of 3-4B** (e.g. Qwen or Gemma class) are the fair size-matched comparison, and they run in hosted CI unlike AFM. Apple open-sourced `MLXLanguageModel` for the new `LanguageModel` protocol, so the same Swift session code can drive them (session 241).
- Judge: a frontier model (Claude/GPT) or PCC. Apple says the judge should be at least as capable as the model it grades.
- Run every model through the same JSON schema and the same post-processing so the comparison isolates the model.

## Sources (accessed 2026-12-07)

- WWDC26 334 "fm CLI and Python SDK" (June 2026): https://developer.apple.com/videos/play/wwdc2026/334/
- WWDC26 241 "What's new in Foundation Models" (June 2026): https://developer.apple.com/videos/play/wwdc2026/241/
- WWDC26 298 "Meet the Evaluations framework": https://developer.apple.com/videos/play/wwdc2026/298/
- WWDC26 335 "Improve your prompts by hill-climbing with Evaluations": https://developer.apple.com/videos/play/wwdc2026/335
- WWDC26 299 "Create robust evaluations for agentic apps": https://developer.apple.com/videos/play/wwdc2026/299
- WWDC26 339 (LanguageModel protocol, open source): https://developer.apple.com/wwdc26/339
- apple-fm-sdk on PyPI (0.2.2, 2026-11-11): https://pypi.org/project/apple-fm-sdk/ ; repo https://github.com/apple/python-apple-fm-sdk ; docs https://apple.github.io/python-apple-fm-sdk/guided_generation.html
- Apple, Improving the safety of generative model output (2026): https://developer.apple.com/tutorials/data/documentation/foundationmodels/improving-the-safety-of-generative-model-output.md
- TN3193 context window (rev. 2026-03-31): https://developer.apple.com/tutorials/data/documentation/technotes/tn3193-managing-the-on-device-foundation-model-s-context-window.md
- WWDC25 286 Meet the Foundation Models framework: https://developer.apple.com/videos/play/wwdc2025/286/
- Forum, VM unavailable (DTS, June 2025): https://developer.apple.com/forums/thread/790860
- Forum guardrail threads: https://developer.apple.com/forums/thread/793876 , https://developer.apple.com/forums/thread/843442 , https://developer.apple.com/forums/thread/787736
- Forum output language: https://developer.apple.com/forums/thread/793714
- Forum device differences: https://developer.apple.com/forums/thread/843063
- "I tested Apple's on-device model in 54 languages" (2026-11-28): https://dev.to/twe4k/i-tested-apples-on-device-model-in-54-languages-3bd8
- Apple Foundation Models Tech Report 2025: https://arxiv.org/abs/2507.13575
- GitHub macOS 26 runners GA (2026-02-26): https://github.blog/changelog/2026-02-26-macos-26-is-now-generally-available-for-github-hosted-runners/
- apfel: https://github.com/Arthur-Ficial/apfel ; macafm: https://github.com/scouzi1966/maclocal-api ; gety-ai: https://github.com/gety-ai/apple-on-device-openai ; meridius-labs: https://app.unpkg.com/@meridius-labs/apple-on-device-ai@1.6.2/files/README.md ; RN provider: https://ai-sdk.dev/providers/community-providers/react-native-apple
- Langfuse guaranteed availability / caching: https://langfuse.com/docs/prompt-management/features/guaranteed-availability.md , https://langfuse.com/docs/prompt-management/features/caching.md
- Mistral pricing: https://mistral.ai/pricing/api/ (third-party price comparisons: https://developer.puter.com/tutorials/mistral-api-pricing/)
