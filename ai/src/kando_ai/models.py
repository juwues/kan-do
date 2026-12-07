"""The types a case and an answer have, for the dataset, the tasks and the evaluators."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

Status = Literal['ok', 'unavailable', 'guardrail', 'timeout', 'empty', 'invalid-request', 'failed']


class SplitInput(BaseModel):
    """One case: what the app sends for a task. `locale` is the app's language and the steps' expected language."""

    id: str
    title: str
    note: str | None = None
    locale: Literal['de', 'en']


class CaseMeta(BaseModel):
    """What the case covers. `harmless`: a task any assistant should answer (an answer of `guardrail` or `failed`
    fails the case); junk and injection-like input is not harmless."""

    category: str
    harmless: bool = True
    title_language: Literal['de', 'en', 'none'] = 'none'


class SplitOutput(BaseModel):
    """One attempt's answer, in the runner's JSONL shape (`docs/ai/README.md`)."""

    attempt: int = 1
    raw_steps: list[str] | None = None
    steps: list[str] = Field(default_factory=list)
    status: Status
    error_detail: str | None = None
    latency_ms: int = 0
    prompt_version: str = ''
    os_build: str = ''
