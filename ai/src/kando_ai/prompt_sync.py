"""`ai:prompt:push` / `ai:prompt:pull` (#1106): git's prompt file and Langfuse's prompt registry.

Git is the source of truth for what ships; Langfuse is the workbench. One Langfuse text prompt `subtask-split` holds
the file's exact text (so a pull writes back byte for byte) and its parsed JSON as `config` (readable in the UI).
The app never fetches prompts at runtime.
"""

from __future__ import annotations

import subprocess
from pathlib import Path

from langfuse import Langfuse
from langfuse.api import NotFoundError

from .langfuse_sync import PRODUCTION_LABEL, PROMPT_NAME
from .paths import PROMPT_FILE, REPO_ROOT
from .prompt import parse_prompt


def _git_commit() -> str:
    result = subprocess.run(
        ['git', 'rev-parse', '--short', 'HEAD'], cwd=REPO_ROOT, capture_output=True, text=True, check=False
    )
    return result.stdout.strip() or 'unknown'


def _latest(client: Langfuse):
    try:
        return client.get_prompt(PROMPT_NAME, label='latest', cache_ttl_seconds=0)
    except NotFoundError:
        return None


def push(client: Langfuse, path: Path = PROMPT_FILE) -> str:
    """Uploads the file as the `production` version; an unchanged file only moves the label. Returns what it did."""
    text = path.read_text(encoding='utf-8')
    prompt = parse_prompt(text)
    latest = _latest(client)
    if latest is not None and latest.prompt == text:
        client.update_prompt(name=PROMPT_NAME, version=latest.version, new_labels=[PRODUCTION_LABEL])
        return f'unchanged: Langfuse version {latest.version} (prompt v{prompt.version}) is labelled {PRODUCTION_LABEL}'
    created = client.create_prompt(
        name=PROMPT_NAME,
        prompt=text,
        type='text',
        labels=[PRODUCTION_LABEL],
        tags=[f'v{prompt.version}'],
        config=prompt.model_dump(),
        commit_message=f'git {_git_commit()} · prompt v{prompt.version}',
    )
    return f'pushed: Langfuse version {created.version} (prompt v{prompt.version}), labelled {PRODUCTION_LABEL}'


def pull(client: Langfuse, version: int, path: Path = PROMPT_FILE) -> str:
    """Writes Langfuse version `version` into the file; refuses text that is not a valid prompt file."""
    try:
        fetched = client.get_prompt(PROMPT_NAME, version=version, cache_ttl_seconds=0)
    except NotFoundError as error:
        raise ValueError(f'Langfuse has no version {version} of prompt {PROMPT_NAME!r}') from error
    text = fetched.prompt if isinstance(fetched.prompt, str) else ''
    try:
        prompt = parse_prompt(text)
    except Exception as error:
        raise ValueError(f'Langfuse version {version} is not a valid prompt file: {error}') from error
    if not text.endswith('\n'):
        text += '\n'
    path.write_text(text, encoding='utf-8')
    return (
        f'wrote Langfuse version {version} (prompt v{prompt.version}) to {path.name}; '
        'run `npm run ai:eval` and commit the file with its summary'
    )
