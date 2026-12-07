"""The "Unterteilen" prompt file (`ai/prompts/subtask-split.json`, #1104) and the request rules the app applies to it.

The request rules are ports of `src-tauri/src/apple_intelligence.rs` (`request_locale`, `request_text`, the cuts), so
the baseline model sees what the on-device model sees.
"""

from __future__ import annotations

import hashlib
import json
from pathlib import Path

from pydantic import BaseModel

from .paths import PROMPT_FILE

MAX_TITLE_CHARS = 300
MAX_NOTE_CHARS = 1000


class Labels(BaseModel):
    title: str
    note: str


class StepsSpec(BaseModel):
    description: str
    min: int
    max: int


class LocalePrompt(BaseModel):
    instructions: str
    labels: Labels
    steps: StepsSpec


class PromptFile(BaseModel):
    version: str
    default_locale: str
    locales: dict[str, LocalePrompt]

    def for_locale(self, locale: str) -> LocalePrompt:
        return self.locales[request_locale(locale)]


def prompt_hash(raw: bytes) -> str:
    """SHA-256 of the file's raw bytes: the guard (`tests/config/ai-prompt-summary.test.ts`) hashes the same bytes."""
    return hashlib.sha256(raw).hexdigest()


def parse_prompt(text: str) -> PromptFile:
    return PromptFile.model_validate(json.loads(text))


def load_prompt(path: Path = PROMPT_FILE) -> tuple[PromptFile, str]:
    """The parsed prompt and its hash."""
    raw = path.read_bytes()
    return parse_prompt(raw.decode('utf-8')), prompt_hash(raw)


def request_locale(locale: str | None) -> str:
    """`en` for an English app, else German (the app's default), like the app."""
    if locale and locale.lower().startswith('en'):
        return 'en'
    return 'de'


class InvalidRequest(ValueError):
    """The app answers `invalid-request` for this input (empty title or a NUL)."""


def request_text(title: str, note: str | None) -> tuple[str, str]:
    """The title and note the request sends: trimmed and cut like the app."""
    cut_title = title.strip()[:MAX_TITLE_CHARS]
    cut_note = (note or '').strip()[:MAX_NOTE_CHARS]
    if not cut_title or '\0' in cut_title or '\0' in cut_note:
        raise InvalidRequest
    return cut_title, cut_note


def request_message(prompt: LocalePrompt, title: str, note: str) -> str:
    """The user message, assembled like `AppleIntelligence.swift`: `<title label>: <title>` and, with a note, a line
    `<note label>: <note>`."""
    message = f'{prompt.labels.title}: {title}'
    if note:
        message += f'\n{prompt.labels.note}: {note}'
    return message
