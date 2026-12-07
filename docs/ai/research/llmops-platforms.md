# 03 — LLMOps platforms: prompt management, tracing, datasets, evals, annotation

Research date: 2026-12-07. All URLs accessed 2026-12-07 unless a date is given. GitHub stars, licences and last releases come from the GitHub API on 2026-12-07. **(Inference)** marks my own conclusions, not source statements.

## Summary

1. The market consolidated in 2026. Langfuse went to ClickHouse (Jan 16, 2026), Helicone to Mintlify (Mar 3, 2026; maintenance mode), Promptfoo to OpenAI (announced Mar 9, 2026), Traceloop to ServiceNow, Galileo to Cisco (May 22, 2026), and Arize/Phoenix to Dynatrace ($915M, closed Oct 1, 2026). W&B (Weave) has belonged to CoreWeave since May 2025, and Humanloop shut down in Sept 2025.
2. **Langfuse** is still the most complete platform with an OSI licence (MIT core, and since June 2025 every product feature is MIT). It has an EU cloud region on the free tier, TS and Python SDKs built on OTel, and an experiment runner that accepts your own task function. Downsides: self-hosting needs 4 services (Postgres, ClickHouse, Redis, S3), and the parent company is now a US firm.
3. **promptfoo** is the lightest way to put evals in CI. It is a local CLI (MIT) with a GitHub Action, and an `exec:` provider or JS provider can wrap any local binary. It has no prompt registry and no annotation queues, and it is now owned by OpenAI. Thoughtworks Radar Vol. 35 (Nov 2026) places it in **Trial**.
4. **Arize Phoenix** has the easiest self-hosting of the full platforms: one container on SQLite. It offers TS `runExperiment`, prompt management and a playground. But its licence is Elastic License 2.0 (source-available, not OSI) and it is now owned by Dynatrace.
5. **Comet Opik** is Apache-2.0 with the full feature set in OSS: annotation queues, judge alignment and a TS `evaluate()`. Self-hosting is heavy (MySQL, ClickHouse, Redis, MinIO, ZooKeeper) and the cloud is US-only.
6. Closed SaaS options: **LangSmith** (EU region on all plans; self-hosting is Enterprise only), **Braintrust** (no EU region stated), **Pydantic Logfire** (EU region on the free tier; UK company; self-hosting is Enterprise only).
7. EU-origin options: Langfuse (Berlin team, US parent), Agenta (Berlin; **pivoted to an "agent workspace" in July 2026**), Giskard (Paris; Python testing and red-teaming), deepset/Haystack (Berlin; Python), LangWatch (Amsterdam), Latitude (Barcelona). Logfire and Inspect AI are UK, which is not EU.
8. **On-device evaluation works with every tool that offers "bring your own task"**: Langfuse, Phoenix, Opik, Braintrust, Logfire/pydantic-evals and promptfoo. The task runs locally and the platform stores only the results. macOS 27 also ships Apple's `fm` CLI and a Python `apple_fm_sdk`, plus a Swift **Evaluations** framework (Xcode 27), so the on-device model can be called from any harness.
9. Mastra Studio (local, `localhost:4111`) has traces, scorers, datasets and experiments. Its experiments target Mastra agents and workflows only, so it helps Kan-do only if Kan-do adopts Mastra **(inference)**.
10. Recommended top 3 for Kan-do: **Langfuse** (self-hosted locally, or the EU Hobby cloud with masking) + **promptfoo** (CI gate) + Apple **Evaluations/fm** as the runner. Phoenix is the lighter platform alternative.

## Comparison table

Abbreviations: OSS = open-source licence; SH = self-host; BYO-task = experiments run your own local function and the platform only stores results; "n/v" = not verified.

