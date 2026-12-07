"""The local Langfuse (`ai/langfuse/`, self-hosted, never Langfuse Cloud): the dataset mirrored from the YAML, one
experiment run per task with the evaluators' scores, and the prompt registry (`ai:prompt:push` / `:pull`).

The bench evaluates with pydantic-evals first; Langfuse records the finished results (its task hands back the attempts
already run, its evaluators the checks already made), so a run is measured once and the numbers in Langfuse and in
the summary are the same.
"""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from langfuse import Langfuse
from langfuse.experiment import Evaluation

from .evaluators import EVALUATOR_NAMES
from .paths import LANGFUSE_ENV_FILE
from .summary import AttemptResult

LOCAL_HOSTS = frozenset({'localhost', '127.0.0.1', '::1'})
PROMPT_NAME = 'subtask-split'
PRODUCTION_LABEL = 'production'


class LangfuseUnavailable(RuntimeError):
    """No local Langfuse to record to; the message says why and what to run."""


def read_env_file(path: Path) -> dict[str, str]:
    values: dict[str, str] = {}
    for line in path.read_text(encoding='utf-8').splitlines():
        line = line.strip()
        if not line or line.startswith('#') or '=' not in line:
            continue
        key, value = line.split('=', 1)
        values[key.strip()] = value.strip().strip('"').strip("'")
    return values


def assert_local(host: str) -> None:
    """Only the local, self-hosted Langfuse: the bench never sends anything to Langfuse Cloud."""
    if urlparse(host).hostname not in LOCAL_HOSTS:
        raise LangfuseUnavailable(f'refusing Langfuse host {host!r}: the bench only talks to the local Langfuse')


def connect(env_file: Path = LANGFUSE_ENV_FILE) -> Langfuse:
    if not env_file.exists():
        raise LangfuseUnavailable('no local Langfuse set up (run `npm run ai:langfuse:up`)')
    env = read_env_file(env_file)
    host = f'http://localhost:{env.get("LANGFUSE_PORT", "3900")}'
    assert_local(host)
    # The SDK also reads LANGFUSE_* from the environment; pin every value so nothing points elsewhere.
    for key in ('LANGFUSE_HOST', 'LANGFUSE_BASE_URL'):
        os.environ[key] = host
    client = Langfuse(
        public_key=env['LANGFUSE_INIT_PROJECT_PUBLIC_KEY'],
        secret_key=env['LANGFUSE_INIT_PROJECT_SECRET_KEY'],
        host=host,
        tracing_enabled=True,
    )
    try:
        reachable = client.auth_check()
    except Exception as error:
        message = f'local Langfuse at {host} is not reachable (run `npm run ai:langfuse:up`)'
        raise LangfuseUnavailable(message) from error
    if not reachable:
        raise LangfuseUnavailable(f'local Langfuse at {host} refused the keys in {env_file.name}')
    return client


def item_id(dataset: str, case: str) -> str:
    return f'{dataset}:{case}'


def sync_dataset(client: Langfuse, name: str, cases: list[Any], description: str) -> None:
    """Creates or updates the dataset and one item per case (stable ids, so runs compare across versions); items of
    cases no longer in the YAML are archived."""
    client.create_dataset(name=name, description=description)
    wanted = set()
    for case in cases:
        wanted.add(item_id(name, case.name))
        client.create_dataset_item(
            dataset_name=name,
            id=item_id(name, case.name),
            input=case.inputs.model_dump(exclude={'id'}),
            expected_output={'language': case.inputs.locale},
            metadata={'case': case.name, **case.metadata.model_dump()},
        )
    for item in client.get_dataset(name).items:
        if item.id not in wanted and str(item.status) != 'ARCHIVED':
            client.create_dataset_item(dataset_name=name, id=item.id, status='ARCHIVED')


def _attempt_record(result: AttemptResult) -> dict[str, Any]:
    return {
        **result.output.model_dump(include={'attempt', 'status', 'steps', 'raw_steps', 'error_detail', 'latency_ms'}),
        'checks': result.checks,
    }


def item_scores(attempts: list[dict[str, Any]]) -> list[Evaluation]:
    """Per item: each evaluator's pass rate over the item's attempts it applied to."""
    scores = []
    for name in EVALUATOR_NAMES:
        values = [attempt['checks'][name] for attempt in attempts if name in attempt['checks']]
        if values:
            passed = sum(values)
            scores.append(
                Evaluation(
                    name=name,
                    value=round(passed / len(values), 3),
                    comment=f'{passed}/{len(values)} attempts',
                    data_type='NUMERIC',
                )
            )
    return scores


def run_scores(task_summary: dict[str, Any]) -> list[Evaluation]:
    """Per run: each evaluator's pass rate (spread in the comment) and the share of answers at the maximum count."""
    scores = []
    for name, stats in task_summary['evaluators'].items():
        if stats['pass_rate'] is not None:
            comment = f'spread {stats["spread"]} across repeats {stats["per_repeat"]}, n={stats["n"]}'
            scores.append(Evaluation(name=name, value=stats['pass_rate'], comment=comment, data_type='NUMERIC'))
    watch = task_summary['step_counts']
    if watch['share_at_max'] is not None:
        comment = f'step counts {watch["distribution"]}'
        share = watch['share_at_max']
        scores.append(Evaluation(name='share_at_max', value=share, comment=comment, data_type='NUMERIC'))
    return scores


def record_experiment(
    client: Langfuse,
    dataset_name: str,
    task_name: str,
    run_name: str,
    results: list[AttemptResult],
    task_summary: dict[str, Any],
    metadata: dict[str, Any],
) -> str | None:
    """One experiment run for one task; returns its dataset run URL when Langfuse gives one."""
    by_case: dict[str, list[dict[str, Any]]] = {}
    for result in results:
        by_case.setdefault(item_id(dataset_name, result.case), []).append(_attempt_record(result))
    for attempts in by_case.values():
        attempts.sort(key=lambda attempt: attempt['attempt'])

    def task(*, item, **_: Any) -> dict[str, Any]:
        return {'attempts': by_case.get(item.id, [])}

    def evaluator(*, output: dict[str, Any], **_: Any) -> list[Evaluation]:
        return item_scores(output['attempts'])

    def run_evaluator(**_: Any) -> list[Evaluation]:
        return run_scores(task_summary)

    dataset = client.get_dataset(dataset_name)
    experiment = dataset.run_experiment(
        name=task_name,
        run_name=run_name,
        description=f'{task_name} on {dataset_name}',
        task=task,
        evaluators=[evaluator],
        run_evaluators=[run_evaluator],
        max_concurrency=8,
        metadata=metadata,
    )
    client.flush()
    return getattr(experiment, 'dataset_run_url', None)
