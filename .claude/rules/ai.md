---
paths:
  - "ai/**"
  - "src-tauri/swift/**"
  - "src-tauri/examples/ai_eval.rs"
---
# AI prompts and the eval bench

How it all works and every command: `docs/ai/README.md`; why: ADR 024 (bench), ADR 023 (Swift bridge).

- **A prompt change goes through the file and an eval run.** Edit `ai/prompts/subtask-split.json` (bump `version`), never prompt text in Swift. Then `npm run ai:eval` on the Mac and commit `ai/results/subtask-split.summary.json` with it: `tests/config/ai-prompt-summary.test.ts` fails CI when the summary's hash is not the file's. A partial run (`--cases`) or a run without on-device writes no summary.
- **Synthetic data only.** Every case in `ai/datasets/` is invented (the repo is public); never copy a real task from a board, a screenshot, a bug report or the user's data. Nothing real goes to a cloud model: the baseline's second model is local (LM Studio) by default, and with the Mistral API it sends only the committed, unchanged dataset file.
- **Local Langfuse only** (`ai/langfuse/`); never Langfuse Cloud, never commit `ai/langfuse/.env`. The second model is one setting (`KANDO_AI_MODEL` / `--model`, `lmstudio:`, `ollama:` or `mistral:<model>`; `ai/src/kando_ai/second_model.py`); a Mistral API key lives in the Keychain only (service `kan-do-ai-eval`, account `mistral`).
- **The runner's JSONL fields are a contract** between `src-tauri/examples/ai_eval.rs` and `ai/src/kando_ai/on_device.py`: rename none without changing both and the README table.
- **Tests never call a real model**: Pydantic AI's `FunctionModel` / `TestModel` in `ai/tests/`; `uv run pytest` and `uv run ruff check .` in `ai/` (CI: `.github/workflows/ai.yml`, only when `ai/**` changes). The app's build and `ci.yml` never need Python.
- The clean-up and request rules in `ai/src/kando_ai/cleaning.py` and `prompt.py` are ports of `src-tauri/src/apple_intelligence.rs`; change both together.