| Tool | HQ (EU?) | Licence | Self-host effort | Free cloud / EU region | TS SDK | OTel | Prompt mgmt | Datasets + BYO-task experiments | LLM judge / alignment | Annotation queues | CI | Owner / risk | Stars |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Langfuse | Berlin team; parent ClickHouse (SF Bay Area) | MIT core, small `ee/` | Compose for dev; Postgres + ClickHouse + Redis + S3 | Hobby 50k units, 30 d, **EU yes** | yes (OTel) | native | versions, labels, playground | yes (TS + Py, local data OK) | yes; score analytics, Kappa | yes (MIT) | SDK in CI | ClickHouse (Jan 2026) | 38.3k |
| LangSmith | SF, US | closed; SDK MIT | Enterprise only | 5k traces, 14 d, 1 seat; EU on all plans | yes | n/v | yes | yes | Align Evals | yes | yes | LangChain | — |
| Pydantic Logfire (+ pydantic-evals) | London, UK (non-EU) | SDK MIT, platform closed | Enterprise only | 10M records, 30 d; **EU yes** | yes (evals in TS) | native | yes | yes | yes | yes (vendor claim) | n/v | Pydantic | 4.6k / 21.6k |
| deepset Haystack / Studio | Berlin, DE | Apache-2.0 (Haystack) | Python lib | Studio free | no | via integrations | platform | platform | platform | n/v | n/v | independent | 27.2k |
| Mastra Studio / Cloud | SF, US | Apache-2.0 + `ee/` | Studio runs locally (LibSQL/DuckDB) | 100k events, 15 d; EU n/v | yes (TS-native) | exporters | agent editor | yes, Mastra targets only | scorers | n/v | n/v | independent | 30.1k |
| promptfoo | SF/US; **OpenAI** | MIT | none (CLI; local viewer) | n/a | yes (Node CLI) | provider tracing | files in git | yes (`exec:`, JS, Python providers) | `llm-rubric` | no | GitHub Action | OpenAI (Mar 2026) | 28.1k |
| Arize Phoenix | US (Berkeley, n/v); **Dynatrace** | **ELv2** (source-available) | 1 container, SQLite or Postgres | Phoenix Cloud free; AX Free 25k spans; AX EU region | yes (`runExperiment`) | OpenInference | versions, tags, playground | yes | evals lib; alignment n/v | annotations (queues in AX) | n/v | Dynatrace (Oct 2026) | 12.6k |
| Comet Opik | NYC, US | Apache-2.0 (full feature set) | MySQL + ClickHouse + Redis + MinIO + ZooKeeper | 25k spans, 60 d; **US only** | yes (`evaluate`) | yes | yes | yes | yes, alignment tutorial | yes | test suites | independent | 23.6k |
| Braintrust | SF, US | closed; SDKs Apache/MIT | Enterprise on-prem | 1 GB, 14 d, unlimited users; EU n/v | yes (`Eval`) | n/v | yes | yes | autoevals | n/v | `eval-action` | independent ($80M B, Feb 2026) | — |
| Agenta | Berlin, DE | MIT + `ee/` | Compose | free credits; EU n/v | n/v | yes | yes (legacy core) | yes | yes | n/v | n/v | **pivoted Jul 2026** | 5.0k |
| Giskard | Paris, FR | Apache-2.0 (giskard-oss v3) | Python lib; Hub is enterprise | Hub trial | no | no | no | checks + scan | LLM judges | Hub | pytest | independent | 6.0k |
| DeepEval / Confident AI | SF, US | Apache-2.0; platform closed | Enterprise on-prem | 2 seats, 5 test runs/wk; EU n/v | beta | confident-trace (OTel) | yes | yes | metrics | Starter ($200) | pytest-style | independent | 19.9k |
| Laminar | SF, US (YC S24) | Apache-2.0 | `docker compose up` (Postgres + ClickHouse) | 1 GB, 7 d; EU n/v | yes | native | no | yes (SDK/CLI) | n/v | labeling UI | yes | independent | 3.6k |
| Helicone | SF, US; **Mintlify** | Apache-2.0 | Compose | n/v | yes | gateway | yes | minimal | minimal | no | no | maintenance mode | 6.3k |
| W&B Weave | SF, US; **CoreWeave** | Apache-2.0 SDK | W&B Server (enterprise) | 1 GB ingest | yes | OTLP (Forge SDK beta) | yes | yes | yes | n/v | n/v | CoreWeave (May 2025) | 1.2k |
| MLflow GenAI | Linux Foundation / Databricks | Apache-2.0 | `mlflow server` (n/v) | Databricks | tracing only | yes | prompt registry | yes | **`align()` (MemAlign/SIMBA/GEPA)** | human feedback | n/v | stable | 29.1k |

## Per tool

