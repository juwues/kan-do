# 01: Industry practice for building, evaluating and running LLM features (as of 2026-12-07)

Research date: 2026-12-07. Sources older than about 12 months are marked **[older]**. My own conclusions are marked **[inference]**.

## Summary

1. Practitioners agree on one core loop: **look at real outputs first, write down failures in your own words, group them into a failure taxonomy, then automate checks only for the failures that keep coming back**. Code assertions come first. A separate LLM judge per failure mode comes only after it has been checked against your own labels. Hamel Husain and Shreya Shankar call this "error analysis" and say it is "the most important step" ([Evals FAQ, Sep 2026](https://hamel.dev/blog/posts/evals-faq/)).
2. Main anti-patterns: generic metrics ("helpfulness", ROUGE), dashboards or eval tools before anyone has read traces, Likert scales, one "god" judge for everything, and judges nobody has validated. Hamel and Shreya even advise against writing evals before failures are observed. That conflicts with Eugene Yan's and OpenAI's "define evals up front" (details in §1).
3. Artifacts teams keep: prompts versioned in git, a small labelled dataset (pass/fail plus a critique), a trace log, an eval suite split into a CI tier (cheap, deterministic) and an online tier (sampled judges), and judge prompts with their measured agreement. Prompt management is "the most commonly built and least commonly bought" layer ([Amplify 2026](https://www.amplifypartners.com/blog-posts/the-2026-ai-engineering-report)).
4. Frameworks: Anthropic, Chip Huyen and Hamel all say to start with plain SDK calls. In an academic study, 17 of 20 production teams built custom code on direct API calls ([Measuring Agents in Production, Jan 2026](https://arxiv.org/html/2512.04123v2)).
5. Tooling shifts in 2026: **OpenAI shut down its hosted Evals platform and graders on 2026-11-30** and now points users to **Promptfoo**, which OpenAI bought in March 2026 and which stays MIT-licensed ([OpenAI deprecations](https://developers.openai.com/api/docs/deprecations)). The Thoughtworks Radar vol. 35 (Nov 2026) puts **Promptfoo in Trial** ("evals, including agent tool calls and CI gates"). Langfuse is in Trial (Apr 2026). "LLM as a judge" was moved *down* to Assess (Nov 2025).
6. Standards: the **OpenTelemetry GenAI semantic conventions** (`gen_ai.*`) are the convergence point but are still "Development" status. In June 2026 they moved to their own repo. **OpenInference** (Arize) builds on OTel and converts to and from `gen_ai.*`.
7. For one developer [inference]: a prompt file in git, a dataset of 30 to 100 inputs in JSONL, a local review step you can click through, code assertions in Vitest, one or two validated judges at most, and opt-in local trace logging. Skip hosted platforms, frameworks, A/B tests and composite scores.

---

## 1. The core loop

**What the sources describe**

- **Hamel Husain and Shreya Shankar** ([AI Evals FAQ, updated 2026-09-21](https://hamel.dev/blog/posts/evals-faq/)):
  1. Build a dataset of representative traces, synthetic if needed.
  2. **Open coding**: free-form notes on at least 30 traces, written by one "benevolent dictator" domain expert.
  3. **Axial coding**: group the notes into a failure taxonomy and count each category ("the most important step").
  4. Repeat until new failure types stop appearing ("theoretical saturation"; review about 100 traces).
  5. For each failure that persists: fix the prompt first. Add an automated evaluator only if the failure stays. Use code checks where a rule can detect it, and an LLM judge per failure mode only where judgement is needed.
  6. CI runs a small purpose-built set (core features, past bugs, edge cases). It uses "assertions or other deterministic checks over LLM-as-judge" to keep cost down.
  7. Production: sample traces and run reference-free judges asynchronously. New failure patterns go back into the CI dataset.
  8. Cadence: re-run error analysis after significant changes, every 2 to 4 weeks for a mature product, and read 10 to 20 traces weekly in between. Retire evals that always pass.
  9. They say teams spend "60–80% of development time on error analysis and evaluation", mostly on understanding failures, not on building automated checks.
- **Earlier framing [older]** ([Your AI Product Needs Evals, 2024-03-29](https://hamel.dev/blog/posts/evals/)): three levels.
  - Level 1: unit-test-style assertions on every change.
  - Level 2: human and model review of logged traces on a schedule.
  - Level 3: A/B tests once there are real users.
  - The 2026 FAQ refines this framing rather than replacing it.
- **Eugene Yan** ([Product Evals in Three Simple Steps, 2025-11-23](https://eugeneyan.com/writing/product-evals/)):
  1. Label data, pass/fail, in a spreadsheet. Aim for 50 to 100 failures among 200+ samples, from organic failures rather than synthetic defects.
  2. Align LLM evaluators: about 75% dev and 25% held-out test. Prioritise recall on the "fail" class. Use Cohen's kappa; note that humans themselves often only reach 0.2 to 0.3.
  3. Run a harness on every config change.
  - He frames evals as "the scientific method in disguise": observe, annotate, hypothesise, experiment against a baseline, measure ([eval-process, 2025-04-20](https://eugeneyan.com/writing/eval-process/)).
- **Anthropic** ([Demystifying evals for AI agents, 2026-01-09](https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents)):
  - Start with **20 to 50 tasks drawn from real failures**, not hundreds.
  - Write tasks that two experts would grade the same way.
  - Include cases where a behaviour should happen *and* cases where it should not.
  - Grade outcomes, not the path taken.
  - Separate **capability evals** (start at a low pass rate, something to climb) from **regression evals** (close to 100%). Graduate capability evals into regression evals once they pass reliably.
  - "Read the transcripts!"
- **OpenAI** ([Evaluation best practices](https://developers.openai.com/api/docs/guides/evaluation-best-practices), undated, current): define the objective, collect a dataset, define metrics, run and compare, evaluate continuously. "Log everything … so you can mine your logs for good eval cases."
- **Martin Fowler's site** **[older]** ([Emerging Patterns in Building GenAI Products, 2025-02-25](https://martinfowler.com/articles/gen-ai-patterns/)):
  - "Evals" is listed as a core pattern next to Direct Prompting, RAG and Guardrails.
  - Evals run in the build pipeline with thresholds, regularly against production, and on individual LLM components.
  - Self-evaluation is discouraged. The recommendation is LLM-as-judge plus human review.
- **Chip Huyen** **[older]** ([Common pitfalls, 2025-01-16](https://huyenchip.com/2025/01/16/ai-engineering-pitfalls.html)): "Forgoing human evaluation" is a pitfall. Strong teams have experts review 30 to 1,000 outputs daily. "AI judges must be evaluated and iterated over time, just like all other AI applications."

**What matters most, by consensus:** reading real outputs yourself, then the failure taxonomy, then binary checks tied to concrete failures, then validating any judge against human labels.

**Anti-patterns named by the sources**

- **Generic or off-the-shelf metrics** (helpfulness, coherence, BERTScore, ROUGE). Hamel: "generic metrics are worse than useless" ([Field Guide, 2025-03-24](https://hamel.dev/blog/posts/field-guide/) **[older]**). OpenAI's guide also warns against "overly generic metrics" and "vibe-based evals". Eugene Yan: similarity metrics separate too weakly to set thresholds on ([Task-specific evals](https://eugeneyan.com/writing/evals) **[older, 2024]**).
- **Tools and dashboards before reading data.** Eval tools "often get in the way. They nudge you toward generic off-the-shelf metrics and fully automated evals before you've looked at your data" ([Evals Skills for Coding Agents, 2026-03-02](https://hamel.dev/blog/posts/evals-skills/)). Teams that succeed "barely talk about tools at all" (Field Guide).
- **Likert scales and weighted composite scores.** Prefer pass/fail, report a "pass-all" rate, and break it down per check (FAQ; Eugene Yan; OpenAI also recommends "pairwise comparison or pass/fail").
- **A "God evaluator"** that judges many criteria at once. Use one judge per dimension (Eugene Yan; FAQ).
- **Unvalidated judges.** Measure true-positive and true-negative rate, or precision and recall, on a held-out labelled set (FAQ; Eugene Yan; OpenAI). Thoughtworks moved **"LLM as a judge" from Trial to Assess** in Nov 2025, citing position and verbosity bias and "low robustness" ([Radar blip](https://www.thoughtworks.com/radar/techniques/llm-as-a-judge)).
- **Writing rubrics before looking at outputs.** "Criteria drift": evaluation criteria change *while* you grade outputs, so they cannot be fully fixed in advance ([Shankar et al., "Who Validates the Validators?", arXiv 2404.12272, 2024](https://arxiv.org/abs/2404.12272) **[older]**; FAQ; Field Guide).
- **Agent-specific anti-patterns** (Anthropic 2026): checking a rigid sequence of tool calls, testing only positive cases, shared state between trials, and trusting a 0% score without checking whether the task or grader is broken.

**Where the sources disagree**

- **Write evals before building, or only for observed failures?**
  - Hamel and Shreya: for "eval-driven development", "generally no". Write evaluators for errors you have actually seen. Known hard constraints are the exception (FAQ).
  - Eugene Yan (2025-04) and OpenAI ("waiting until after shipping" is an anti-pattern): define success criteria and a baseline first.
  - [inference] The two fit together: define a few hard constraints up front (output format, step count), and derive everything else from observed failures.
- **Volume or care?**
  - Anthropic's prompt docs: "More questions with slightly lower signal automated grading is better than fewer … human hand-graded evals" ([Develop tests](https://platform.claude.com/docs/en/test-and-evaluate/develop-tests), undated).
  - Hamel: carefully reviewing about 100 diverse traces beats skimming thousands.
- **Same model as judge?**
  - Anthropic's docs: grade with a different model.
  - Hamel: the same model is often fine *if validated against human labels*.

## 2. Artifacts teams keep

| Artifact | What practitioners say | Sources |
|---|---|---|
| **Prompts, versioned** | Hamel prefers **prompts in git**, deployed with the code. Vendor prompt registries are fine for fast iteration but add indirection. Prompt management is mostly built in-house. 31% have no structured tool for it, and 70% update prompts at least monthly. | [FAQ 2026](https://hamel.dev/blog/posts/evals-faq/); [Amplify 2026](https://www.amplifypartners.com/blog-posts/the-2026-ai-engineering-report); [Amplify 2025](https://amplifypartners.com/blog-posts/the-2025-ai-engineering-report) |
| **Trace store / logs** | Searchable full traces. 89% of agent teams have observability and 62% detailed tracing. Observability is far more widespread than evals. | [LangChain State of Agent Engineering](https://www.langchain.com/state-of-agent-engineering) (n=1,340, fielded Nov–Dec 2025) |
| **Labelled / golden dataset** | Binary label plus a written critique. Balanced pass/fail (about 50:50 per Eugene Yan). Grows with production failures. | Eugene Yan 2025; FAQ |
| **Synthetic inputs** | Define dimensions, hand-write about 20 tuples, then generate tuples and turn them into natural language in two steps. Not usable for estimating real failure rates. | FAQ |
| **Failure taxonomy** | Counted categories from axial coding; it drives priorities. | FAQ |
| **Eval suite, two tiers** | CI or regression tier: deterministic, cheap, run on every change. Online tier: sampled, async judges, with confidence intervals. | FAQ; Anthropic 2026; Fowler 2025 |
| **Judge prompts plus alignment record** | One judge per failure mode, 100 to 200 labelled examples, train/dev/test split, TPR/TNR or kappa recorded. | FAQ; Eugene Yan |
| **Annotation / review UI** | A custom data viewer is "the single most impactful investment"; teams with one iterate about 10x faster. Start with a notebook or spreadsheet. | FAQ; Field Guide |
| **Experiment log** | "The key metric for AI roadmaps isn't features shipped – it's experiments run." | Field Guide **[older]** |

Survey reality check: 52% of agent teams run offline evals and 37% online evals; 30% run no evals. Methods: human review 60%, LLM-as-judge 53% ([LangChain](https://www.langchain.com/state-of-agent-engineering), published 2026-06-12). In the Berkeley-led study, 74% use human-in-the-loop review, 52% LLM judges and 42% rule-based checks. **Every case-study team that used LLM judges also used human review** ([arXiv 2512.04123](https://arxiv.org/html/2512.04123v2), 2026-01-30). Amplify 2026: most teams adapt behaviour by **editing prompts**, not by fine-tuning.

## 3. Frameworks vs. plain SDK calls

- **Anthropic** **[older, still the most-cited reference]** ([Building effective agents, 2024-12-19](https://www.anthropic.com/engineering/building-effective-agents)):
  - Start with the LLM APIs directly, because "many patterns can be implemented in a few lines of code".
  - Frameworks "often create extra layers of abstraction that can obscure the underlying prompts".
  - If you use one, understand the code underneath.
  - Prefer **workflows** (predefined code paths) over agents unless the task is open-ended.
- **Anthropic, context engineering** ([2025-09-29](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents)): test a minimal prompt on the best model first, then add instructions and examples only to fix observed failure modes. Use a few "canonical" examples rather than lists of rules.
- **Chip Huyen** **[older]** (2025-01-16): "Starting too complex" includes using frameworks where direct API calls suffice. If a framework silently changes its prompts, "your application's behaviors might change and you might not know why."
- **Production evidence:**
  - 17 of 20 case-study teams build custom implementations on direct API calls. 80% use predefined workflows. 79% write prompts by hand; only 9% use optimizers such as DSPy (arXiv 2512.04123).
  - The broader survey still shows 61% framework use, led by LangChain/LangGraph at 25%.
  - LangChain is the most popular framework overall: more than twice LlamaIndex (Amplify 2025). The LangChain survey publishes no framework percentages.
- **Thoughtworks Radar vol. 35, Nov 2026** ([radar](https://www.thoughtworks.com/radar)):
  - No general LLM app framework is in Adopt.
  - Named LLM tooling: Promptfoo (Trial), LiteLLM (Trial), Deep Agents (Trial).
  - The techniques that dominate are about the environment around the model ("feedback flywheel" Trial, "progressive context disclosure" Adopt, "stateful guardrails" Trial).
  - The earlier observability blips: Langfuse Trial (Apr 2026; SDKs "built natively on OpenTelemetry", experiment runner) ([blip](https://www.thoughtworks.com/radar/platforms/langfuse)). Arize Phoenix, W&B Weave and Helicone were in Assess in vol. 32 (Apr 2025) **[older]**.
- [inference] For a TypeScript, Nitro or Swift app with structured-output calls, the consensus points to **thin direct SDK calls plus your own small wrapper**. A framework is justified only when you need agent loops, many providers or RAG plumbing. A provider-abstraction library (e.g. LiteLLM-style routing) is the most defensible "framework" if cloud models are added.

## 4. Scaled-down version for one developer and one small feature

**Take on (as a minimum):**

1. **Move the prompt out of the code into a versioned file** (git), with an id or version reported in each output. [inference; supported by FAQ "prompts in git"]
2. **Build a dataset of 30 to 100 inputs** in JSONL: real tasks from your own board, plus synthetic tasks built along explicit dimensions (e.g. task vagueness, length, language de/en, domain). Anthropic recommends starting with 20 to 50, and Hamel saturation at about 100.
3. **Run it, then do error analysis yourself:** read every output, write a one-line critique and a pass/fail, then group the critiques into 3 to 6 failure modes. A tiny local review page or a spreadsheet is enough (FAQ, Field Guide). Hamel's [evals-skills](https://github.com/ai-evals-course/evals-skills) for coding agents can build that viewer and run the steps (2026-03-02).
4. **Write code assertions first:** schema valid, 3 to 7 steps, no empty or duplicate steps, step length, same language as the input, no step that just restates the task. These run in CI or Vitest on every prompt or model change.
5. **Add at most one or two LLM judges**, only for failure modes that persist and that code cannot detect (e.g. "a step is not concrete or actionable"). Each judge is binary and validated on 50 to 100 of your own labels, with TPR/TNR noted.
6. **Track a "pass-all" rate per prompt version** in a committed results table. Compare before and after each change, like a regression test.
7. **Production signal, privacy-preserving:** no remote traces by default. At most opt-in local logging of input, output and prompt version, plus an explicit thumbs up/down or "redo" signal that feeds the dataset. Synthetic data is the last resort, and asking permission is preferred (FAQ "sensitive data"). [inference]

**Skip for now:**

- Hosted eval or observability platforms.
- Agent frameworks.
- A/B testing, which needs user volume (Hamel level 3).
- Likert and composite scores.
- Judges for imagined failures.
- Multi-judge "juries".
- Fine-tuning or prompt optimizers (9% use them).
- Online evals, until a cloud feature with real traffic exists.

**Tool choice for practice** [inference]:

- **Promptfoo** is the tool with the strongest 2026 signal: Thoughtworks Trial for "evals … and CI gates", OpenAI's recommended replacement, MIT-licensed, YAML assertions, CLI, runs locally. It fits Level 1 and 2 at solo scale and is what companies actually use.
- Calling the Apple on-device model from Promptfoo would need a custom provider: a script that calls the Swift bridge. Check this before committing to it.
- When cloud LLM features arrive, add OTel-based tracing. Langfuse is self-hostable and OTel-native, but its v3 stack (ClickHouse/Redis/S3) is "harder to self-host" per Thoughtworks; Phoenix is an alternative.

## 5. Standards worth learning

- **OpenTelemetry GenAI semantic conventions** (`gen_ai.operation.name`, `gen_ai.provider.name`, `gen_ai.request.model`, `gen_ai.usage.*`, plus an evaluation event `gen_ai.evaluation.result`).
  - Status: **Development** (not stable).
  - **Moved on 2026-06-12 (semconv v1.42.0) to [open-telemetry/semantic-conventions-genai](https://github.com/open-telemetry/semantic-conventions-genai)**, which had no tagged release as of Aug 2026 ([analysis, 2026](https://dev.to/azena-ai/opentelemetrys-genai-semantic-conventions-are-not-stable-yet-heres-what-actually-shipped-in-2026-3mke); old [opentelemetry.io page](https://opentelemetry.io/docs/specs/semconv/gen-ai/gen-ai-spans/) now says "Moved").
  - Prompt and response content capture is **opt-in**, via `OTEL_INSTRUMENTATION_GENAI_CAPTURE_CONTENT` (default `NO_CONTENT`) ([spans doc](https://raw.githubusercontent.com/open-telemetry/semantic-conventions-genai/main/docs/gen-ai/gen-ai-spans.md)). That default suits a privacy-first app.
  - Datadog, Langfuse (SDKs natively OTel) and Phoenix consume it. Expect renames before it is stable.
- **OpenInference** (Arize): OTel-based conventions with span kinds LLM/TOOL/AGENT/CHAIN/RETRIEVER and TypeScript packages. Phoenix ≥15.10 converts `gen_ai.*` to OpenInference automatically ([Arize docs](https://arize.com/docs/phoenix/tracing/concepts-tracing/translating-conventions)).
  - [inference] Learn `gen_ai.*` as the vendor-neutral target. OpenInference matters only if you adopt Phoenix.
- **Conceptual "standards"** that recur in every source, more durable than any tool:
  - Binary pass/fail with a critique.
  - Judge alignment metrics (TPR/TNR, precision/recall, Cohen's kappa).
  - Capability vs. regression suites.
  - pass@k vs. pass^k for nondeterminism (Anthropic 2026).
  - Inline guardrails vs. async evaluators: guardrails are fast deterministic checks that block output; evaluators measure quality afterwards (FAQ).

## Notable date caveats

- OpenAI's hosted Evals/graders guides still exist online, but the platform was **shut down on 2026-11-30** (notice 2026-06-03). Do not learn it as a target.
- "Building effective agents" (Dec 2024), Chip Huyen pitfalls (Jan 2025), Fowler patterns (Feb 2025), the Field Guide (Mar 2025) and Hamel's 2024 evals post are more than 12 months old. Their core advice is repeated in 2026 sources, but their tool names may be dated.
- The Radar vol. 35 has no "Hold" ring; it uses "Caution" instead.
