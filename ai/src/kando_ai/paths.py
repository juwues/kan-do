"""Where the bench's files live, from the repo root (the bench runs from any working directory)."""

from pathlib import Path

AI_DIR = Path(__file__).resolve().parents[2]
REPO_ROOT = AI_DIR.parent

PROMPT_FILE = AI_DIR / 'prompts' / 'subtask-split.json'
DATASET_FILE = AI_DIR / 'datasets' / 'subtask_split.yaml'
RESULTS_DIR = AI_DIR / 'results'
SUMMARY_FILE = RESULTS_DIR / 'subtask-split.summary.json'
LANGFUSE_ENV_FILE = AI_DIR / 'langfuse' / '.env'
CARGO_MANIFEST = REPO_ROOT / 'src-tauri' / 'Cargo.toml'


def repo_relative(path: Path) -> str:
    resolved = path.resolve()
    return resolved.relative_to(REPO_ROOT).as_posix() if resolved.is_relative_to(REPO_ROOT) else str(resolved)