### Langfuse
- **Ownership:** Founded in Berlin ([invest-in.berlin, 2026-01-19](https://www.invest-in.berlin/n/berlins-langfuse-joins-clickhouse/)). Acquired by ClickHouse on Jan 16, 2026 ([Langfuse blog](https://langfuse.com/blog/announcing-acquisition)). ClickHouse Inc. is headquartered in the SF Bay Area and has an Amsterdam B.V. ([Wikipedia](https://en.wikipedia.org/wiki/ClickHouse)). ClickHouse says Langfuse stays MIT and Langfuse Cloud keeps running ([InfoWorld](https://www.infoworld.com/article/4118621/clickhouse-buys-langfuse-as-data-platforms-race-to-own-the-ai-feedback-loop.html)).
- **Licence:** MIT outside the `ee/` directories (LICENSE file, [repo](https://github.com/langfuse/langfuse)). LLM-as-judge, annotation queues, prompt experiments and the playground became MIT on 2025-06-04 ([changelog](https://langfuse.com/changelog/2025-06-04-open-sourcing-langfuse)).
- **Enterprise only:** audit logs, SCIM, protected labels, RBAC/SSO add-ons ([pricing](https://langfuse.com/pricing)).
- **Self-host:** v4 (GA Jul/Aug 2026, OTel-only ingestion, no new services) ([v4 changelog](https://langfuse.com/changelog/2026-08-13-langfuse-v4)). It needs Postgres, Redis/Valkey, ClickHouse and S3/blob storage, plus web and worker containers. Docker Compose is "for local use and testing" ([self-hosting](https://langfuse.com/self-hosting)).
- **Cloud:** Hobby is free with 50k units/month, 30 days and 2 users. Regions are US, EU and JP on every plan ([pricing](https://langfuse.com/pricing)).
- **Evals:** The experiment runner SDK (TS + Python) runs your own task on hosted or local datasets ([docs](https://langfuse.com/docs/evaluation/experiments/experiments-via-sdk)). Judge calibration against human labels uses Score Analytics, Cohen's Kappa and a confusion matrix ([LLM-as-a-judge](https://langfuse.com/docs/evaluation/evaluation-methods/llm-as-a-judge)), and [annotation queues](https://langfuse.com/docs/evaluation/evaluation-methods/annotation-queues) supply the human labels.
- **Masking:** The JS `mask` hook sits on `LangfuseSpanProcessor`, and server-side masking is available ([masking](https://langfuse.com/docs/observability/features/masking)).
- **Adoption:** 38.3k stars, v4.94.0 (2026-12-04). Radar Vol. 34 (Apr 2026) places it in **Trial** and warns about self-hosting complexity ([Radar blip](https://www.thoughtworks.com/en/radar/platforms/langfuse)). Vol. 35 (Nov 2026) mentions it for tracing guardrail decisions ([PDF](https://www.thoughtworks.com/content/dam/thoughtworks/documents/radar/2026/11/tr_technology_radar_vol_35_en.pdf)).

### LangSmith
- **Ownership and licence:** LangChain (SF). The platform is closed; the SDKs are MIT. The SDK repo was split into `langsmith-python` and `langsmith-javascript` on 2026-10-16 ([archived repo](https://github.com/langchain-ai/langsmith-sdk)).
- **Pricing:** Developer is free with 1 seat, 5k traces and 14 days; Plus costs $39/seat. Self-hosting and hybrid deployment are Enterprise only ([pricing](https://www.langchain.com/pricing)). EU hosting is available on all tiers ([changelog](https://changelog.langchain.com/announcements/eu-data-residency-for-langsmith)).
- **Judge alignment:** Align Evals (2025-07-29) gives an alignment score, side-by-side comparison of human and judge scores, and an annotation-queue loop ([blog](https://blog.langchain.com/introducing-align-evals), [docs](https://docs.langchain.com/langsmith/improve-judge-evaluator-feedback)). This is the most polished alignment UX I found.

### Pydantic Logfire + pydantic-evals
- **HQ:** London, UK, which is not EU ([TechCrunch 2024](https://techcrunch.com/2024/10/01/sequoia-backs-pydantic-to-expand-beyond-its-open-source-data-validation-framework); LinkedIn says California, so sources conflict).
- **Licence:** SDKs are MIT ([logfire](https://github.com/pydantic/logfire)). pydantic-evals lives in [pydantic-ai](https://github.com/pydantic/pydantic-ai) (MIT). The platform is closed.
- **Pricing:** Personal is free with 10M records, 30 days and the EU or US region. Self-hosting is Enterprise only ([pricing](https://pydantic.dev/pricing)).
- **TS evals:** `logfire/evals` runs `dataset.evaluate(task)` and supports online evals ([docs](https://pydantic.dev/docs/logfire/instrument/typescript/evals/)). The Evals Workbench (2026-08-04) adds dataset and experiment views plus Braintrust-SDK compatibility ([changelog](https://pydantic.dev/changelog/evals-workbench.md)). Prompt management is versioned in the UI ([search result summary](https://pydantic.dev/articles/best-prompt-management-tools)).
- **Radar:** Thoughtworks names it the alternative for Pydantic AI teams ([Radar](https://www.thoughtworks.com/en/radar/platforms/langfuse)).

### Haystack / deepset Studio
- deepset is in Berlin ([Wikipedia](https://en.wikipedia.org/wiki/Deepset)). Haystack is Apache-2.0 (27.2k stars, v3.5.0, 2026-11-10). Studio is the free community version of the deepset AI Platform ([deepset](https://deepset.ai/news); [Haystack blog](https://haystack.deepset.ai/blog/announcing-studio)).
- Haystack is a Python RAG and agent framework that integrates Langfuse, Phoenix and others. It is not an LLMOps platform for a TS app. **Not relevant for Kan-do (inference).**

### Mastra (Studio / Cloud)
- Kepler Software Inc. (SF). Apache-2.0 except `ee/` (LICENSE.md, [repo](https://github.com/mastra-ai/mastra)).
- **Local Studio** (`mastra dev`, `localhost:4111`) has a playground, traces, scorers, datasets (CSV/JSON import, pinned versions), experiments that compare up to 10 runs, and an agent editor ([Studio](https://mastra.ai/docs/studio/overview), [experiments](https://mastra.ai/docs/evals/experiments)). Experiment targets are Mastra agents, workflows or scorers.
- **Observability:** Exporters for Langfuse, Arize and Mastra storage/platform, plus `SensitiveDataFilter` ([observability](https://mastra.ai/docs/observability/overview)).
- **Cloud:** Free with 100k events and 15-day retention ([pricing](https://www.mastra.ai/pricing)).
- **Radar:** Vol. 34 places it in **Assess** (Radar PDF Vol. 34).

### promptfoo
- **Ownership:** OpenAI announced the acquisition on 2026-03-09 ([OpenAI](https://openai.com/index/openai-to-acquire-promptfoo/)). Radar Vol. 35 says "now owned by OpenAI… remains MIT-licensed and model agnostic"; some red-team attacks need the hosted service. It places promptfoo in **Trial** for evals and red teaming ([PDF](https://www.thoughtworks.com/content/dam/thoughtworks/documents/radar/2026/11/tr_technology_radar_vol_35_en.pdf)).
- **Activity:** 28.1k stars, 0.127.0 (2026-12-02).
- **Providers:** The `exec:` provider runs any shell command (prompt as argv[1], then JSON options and context) ([docs](https://www.promptfoo.dev/docs/providers/custom-script/)).
- **CI:** The GitHub Action posts before/after comparisons on PRs ([docs](https://promptfoo.dev/docs/integrations/github-action)).
- **Telemetry:** On by default, without prompts or outputs. Disable with `PROMPTFOO_DISABLE_TELEMETRY=1` ([docs](https://www.promptfoo.dev/docs/configuration/telemetry/)).
- **Gaps:** No hosted prompt registry and no annotation queues.

### Arize Phoenix
- **Ownership:** Dynatrace closed the $915M acquisition on 2026-10-01 ([Dynatrace](https://dynatrace.com/news/blog/dynatrace-completes-acquisition-of-arize); [announcement 2026-08-13](https://www.dynatrace.com/news/press-release/dynatrace-to-acquire-arize/)). Secondary reports say Phoenix continues ([GovConWire](https://govconwire.com/articles/dynatrace-arize-ai-observability)).
- **Licence:** **Elastic License 2.0**, which forbids offering Phoenix as a managed service but is fine for personal self-hosting (LICENSE, [repo](https://github.com/Arize-ai/phoenix)). 12.6k stars, v22.1.0 (2026-11-26).
- **Self-host:** One Docker container on SQLite by default, or Postgres ≥14 ([docs](https://arize.com/docs/phoenix/self-hosting/deployment-options/docker)).
- **TS packages:** `phoenix-otel`, `phoenix-client` (with `runExperiment`), `phoenix-evals` (alpha) ([experiments TS](https://www.arize.com/docs/phoenix/sdk-api-reference/typescript/packages/phoenix-client/experiments)).
- **Prompts:** Prompt management with tags, plus a playground (README).
- **Annotation:** Phoenix has annotations, including from the CLI ([release notes](https://arize.com/docs/phoenix/release-notes)). Labeling queues are in the commercial AX product. AX Free offers 25k spans and US/EU/CA regions ([AX data regions](https://arize.com/docs/ax/security-and-settings/compliance/data-regions.md)).

### Comet Opik
- **Company:** Comet is in NYC with offices in Tel Aviv ([about](https://www.comet.com/site/about-us)).
- **Licence and activity:** Apache-2.0, 23.6k stars, 2.4.8 (2026-12-07). Open source has "the same feature set as the hosted versions".
- **Cloud:** Free with 25k spans and 60 days, **US region**; EU only through Enterprise "custom" ([pricing](https://www.comet.com/site/pricing/)).
- **Self-host:** Compose runs MySQL, ClickHouse, Redis, MinIO and ZooKeeper; it is not for production ([docs](https://www.comet.com/docs/opik/self-host/local_deployment)).
- **TS evals:** `evaluate()` with datasets, dataset versions and test suites ([docs](https://www.comet.com/docs/opik/reference/typescript-sdk/evaluation/evaluate_function.md)).
- **Human review and judges:** [Annotation queues](https://www.comet.com/docs/opik/evaluation/annotation_queues), [judge alignment](https://www.comet.com/docs/opik/evaluation/judge_alignment), [online rules](https://www.comet.com/docs/opik/production/rules).

### Braintrust
- **Company and licence:** SF. Closed platform, open SDKs and autoevals (MIT). An $80M Series B at $800M (2026-02-17) ([SiliconANGLE](https://siliconangle.com/2026/02/17/braintrust-breaks-80m-series-b-funding-round-become-observability-layer-ai/)).
- **Pricing:** Starter is free with 1 GB, 10k scores, 14 days and unlimited users. On-prem is Enterprise only. **No EU region stated** ([pricing](https://www.braintrust.dev/pricing)).
- **Evals and CI:** A local `Eval()` task with `braintrust eval`, plus the `braintrustdata/eval-action@v2` GitHub Action ([CI docs](https://www.braintrust.dev/docs/evaluate/run-in-ci)).

### Agenta
- **Company and licence:** Agentatech UG, a German company (Berlin). MIT + `ee/` (LICENSE, [repo](https://github.com/Agenta-AI/agenta)). 5.0k stars, releasing daily.
- **Pivot:** Agenta "started as a platform for managing and evaluating prompts" and became "a workspace where you build agents" on 2026-07-21 ([changelog](https://agenta.ai/docs/changelog/agenta-is-now-a-workspace-for-building-agents)). The README no longer mentions evals.
- **Risk:** High for LLMOps use **(inference)**.

### Giskard
- **Company:** Paris; third-party listing only ([europeanpurpose](https://europeanpurpose.com/tool/giskard)).
- **Licence and scope:** `giskard-oss` v3 is Apache-2.0 and Python-only: `giskard-checks` (evals, LLM judges) and `giskard-scan` (red teaming) ([repo](https://github.com/Giskard-AI/giskard-oss)). Giskard Hub is an enterprise trial ([docs](https://docs.giskard.ai/start/enterprise-trial)).
- **Fit:** A testing and red-teaming library, not a tracing platform.

### DeepEval / Confident AI
- **Company and licence:** SF, YC W25 ([YC](https://ycombinator.com/companies/confident-ai)). Apache-2.0, 19.9k stars. Radar Vol. 34 places it in **Trial**.
- **TS SDK:** In beta, with an AI SDK integration ([blog](https://deepeval.com/blog/introducing-deepeval-typescript)).
- **Pricing:** Confident AI Free gives 2 seats, 1 project and 5 test runs/week. Annotation queues and online evals start at Starter ($200/month). The EU region is not listed; custom residency is Enterprise only ([pricing](https://www.confident-ai.com/pricing)).

### Laminar
- **Company and licence:** YC S24, Apache-2.0, 3.6k stars ([repo](https://github.com/lmnr-ai/lmnr)).
- **Self-host:** `docker compose up` (Postgres + ClickHouse); telemetry can be disabled with `LAMINAR_TELEMETRY_DISABLED`.
- **Features:** TS and Python SDKs, evals SDK/CLI for local or CI runs, labeling UI, SQL.
- **Cloud:** Free with 1 GB and 7 days; region not stated ([pricing](https://www.laminar.sh/pricing)).

### Helicone
- Acquired by Mintlify on 2026-03-03 ([Helicone](https://helicone.ai/blog/joining-mintlify)). It runs in "maintenance mode" with no open-source commitment ([HackerNoon](https://hackernoon.com/two-acquisitions-deep-two-still-standing-whats-really-happening-to-open-source-llm-observability)).
- The last GitHub release is from 2025-08. **Avoid (inference).**

### W&B Weave
- **Ownership:** CoreWeave completed the W&B acquisition in May 2025 ([DevelopersDigest, 2026-10-18](https://www.developersdigest.tech/blog/llm-observability-acquisitions-2026)).
- **Licence and SDK:** Apache-2.0 SDK, 1.2k stars. The TS SDK and the new `@coreweave/forge-sdk` beta are covered in the [docs](https://docs.wandb.ai/weave/reference/typescript-sdk).
- **Pricing:** Moved to CoreWeave Forge; the free tier is about 1 GB of ingestion ([Forge pricing](https://coreweave.com/forge-pricing)).

### MLflow GenAI
- **Licence and activity:** Apache-2.0, 29.1k stars, v3.18.0 (2026-11-04).
- **TS:** TS tracing (`mlflow-tracing`, since 3.6) covers Vercel AI SDK and Mastra ([blog](https://mlflow.org/blog/typescript-enhancement)).
- **Prompts and judges:** Prompt registry; `make_judge()` + `align()` with MemAlign as default (≥3.14), SIMBA or GEPA ([docs](https://mlflow.org/docs/latest/genai/eval-monitor/scorers/llm-judge/alignment/)). This is the strongest OSS judge-alignment tooling.
- **Gap:** The TS side is tracing only; evals are in Python.

### Other notable 2026 tools
- **Apple Evaluations framework** (Xcode 27 / macOS 27): datasets, `ModelJudgeEvaluator`, `ToolCallEvaluator` and Swift Testing `EvaluationTrait`. It "works with any model available through Foundation Models, including on-device" ([docs](https://developer.apple.com/tutorials/data/documentation/evaluations.md)).
- **`fm` CLI and Python SDK** (`fm` pre-installed on macOS 27; `pip install apple_fm_sdk`) ([WWDC26 session 334](https://developer.apple.com/videos/play/wwdc2026/334/)). Inference runs one request at a time ([SDK eval docs](https://apple.github.io/python-apple-fm-sdk/evaluation.html)).
- **LangWatch:** Amsterdam, NL ([tech.eu 2025-02-25](https://tech.eu/2025/02/25/dutch-langwatch-raises-1m-for-llm-optimisation/)). Apache-2.0 core plus `enterprise/`; TS and Python; simulations, evals, prompt management ([repo](https://github.com/langwatch/langwatch)). 5.1k stars, the strongest EU-origin alternative to Langfuse **(inference)**.
- **Latitude:** Barcelona, ES ([Catalonia hub](https://startupshub.catalonia.com/startup/barcelona/latitude/5916)). MIT; repositioned as "self-healing agents" ([README](https://raw.githubusercontent.com/latitude-dev/latitude-llm/development/README.md)).
- **Inspect AI** (UK AISI, MIT, Python): a research-grade eval harness, not a platform.

## Can they evaluate a model that runs only on the Mac?

**Yes. All you need is the "bring your own task" pattern.** The platform never calls the model. Your harness calls Apple Foundation Models locally and uploads inputs, outputs and scores:

- **Langfuse:** The experiment runner (TS/Python) runs `task(item)` locally against hosted or local datasets and stores runs ([docs](https://langfuse.com/docs/evaluation/experiments/experiments-via-sdk)). A TS task could spawn `fm respond` or Kan-do's Swift bridge; a Python task could use `apple_fm_sdk` **(inference)**.
- **promptfoo:** The `exec:` provider takes the rendered prompt as its first argument ([docs](https://www.promptfoo.dev/docs/providers/custom-script/)). A 5-line wrapper script that calls `fm respond "$1"` (or the bridge) avoids passing promptfoo's extra JSON arguments to `fm` **(inference)**. Nothing leaves the Mac except the judge-model call.
- **Phoenix** (`runExperiment` task), **Opik** (`evaluate` task), **Braintrust** (`Eval` task), **Logfire/pydantic-evals** (`dataset.evaluate(task)`): all of these take a task function you provide, per the docs linked above.
- **Mastra:** Experiments target Mastra agents and workflows, so you would need a custom model wrapper around AFM **(inference; weaker fit)**.
- **Apple's own Evaluations framework** is the native option. It reports through Swift Testing and so runs in `xcodebuild test`.

Caveats **(inference)**:
- (a) GitHub-hosted macOS runners are unlikely to have Apple Intelligence enabled. Plan for on-device evals to run locally or on a self-hosted Mac runner, while CI checks only deterministic assertions or cached outputs.
- (b) Set concurrency to 1, because inference is serial ([Apple](https://apple.github.io/python-apple-fm-sdk/evaluation.html)).
- (c) Move the Swift-hardcoded "Unterteilen" prompt into a resource file that both the app and the harness read. Otherwise the harness evaluates a copy.
- (d) Use synthetic or consented task texts as datasets, never real user tasks.

## Fit for Kan-do: top 3

1. **Langfuse (self-hosted via Docker Compose on the Mac, or the free EU Hobby cloud)**
   - **For it:** It is the industry-standard all-in-one tool: prompts with labels, traces, datasets, experiments, LLM-as-judge with human-label calibration, and annotation queues, all MIT. It has a TS SDK and Mastra and Vercel AI SDK integrations. It has a Radar Trial placement and the most stars.
   - **Privacy:** A local Compose stack keeps task text on the Mac, while the EU cloud plus the `mask` hook covers later server-side features.
   - **Risks:** A heavy 4-service stack (fine for local practice, not for a solo production deployment), and US ownership by ClickHouse since Jan 2026 with an MIT core pledge. Edge-runtime (Cloudflare Workers) tracing is not verified: check `exportMode: "immediate"` before wiring the Nitro routes **(inference)**.
2. **promptfoo as the CI gate**
   - **For it:** Declarative YAML evals next to the code, the `exec:` provider for the on-device model, and a GitHub Action for before/after PR comments. It needs no server and is MIT. It sits in Thoughtworks Trial (Nov 2026).
   - **Practice value:** It covers the "evals in CI" and red-teaming part of the industry workflow that Langfuse does not.
   - **Risks:** OpenAI ownership (MIT today, so it can be forked) and telemetry, which should be turned off.
3. **Arize Phoenix as the lighter alternative to #1** (or Opik if an OSI licence matters more than easy setup)
   - **For it:** One container on SQLite. It has OTel/OpenInference tracing, TS `runExperiment`, prompt versions and tags, and a playground, so it covers most of the Langfuse workflow at a fraction of the setup.
   - **Against it:** The ELv2 licence (not OSI, but fine for personal self-hosting), Dynatrace ownership (Oct 2026), and annotation queues only in AX. Opik is Apache-2.0 with judge alignment and annotation queues, but it needs 5 infrastructure services and its cloud is US-only.

Not recommended for Kan-do: Helicone (maintenance mode), Agenta (pivot), LangSmith and Braintrust (closed; self-hosting is Enterprise only; LangSmith is fine on the EU cloud if closed-source is acceptable). Haystack and Giskard are Python-centric. Logfire is a good option, but it is closed source and UK-based. Pair any of the three with **Apple's Evaluations framework / `fm` CLI** as the on-device task runner. Apple's guidance to "verify the judging model's assessment aligns with human judgment" ([Apple](https://developer.apple.com/tutorials/data/documentation/foundationmodels/evaluating-prompts-to-measure-performance-and-improve-model-responses.md)) maps directly onto Langfuse's annotation queues and score analytics.
