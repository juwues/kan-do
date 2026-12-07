# AI orchestration frameworks for Kan-do (research as of 2026-12-07)

GitHub numbers come from the GitHub API, npm and PyPI downloads from `api.npmjs.org` and `pypistats.org`, all fetched 2026-12-07. Lines marked *Inference* are my judgement, not a sourced fact.

## Summary

1. **TypeScript side:** the Vercel AI SDK (v7.1, Apache-2.0) is the de facto base layer. `ai` has 49.6M weekly npm downloads (all majors), and Mastra and Cloudflare's Agents SDK are both built on it. It runs on Workers, has an official Mistral provider and has OTel telemetry, but no evals and no prompt management.
2. **Mastra** (1.0 Jan 2026, v1.87, Apache-2.0 except `ee/`) is the most complete TS framework: workflows, scorers/evals, datasets, a versioned prompt editor, a Langfuse exporter and a Cloudflare deployer. Its weight is a server, storage and Studio. Thoughtworks has it in Assess (Apr 2026).
3. **LangChain/LangGraph** (1.x since Oct 2025, MIT) has the strongest job-market and survey signal: 30% use LangChain for orchestration in SO 2026, and it tops job-posting counts. Thoughtworks moved LangGraph from Adopt to Trial. LangSmith is proprietary SaaS; self-hosting is Enterprise-only.
4. **Pydantic AI** (v2 stable Jun 2026, v2.79, MIT, London-based company) gets the warmest Thoughtworks praise and has the best eval library (`pydantic-evals`). It is Python only.
5. **Haystack** (deepset, Berlin) is the only EU-origin option. v3.0 shipped Jul 2026, Apache-2.0. It is Python only, RAG- and enterprise-oriented, and too heavy for Kan-do.
6. **LlamaIndex.TS was archived on 2026-04-30.** Avoid it on the TS side.
7. **Apple FM:** no orchestration framework has a first-class Apple Foundation Models provider for Node, Workers or Tauri. The only AI SDK provider is React Native (`@react-native-ai/apple`).
8. **Apple's own tooling is now the strongest on-device eval path:** the official `apple-fm-sdk` Python package (beta) is pitched for evaluating FM features, and Xcode 27 adds an Evaluations framework. With macOS 27, FoundationModels itself becomes multi-provider (MLX, PCC, Core AI; Claude/Gemini "coming soon").
9. **Observability shifts in 2026:** ClickHouse bought Langfuse (Jan 2026; still MIT, self-hostable). OpenAI bought Promptfoo (Mar 2026; MIT, model-agnostic).
10. **Recommendation** (*Inference*): AI SDK as the core, plus an eval loop (Langfuse or a small script, optionally `pydantic-evals` + `apple-fm-sdk` offline). Move to Mastra only when a second or third AI feature needs workflows, memory or tools. Learn LangGraph separately if the job market is the goal.

## Comparison table

