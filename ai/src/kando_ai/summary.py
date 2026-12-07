"""The run summary: pass rate and spread per evaluator and task, the step-count watch, and the file the guard reads.

`ai/results/subtask-split.summary.json` is committed with every prompt change: the Vitest guard
(`tests/config/ai-prompt-summary.test.ts`) fails when its `prompt.sha256` is not the hash of the prompt file.

Spread: the evaluator's pass rate per repeat (attempt 1 of every case, attempt 2, …), max minus min. A new prompt
version wins when its target check improves by more than the spread and no other check drops by more than it (design
doc, "When a new version beats the old one").
"""

from __future__ import annotations

import json
from collections import Counter
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from pydantic_evals.reporting import EvaluationReport

from .evaluators import EVALUATOR_NAMES
from .models import SplitOutput


@dataclass
class AttemptResult:
    case: str
    output: SplitOutput
    checks: dict[str, bool] = field(default_factory=dict)


def results_from_report(report: EvaluationReport) -> list[AttemptResult]:
    return [
        AttemptResult(
            case=case.source_case_name or case.name,
            output=case.output,
            checks={name: bool(result.value) for name, result in case.assertions.items()},
        )
        for case in report.cases
    ]


def _rate(values: list[bool]) -> float | None:
    return round(sum(values) / len(values), 3) if values else None


def evaluator_stats(results: list[AttemptResult], name: str) -> dict[str, Any]:
    values = [r.checks[name] for r in results if name in r.checks]
    by_repeat: dict[int, list[bool]] = {}
    for r in results:
        if name in r.checks:
            by_repeat.setdefault(r.output.attempt, []).append(r.checks[name])
    per_repeat = [_rate(by_repeat[attempt]) for attempt in sorted(by_repeat)]
    rates = [rate for rate in per_repeat if rate is not None]
    return {
        'pass_rate': _rate(values),
        'spread': round(max(rates) - min(rates), 3) if rates else None,
        'per_repeat': per_repeat,
        'n': len(values),
    }


def step_count_watch(results: list[AttemptResult], max_steps: int) -> dict[str, Any]:
    """The distribution of step counts over answered attempts, and the share at the maximum ("always the maximum")."""
    counts = [len(r.output.steps) for r in results if r.output.status == 'ok']
    distribution = Counter(counts)
    return {
        'distribution': {str(count): distribution[count] for count in sorted(distribution)},
        'share_at_max': _rate([count == max_steps for count in counts]),
        'max_steps': max_steps,
    }


def summarize_task(results: list[AttemptResult], max_steps: int, task_errors: int = 0) -> dict[str, Any]:
    return {
        'status': 'ran',
        'attempts': len(results),
        'task_errors': task_errors,
        'statuses': dict(sorted(Counter(r.output.status for r in results).items())),
        'evaluators': {name: evaluator_stats(results, name) for name in EVALUATOR_NAMES},
        'step_counts': step_count_watch(results, max_steps),
    }


def skipped_task(note: str) -> dict[str, Any]:
    return {'status': 'skipped', 'note': note}


def write_summary(path: Path, summary: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(summary, indent=2, ensure_ascii=False) + '\n', encoding='utf-8')


def format_summary(summary: dict[str, Any]) -> str:
    """The console table: one line per evaluator and task."""
    lines = [
        f'prompt v{summary["prompt"]["version"]} ({summary["prompt"]["sha256"][:12]}) · '
        f'OS {summary["os_build"]} · {summary["repeats"]} repeats · {summary["dataset"]["cases"]} cases'
    ]
    for task, data in summary['tasks'].items():
        if data['status'] != 'ran':
            lines.append(f'{task}: skipped ({data["note"]})')
            continue
        statuses = ', '.join(f'{name} {count}' for name, count in data['statuses'].items())
        model = f' [{data["model"]}]' if data.get('model') else ''
        lines.append(f'{task}{model}: {data["attempts"]} attempts ({statuses}), {data["task_errors"]} task errors')
        for name, stats in data['evaluators'].items():
            if stats['pass_rate'] is None:
                lines.append(f'  {name:<22} n/a')
                continue
            lines.append(f'  {name:<22} {stats["pass_rate"]:6.1%}  ± {stats["spread"]:.1%}  (n={stats["n"]})')
        watch = data['step_counts']
        lines.append(f'  step counts {watch["distribution"]}, at max {watch["share_at_max"]}')
    return '\n'.join(lines)
