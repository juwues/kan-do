"""Loads `ai/datasets/subtask_split.yaml` into a pydantic-evals dataset (the case's `name` becomes its input `id`)."""

from __future__ import annotations

from pathlib import Path

import yaml
from pydantic_evals import Case, Dataset

from .models import CaseMeta, SplitInput, SplitOutput
from .paths import DATASET_FILE

SplitDataset = Dataset[SplitInput, SplitOutput, CaseMeta]


def load_cases(path: Path = DATASET_FILE) -> tuple[str, list[Case[SplitInput, SplitOutput, CaseMeta]]]:
    data = yaml.safe_load(path.read_text(encoding='utf-8'))
    cases: list[Case[SplitInput, SplitOutput, CaseMeta]] = []
    seen: set[str] = set()
    for entry in data['cases']:
        name = entry['name']
        if name in seen:
            raise ValueError(f'{path.name}: case {name!r} comes twice')
        seen.add(name)
        cases.append(
            Case(
                name=name,
                inputs=SplitInput(id=name, **entry['inputs']),
                metadata=CaseMeta(**entry.get('metadata', {})),
            )
        )
    return data['name'], cases


def load_dataset(path: Path = DATASET_FILE, evaluators=()) -> SplitDataset:
    name, cases = load_cases(path)
    return Dataset[SplitInput, SplitOutput, CaseMeta](name=name, cases=cases, evaluators=list(evaluators))