| Framework | Company / HQ | Licence | Lang | Latest (date) | Stars / contrib. | Runs on CF Workers | Tauri desktop | Evals built in | Tracing | Apple FM path | Weight for 1 feature |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Vercel AI SDK | Vercel, US | Apache-2.0 | TS | ai@7.1.1 (2026-12-04) | 28.4k / 790 | Yes | Yes, isomorphic (*Inference*) | No | OTel (`@ai-sdk/otel`) | Custom provider (spec V4), or an OpenAI-compatible local server | Light |
| Mastra | Kepler Software (Mastra), SF, US | Apache-2.0 + `ee/` | TS | @mastra/core 1.87.0 (2026-12-03) | 30.1k / 703 | Yes (deployer, external storage) | Server/sidecar only (*Inference*) | Yes (scorers, datasets, experiments) | Own + Langfuse/OTel exporters | Via AI SDK providers | Medium |
| LangChain + LangGraph (JS) | LangChain Inc., SF, US | MIT | TS + Py | langchain 1.6.10 / @langchain/langgraph 1.7.7 | 18.4k + 3.4k | Yes (`nodejs_compat`) | Possible (*Inference*) | Via LangSmith (SaaS) | LangSmith; Langfuse callback | None found | Medium–heavy |
| LangChain + LangGraph (Py) | same | MIT | Py | langchain-core 1.9.2 / langgraph 1.2.25 | 150k + 46k | n/a | n/a | LangSmith, openevals | LangSmith, OTel | None found | Medium–heavy |
| Pydantic AI | Pydantic, London, UK (US Inc.) | MIT | Py | v2.79.0 (2026-12-04) | 21.6k / 668 | Unclear (Pyodide) | Offline tooling | Yes (`pydantic-evals`) | OTel / Logfire | OpenAI-compatible local server or LiteLLM provider | Light (Py) |
| Haystack | deepset, Berlin, DE (EU) | Apache-2.0 | Py | v3.5.0 (2026-11-10) | 27.2k / 615 | No (*Inference*) | Offline tooling | Yes (evaluators, Ragas, DeepEval) | Tracing, Langfuse connector | None found | Heavy |
| OpenAI Agents SDK | OpenAI, US | MIT | Py + TS | py 0.26.2 / js 0.23.1 | 31.1k / 4.1k (js) | Experimental | (*Inference*) possible | No (Promptfoo separate) | Built-in OpenAI tracing | via AI SDK adapter | Light–medium |
| Google ADK | Google, US | Apache-2.0 | Py, TS, Go, Java | py 2.16.0 / js 2.5.0 | 22.6k / 1.5k (js) | Not documented | Browser bundle exists | Yes (eval CLI) | OTel | None found | Medium |
| LlamaIndex | LlamaIndex Inc., US | MIT | Py (TS archived) | py 0.14.26 | 53.2k | TS archived | – | Py evaluators | OTel/OpenInference | None | Heavy (RAG) |
| DSPy | Stanford NLP / Databricks, US | MIT | Py (TS port: Ax) | 3.5.0 (2026-11-10) | 39.4k / 485 | n/a | Offline | Metrics + optimizers | MLflow | Via LiteLLM | Medium (concept) |
| BAML | Boundary, Seattle, US (YC W23) | Apache-2.0 | DSL → TS/Py/… | 0.226.3 (npm) | 9.7k / 116 | Doubtful (native binary) | Native addon in Node | Test blocks in .baml | Boundary Studio | OpenAI-compatible client | Light, new toolchain |
| TanStack AI (new) | TanStack, US (*Inference*) | MIT | TS | 1.0 (Oct 2026) | 3.4k | Likely (*Inference*) | Likely | No | Telemetry hooks | Ollama adapter | Light |

## Framework sections

