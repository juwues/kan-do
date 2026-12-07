"""`kando-ai`: the bench's commands (`npm run ai:eval`, `ai:prompt:push`, `ai:prompt:pull`; docs/ai/README.md)."""

from __future__ import annotations

import argparse
import asyncio
import hashlib
import logging
import os
import platform
import subprocess
import sys
from datetime import UTC, datetime
from typing import Any

from .dataset import SplitDataset, load_dataset
from .evaluators import evaluators_for
from .langfuse_sync import LangfuseUnavailable, connect, record_experiment, sync_dataset
from .on_device import AttemptPool, RunnerFailed, RunnerUnavailable, run_runner
from .paths import DATASET_FILE, PROMPT_FILE, REPO_ROOT, SUMMARY_FILE, repo_relative
from .prompt import PromptFile, load_prompt
from .second_model import DEFAULT_MODEL, MODEL_ENV, ModelChoice, configured_model, parse_model, resolve
from .summary import AttemptResult, format_summary, results_from_report, skipped_task, summarize_task, write_summary

TASKS = ('on_device', 'baseline')
ON_DEVICE_MODEL = 'apple-foundation-models'


def note(message: str) -> None:
    print(message, file=sys.stderr, flush=True)


def os_build() -> str:
    if platform.system() != 'Darwin':
        return f'{platform.system()} {platform.release()}'
    result = subprocess.run(['sw_vers', '-buildVersion'], capture_output=True, text=True, check=False)
    return result.stdout.strip() or 'unknown'


def git(*args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(['git', *args], cwd=REPO_ROOT, capture_output=True, text=True, check=False)


def dataset_is_committed() -> bool:
    """Only the committed synthetic dataset goes to a cloud model: the file must be tracked and unchanged."""
    path = repo_relative(DATASET_FILE)
    tracked = git('ls-files', '--error-unmatch', path).returncode == 0
    return tracked and git('diff', '--quiet', 'HEAD', '--', path).returncode == 0


def _progress(label: str):
    tty = sys.stderr.isatty()

    def show(done: int, total: int) -> None:
        if tty:
            end = '\n' if done == total else ''
            print(f'\r{label}: {done}/{total} attempts', end=end, file=sys.stderr, flush=True)
        elif done == total or done % 25 == 0:
            note(f'{label}: {done}/{total} attempts')

    return show


def evaluate(dataset: SplitDataset, task, repeat: int, concurrency: int, name: str, progress: bool):
    return asyncio.run(dataset.evaluate(task, name=name, repeat=repeat, max_concurrency=concurrency, progress=progress))


def run_on_device(dataset: SplitDataset, repeat: int) -> tuple[Any, str | None]:
    """The report, or `None` with the reason the task was skipped."""
    note('on_device: building and starting the runner (the first build takes a few minutes)')
    try:
        attempts = run_runner([case.inputs for case in dataset.cases], repeat, progress=_progress('on_device'))
    except RunnerUnavailable as reason:
        return None, f'Apple Intelligence not available here: {reason}'
    pool = AttemptPool(attempts)
    return evaluate(dataset, pool.task, repeat, 1, 'on_device', progress=False), None


def run_baseline(
    dataset: SplitDataset, prompt: PromptFile, repeat: int, build: str, choice: ModelChoice
) -> tuple[Any, str | None]:
    if not choice.is_local and not dataset_is_committed():
        changed = repo_relative(DATASET_FILE)
        return None, f'{changed} has uncommitted changes: only the committed dataset goes to the Mistral API'
    try:
        model, skipped = resolve(choice)
    except ValueError as refused:  # a local server on a non-local address: skip, keep what already ran
        return None, str(refused)
    if model is None:
        return None, skipped
    from .baseline import Baseline

    baseline = Baseline(prompt, model, os_build=build, native_output=choice.is_local)
    return evaluate(dataset, baseline.task, repeat, 1 if choice.is_local else 2, 'baseline', progress=True), None


def cmd_eval(args: argparse.Namespace) -> int:
    prompt, prompt_sha = load_prompt()
    dataset = load_dataset(evaluators=evaluators_for(prompt))
    full_run = not args.cases
    all_cases = list(dataset.cases)
    if args.cases:
        wanted = set(args.cases.split(','))
        dataset.cases = [case for case in dataset.cases if case.name in wanted]
        if not dataset.cases:
            note(f'no case named {args.cases}')
            return 2
    try:
        choice = parse_model(configured_model(args.model))
    except ValueError as error:
        note(str(error))
        return 2
    build = os_build()
    max_steps = max(spec.steps.max for spec in prompt.locales.values())

    selected = args.tasks.split(',')
    unknown = [task for task in selected if task not in TASKS]
    if unknown:  # before anything runs: a late refusal would throw away the finished tasks
        note(f'unknown task {unknown[0]!r} (tasks: {", ".join(TASKS)})')
        return 2
    tasks: dict[str, dict[str, Any]] = {}
    results: dict[str, list[AttemptResult]] = {}
    for task in selected:
        try:
            if task == 'on_device':
                report, skipped = run_on_device(dataset, args.repeat)
            else:
                report, skipped = run_baseline(dataset, prompt, args.repeat, build, choice)
        except RunnerFailed as error:
            note(f'on_device: {error}')
            return 1
        model = ON_DEVICE_MODEL if task == 'on_device' else choice.spec
        if report is None:
            note(f'{task}: skipped ({skipped})')
            tasks[task] = {**skipped_task(skipped or ''), 'model': model}
            continue
        results[task] = results_from_report(report)
        if task == 'on_device' and results[task]:
            build = results[task][0].output.os_build or build
        tasks[task] = {'model': model, **summarize_task(results[task], max_steps, task_errors=len(report.failures))}
        for failure in report.failures:
            note(f'{task}: case {failure.name} failed: {failure.error_message}')

    summary = {
        'prompt': {'file': repo_relative(PROMPT_FILE), 'version': prompt.version, 'sha256': prompt_sha},
        'dataset': {
            'file': repo_relative(DATASET_FILE),
            'name': dataset.name,
            'cases': len(dataset.cases),
            'sha256': hashlib.sha256(DATASET_FILE.read_bytes()).hexdigest(),
        },
        'os_build': build,
        'date': datetime.now(UTC).strftime('%Y-%m-%dT%H:%M:%SZ'),
        'repeats': args.repeat,
        'tasks': tasks,
    }
    print(format_summary(summary))

    if not full_run:
        note('a run over some cases only: the summary file stays as it is')
    elif tasks.get('on_device', {}).get('status') != 'ran':
        note('on_device did not run: the summary file stays as it is (the guard needs an on-device run)')
    else:
        write_summary(SUMMARY_FILE, summary)
        note(f'wrote {repo_relative(SUMMARY_FILE)}')

    if args.no_langfuse:
        return 0
    try:
        client = connect()
    except LangfuseUnavailable as reason:
        note(f'Langfuse: not recorded ({reason})')
        return 0
    # Always the whole YAML: a partial run must not archive the other cases' items.
    sync_dataset(client, dataset.name or 'subtask_split', all_cases, 'Unterteilen (#948), synthetic cases')
    commit = git('rev-parse', '--short', 'HEAD').stdout.strip()
    for task, task_results in results.items():
        run_name = f'{task} · prompt v{prompt.version} · {build} · {summary["date"]}'
        metadata = {
            'task': task,
            'runner': 'cargo example ai_eval' if task == 'on_device' else 'pydantic-ai',
            'model': tasks[task]['model'],
            'prompt_version': prompt.version,
            'prompt_sha256': prompt_sha,
            'os_build': build,
            'repeats': str(args.repeat),
            'git_commit': commit,
        }
        name = dataset.name or 'subtask_split'
        url = record_experiment(client, name, task, run_name, task_results, tasks[task], metadata)
        note(f'Langfuse: recorded {run_name}' + (f' ({url})' if url else ''))
    client.shutdown()
    return 0


def cmd_prompt(args: argparse.Namespace) -> int:
    from .prompt_sync import pull, push

    try:
        client = connect()
    except LangfuseUnavailable as reason:
        note(str(reason))
        return 1
    try:
        message = push(client) if args.action == 'push' else pull(client, args.version)
    except ValueError as error:
        note(str(error))
        return 1
    finally:
        client.shutdown()
    print(message)
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog='kando-ai', description=__doc__)
    commands = parser.add_subparsers(dest='command', required=True)

    run = commands.add_parser('eval', help='run the dataset on the tasks, write the summary, record to Langfuse')
    run.add_argument('--repeat', type=int, default=3, help='attempts per case (default 3)')
    run.add_argument('--tasks', default=','.join(TASKS), help='comma-separated, default: all')
    run.add_argument('--cases', help='comma-separated case names (a partial run writes no summary)')
    run.add_argument(
        '--model',
        help=f'the baseline model (default ${MODEL_ENV} or {DEFAULT_MODEL}; also ollama:<model>, mistral:<model>)',
    )
    run.add_argument('--no-langfuse', action='store_true', help='do not record to Langfuse')
    run.set_defaults(handler=cmd_eval)

    prompt = commands.add_parser('prompt', help='sync the prompt file with the Langfuse prompt registry')
    actions = prompt.add_subparsers(dest='action', required=True)
    actions.add_parser('push', help='upload the git version with label production')
    pull = actions.add_parser('pull', help='write a Langfuse version into the prompt file')
    pull.add_argument('version', type=int, help='the Langfuse prompt version number')
    prompt.set_defaults(handler=cmd_prompt)

    args = parser.parse_args(argv)
    os.environ.setdefault('PYDANTIC_AI_NO_BANNER', '1')  # no Logfire advert in every run's output
    # The Langfuse SDK logs a cache miss as a warning on every lookup of a prompt version that is not cached.
    logging.getLogger('langfuse').setLevel(logging.ERROR)
    return args.handler(args)


if __name__ == '__main__':
    sys.exit(main())