### Vercel AI SDK
- **Owner and licence:** Vercel Inc. (US), Apache-2.0 ([LICENSE](https://github.com/vercel/ai/blob/main/LICENSE)).
- **Release:** AI SDK 7 shipped 2026-06-25: tool approvals, durable `WorkflowAgent`, telemetry redesign with `registerTelemetry()` and an optional `@ai-sdk/otel` following the GenAI semantic conventions, and listed integrations for Langfuse, LangSmith, Braintrust, Sentry and others ([Vercel blog](https://vercel.com/blog/ai-sdk-7)). The 7.1 post set a fixed cadence of monthly minors and one major per year ([7.1](https://vercel.com/blog/ai-sdk-7-1)).
- **Adoption:** Vercel claims 16M+ weekly downloads at the 7.0 launch. The npm API shows 49.6M for `ai` in the week of 2026-11-30, across all majors.
- **Providers:** the official `@ai-sdk/mistral` has 3.0M weekly downloads. Anthropic and OpenAI are official; Ollama comes through community providers ([ai-sdk.dev Ollama](https://ai-sdk.dev/providers/community-providers/ollama)).
- **Apple FM:** only `@react-native-ai/apple` exists, for iOS/RN ([docs](https://ai-sdk.dev/providers/community-providers/react-native-apple)); an npm search on 2026-12-07 found no Node/macOS provider. Writing your own provider is documented against Language Model Spec V4 ([custom providers](https://ai-sdk.dev/providers/community-providers/custom-providers)).
  - *Inference:* Kan-do could wrap its existing Swift bridge behind a custom `LanguageModelV4` that calls Tauri `invoke`. All features would then share one call shape, whether the model is Apple FM, Mistral or Ollama.
- **Cloudflare:** Cloudflare's Agents SDK builds on it. Its new `createAI` returns a full ProviderV4 and needs `ai@^7`; `workers-ai-provider` is deprecated ([CF changelog 2026-10-21](https://developers.cloudflare.com/changelog/post/2026-10-21-createai/), [CF docs](https://developers.cloudflare.com/agents/models/ai-sdk/)).
- **Gaps:** no evals and no prompt registry. You add Langfuse, Promptfoo or your own script.
- **Career:** the TS-world default. The skill transfers to Mastra, Cloudflare Agents and Nuxt/Next stacks.

### Mastra
- **Company:** Kepler Software Inc. (San Francisco). $13M seed in Oct 2025 (YC, Gradient), then a $22M Series A led by Spark Capital on 2026-04-09, $35M in total ([Mastra blog](https://mastra.ai/blog/series-a)).
- **Licence:** Apache-2.0, except directories named `ee/` (auth, agent-builder, editor EE parts), which carry a separate licence ([LICENSE.md](https://github.com/mastra-ai/mastra/blob/main/LICENSE.md)).
- **Maturity:** 1.0 went stable in Jan 2026 ([announcement](https://mastra.ai/blog/announcing-mastra-1)). Now @mastra/core 1.87.0 with 3.87M weekly npm downloads, and a near-daily release cadence.
- **Thoughtworks Radar:** Assess, Vol. 34, April 2026: "worth evaluating for teams already invested in the TypeScript ecosystem" ([Radar](https://www.thoughtworks.com/radar/languages-and-frameworks/mastra)). It does not appear in Vol. 35.
- **Evals:** scorers (built-in, quick checks and `createScorer`), versioned datasets and experiments; results are stored in a `mastra_scorers` table ([evals docs](https://mastra.ai/docs/evals/overview)).
- **Prompt management:** the Agent Editor (Apr 2026, Studio ≥1.24) versions agents and "prompt blocks" with draft, publish and rollback. Code-backed overrides live in git ([editor versioning](https://mastra.ai/reference/editor/versioning), [blog](https://mastra.ai/blog/announcing-agent-editor)).
- **Tracing:** own tracing, plus a `@mastra/langfuse` exporter with prompt linking ([docs](https://mastra.ai/docs/observability/tracing/exporters/langfuse)).
- **Models:** uses AI SDK models (full AI SDK v6 support at 1.0). Mistral, Ollama and the rest come through AI SDK providers. No Apple FM provider was found.
- **Cloudflare:** `@mastra/deployer-cloudflare` generates the `wrangler.jsonc`. Storage, including observability storage, must be external, e.g. a remote LibSQL ([docs](https://mastra.ai/docs/deployment/cloud-providers/cloudflare-deployer)).
- **Tauri** (*Inference*): Mastra is a Node server, so on desktop it would run as a sidecar or stay in the Worker.
- **Overkill risk:** medium. You take on a server, a DB and Studio for one structured call. It becomes worthwhile once several features, tools or memory exist.

### LangChain + LangGraph (JS and Python)
- **Company:** LangChain Inc. (San Francisco). Series B Oct 2025: $125M at $1.25B. A reported Series C in Nov 2026: $300M at $3B, led by CapitalG ([Fortune 2025](https://fortune.com/2025/10/20/exclusive-early-ai-darling-langchain-is-now-a-unicorn-with-a-fresh-125-million-in-funding/), [report](https://letsdatascience.com/news/langchain-reportedly-raises-300m-at-3b-valuation-fbf16641); the $3B figure traces to a WSJ report).
- **Licence:** MIT.
- **Versions:** 1.0 for both libraries on 2025-10-22, with `createAgent` plus middleware and no breaking changes until 2.0 ([LangChain blog](https://blog.langchain.com/langchain-langgraph-1dot0), [JS v1 notes](https://docs.langchain.com/oss/javascript/releases/langchain-v1)). Releases are weekly.
- **Downloads:** PyPI last month: langchain 157M, langgraph 60M. npm weekly: @langchain/core 9.3M, @langchain/langgraph 5.6M.
- **Thoughtworks Radar:** LangGraph moved out of Adopt to Trial in Vol. 34. "we no longer see it as the default choice"; Pydantic AI is named as a leaner alternative ([Radar](https://www.thoughtworks.com/radar/languages-and-frameworks/langgraph)). Vol. 35 (Nov 2026) puts LangChain's **Deep Agents** in Trial ([PDF](https://www.thoughtworks.com/content/dam/thoughtworks/documents/radar/2026/11/tr_technology_radar_vol_35_en.pdf)).
- **Survey and jobs:**
  - SO Developer Survey 2026: LangChain 30% and OpenAI Agents SDK 24% among respondents using orchestration tools ([survey](https://survey.stackoverflow.co/2026/ai)).
  - Job-posting analyses (blog-grade, mixed methods) rank LangChain/LangGraph first:
    - 534 US agentic-AI listings, Apr 2026: LangChain 34.3%, LangGraph 22.1% ([standout.work](https://standout.work/blog/langchain-engineers-2026)).
    - 1,000+ "AI Engineer" postings in Berlin, Amsterdam, London, LA and NY, Mar 2026: LangChain 18.8%, LangGraph 8.0%, LlamaIndex 5.8% ([AI Shipping](https://aishippingblog.com/p/what-1000-job-descriptions-reveal)).
    - Neither analysis reports Pydantic AI, Mastra or the AI SDK.
- **Cloudflare:** JS runs on Workers with `nodejs_compat`. LangChain's own guide deploys a `createDeepAgent` on Workers with a Durable Object; the in-memory checkpointer is not durable ([docs](https://docs.langchain.com/langsmith/deploy-cloudflare-workers.md)).
- **Providers:** Mistral, Anthropic, OpenAI and Ollama packages exist. No Apple FM provider was found.
- **Evals and tracing:** go through LangSmith, which is proprietary. Free Developer tier with 5k traces/month; Plus at $39/seat; self-hosting is Enterprise only ([pricing](https://www.langchain.com/pricing)). Langfuse also integrates.
- **Overkill risk** (*Inference*): medium to heavy. The abstraction layers add little for one structured call. The learning value lies in LangGraph's state graphs and checkpoints.

### Pydantic AI
- **Company:** Pydantic Services Inc. (US-incorporated), founder Samuel Colvin based in London, UK ([TechCrunch 2023](https://techcrunch.com/?p=2484364); the UK entity is Pydantic Services UK Ltd). Sequoia-led $12.5M Series A in Oct 2024 ([TechCrunch](https://techcrunch.com/2024/10/01/sequoia-backs-pydantic-to-expand-beyond-its-open-source-data-validation-framework)).
- **Location caveat:** the UK is not in the EU.
- **Licence:** MIT.
- **Versions:** v2 went stable on 2026-06-23 ([version policy](https://pydantic.dev/docs/ai/project/version-policy/)). Now v2.79.0, with 6.5M PyPI downloads last month.
- **Thoughtworks Radar Vol. 34:** recommended for structured output, "a stable abstraction across providers with validation and automatic retries". It is cited as the leaner alternative to LangGraph ([PDF](https://www.thoughtworks.com/content/dam/thoughtworks/documents/radar/2026/04/tr_technology_radar_vol_34_en.pdf)).
- **Providers:** native Mistral, Anthropic, OpenAI, Ollama and vLLM, plus any OpenAI-compatible endpoint ([models](https://pydantic.dev/docs/ai/models/overview/)).
- **Evals:** `pydantic-evals` provides Dataset/Case, `LLMJudge` and span-based evaluators. It traces via OTel to any backend ([evals](https://pydantic.dev/docs/ai/evals/getting-started/quick-start/)). Logfire is the commercial OTel backend; its TS SDK also has an evals module ([Logfire TS evals](https://pydantic.dev/docs/logfire/typescript-sdk/evals/)).
- **Workers:** Cloudflare Python Workers run Pydantic, but I found no stated support for Pydantic AI on Workers ([CF Python](https://developers.cloudflare.com/workers/languages/python/)).
- **Apple FM:** no native provider. Routes exist through local OpenAI-compatible servers (apfel, macafm, olleh: [Better Stack](https://betterstack.com/community/guides/ai/apfel-device-llm/), [olleh](https://github.com/mattt/olleh)) or `litellm-apple-foundation-models` ([PyPI](https://pypi.org/project/litellm-apple-foundation-models/)).
- **Fit:** strong for an offline Python eval side, next to Apple's own `apple-fm-sdk` (see below).

### Haystack (deepset)
- **Company:** deepset GmbH, Berlin, Germany. **This is the only EU-origin framework here.** Founded 2018; last round was a $30M Series B in Aug 2023 led by Balderton ([Wikipedia](https://en.wikipedia.org/wiki/Deepset)).
- **Customers and partnerships:** users include the European Commission, Airbus and Lufthansa (same source). 2026 news: a Celonis sovereign-AI partnership and the Haystack Enterprise Platform on STACKIT ([Celonis](https://www.celonis.com/news/press/made-in-germany-celonis-and-deepset-build-sovereign-ai-platform-for-mission-critical-operations)).
- **Licence:** Apache-2.0.
- **Haystack 3.0 (2026-07-20):** agents at the centre (hooks, skills, dynamic tools), Pipeline and AsyncPipeline merged, 30 components moved to integration packages, mock generators for tests ([blog](https://haystack.deepset.ai/blog/haystack-3-release)). Now v3.5.0, with 0.72M PyPI downloads per month.
- **Integrations:** evaluators (`LLMEvaluator`, Faithfulness, Ragas, DeepEval) ([docs](https://docs.haystack.deepset.ai/docs/model-based-evaluation)), Langfuse connector ([integration](https://haystack.deepset.ai/integrations/langfuse/)), and Mistral and Ollama integrations ([core integrations](https://github.com/deepset-ai/haystack-core-integrations)).
- **Gaps:** no TypeScript, and no Apple FM provider.
- **Fit** (*Inference*): RAG and pipeline heavy, Python only. Overkill for "split a task" and absent from the TS runtime. Its career value is EU enterprise / sovereign AI.

### OpenAI Agents SDK
- **Basics:** OpenAI (US), MIT. Python 0.26.2 (31k stars, 19.7M PyPI downloads per month), JS 0.23.1 (2.4M weekly npm downloads). Still pre-1.0.
- **Cloudflare:** "limited/experimental" support. It needs `nodejs_compat`, traces must be flushed manually, and tracing can be inaccurate ([troubleshooting](https://openai.github.io/openai-agents-js/guides/troubleshooting)).
- **Providers:** non-OpenAI models via the AI SDK adapter.
- **Evals:** OpenAI's evals story now includes Promptfoo, acquired in Mar 2026; it stays MIT and model-agnostic ([OpenAI](https://openai.com/blog/openai-to-acquire-promptfoo), Radar Vol. 35 Trial).
- **Fit:** biased towards OpenAI. Weak on EU and privacy preference.

### Google ADK
- **Basics:** Google (US), Apache-2.0. Python 2.16.0 (11.3M PyPI per month); TS 2.5.0 (0.54M weekly npm) ships Node and browser bundles ([adk-js](https://github.com/google/adk-js)).
- **Thoughtworks Radar:** Trial in Vol. 34: "remains pre-GA in parts… upgrade friction".
- **Fit:** Gemini/Vertex-first. Not documented for Workers. Low fit.

### LlamaIndex
- **TS:** LlamaIndex.TS was archived on 2026-04-30 and marked deprecated ([repo](https://github.com/run-llama/LlamaIndexTS)).
- **Python:** 53k stars, 1.65M PyPI per month, RAG-centric. The company is pivoting to LlamaCloud and document parsing.
- **Fit:** avoid for Kan-do.

### DSPy
- **Basics:** Stanford NLP origin, with the core team now at Databricks (US) ([Databricks](https://www.databricks.com/blog/dspy-databricks)). MIT. 3.5.0 released 2026-11-10; 39k stars; 7.1M PyPI per month.
- **3.0 additions:** GEPA/SIMBA optimizers and MLflow integration ([3.0.0 notes](https://newreleases.io/project/github/stanfordnlp/dspy/release/3.0.0)).
- **TS port:** Ax (`@ax-llm/ax`, Apache-2.0, 3k stars, 75k weekly npm downloads) ports the idea, GEPA included ([ax](https://github.com/ax-llm/ax)).
- **Fit** (*Inference*): a later-stage tool for automatic prompt optimisation against a metric once an eval set exists. It is not an orchestration base.

### BAML
- **Basics:** Boundary (Seattle, YC W23) ([YC](https://www.ycombinator.com/companies/boundary)). Apache-2.0. Prompts are written as typed functions in `.baml` files, with clients generated for TS, Python and others ([TS install](https://docs.boundaryml.com/guide/installation-language/typescript)).
- **Strengths:** schema-aligned parsing for structured output, and the prompt sits in a versionable file.
- **Workers:** the native runtime makes Workers doubtful ([crate note](https://docs.rs/crate/baml/0.221.0/source/src/platform.rs)).
- **Signals:** 0.5M weekly npm; pre-1.0.
- **Fit** (*Inference*): good learning value for "prompts as code", but a new DSL and toolchain for a small project.

### Notable 2026 newcomers and shifts
- **TanStack AI 1.0** (Oct 2026): 76 packages; provider-agnostic, typed and streaming structured output; Ollama adapter ([blog](https://tanstack.com/blog/tanstack-ai-1-0)). 5.0M weekly npm downloads.
- **Cloudflare Agents SDK** (`agents`, 3.8M weekly): Durable-Object agents on top of the AI SDK ([docs](https://developers.cloudflare.com/agents/)).
- **Apple FoundationModels on macOS 27:** a `LanguageModel` protocol for MLX, PCC and Core AI models, with Anthropic and Google "coming soon" ([WWDC26-339](https://developer.apple.com/videos/play/wwdc2026/339/)).
  - Apple also ships an `fm` CLI, the **Python `apple-fm-sdk` (beta)** for eval pipelines, and an **Xcode 27 Evaluations framework** ([WWDC26-334](https://developer.apple.com/videos/play/wwdc2026/334/), [SDK docs](https://apple.github.io/python-apple-fm-sdk), Radar Vol. 35 "Apple Core AI" Assess).
- **Langfuse:** acquired by ClickHouse on 2026-01-16; still MIT and self-hostable ([Langfuse](https://langfuse.com/blog/joining-clickhouse)). Thoughtworks has it in Trial (Vol. 34).

## Fit for Kan-do: ranking

1. **Vercel AI SDK, plus an eval/trace layer.** Best fit today.
   - It runs everywhere Kan-do runs: Workers, the Nuxt webview, Node scripts (*Inference* for Tauri).
   - It has an official Mistral provider (EU preference), Ollama via the community, and a documented path to wrap the Swift Apple FM bridge as a custom provider.
   - OTel telemetry goes straight to self-hosted Langfuse.
   - Smallest weight, and it is the substrate Mastra and Cloudflare Agents build on, so nothing learned is wasted.
   - Gap: evals and prompt versioning are DIY (prompts in git, a JSONL test set, a script or Promptfoo).
2. **Mastra, when AI features multiply.** The "real framework" experience in TypeScript: scorers, datasets, a versioned prompt editor, Studio, Langfuse export, a Workers deployer.
   - Because it sits on the AI SDK, step 1 converts cleanly.
   - Costs: external storage, a server-centric design (not inside the Tauri webview) and US VC ownership, partly `ee/`-licensed.
   - Thoughtworks Assess only. Choose it for learning value and once there are 2–3 features with tools or memory.
3. **Pydantic AI + `pydantic-evals` as an offline Python eval bench.** Not for runtime: the runtime stays TS.
   - Pairs naturally with Apple's official `apple-fm-sdk`, which is built for evaluating FM features in Python, and with Mistral or Ollama as comparison or judge models.
   - Best-in-class eval ergonomics and strong Thoughtworks endorsement. UK origin (non-EU).
   - Cost: a second toolchain (uv/Python).
   - Alternative for Swift-only evals: Xcode 27 Evaluations.
4. **LangChain/LangGraph JS.** Highest career transferability (surveys, job postings, $3B company), and it runs on Workers.
   - For Kan-do's size it adds abstraction without benefit, and its natural eval/trace tool, LangSmith, is proprietary SaaS.
   - Thoughtworks no longer sees it as the default. Learn it on a side project if job-market signalling matters most.
5. **Haystack.** EU origin and strong in EU enterprise / sovereign-AI settings, but Python only, RAG-oriented and heavy. Not a fit for Kan-do's runtime.
6. **Specialist add-ons for later:** DSPy or Ax for prompt optimisation once an eval set exists, BAML for prompts-as-code, TanStack AI as a lighter AI SDK alternative.
7. **Not recommended:**
   - OpenAI Agents SDK and Google ADK: vendor-centric, with weak Workers support.
   - LlamaIndex: TS archived, RAG focus.

**Inference: the general Kan-do-specific point.** For the on-device feature, framework choice matters less than (a) moving the prompt out of hardcoded Swift into a versioned file that both Swift and an eval harness read, and (b) building a small labelled eval set. Apple's `apple-fm-sdk` or Xcode Evaluations can run that set against Apple FM, and the AI SDK (or Pydantic AI) can run it against Mistral or Ollama.
