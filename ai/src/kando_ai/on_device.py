"""Task `on_device`: the app's exact on-device path through the cargo runner (`src-tauri/examples/ai_eval.rs`, #1104).

One run is one subprocess: every case goes in as JSONL on stdin with `--repeat N`, the attempts come back as JSONL
(contract: `docs/ai/README.md` "Run the on-device runner"). pydantic-evals then asks the task once per case and
repeat; the task hands out that case's attempts in order.
"""

from __future__ import annotations

import json
import subprocess
import tempfile
from collections import defaultdict, deque
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field
from pathlib import Path

from .models import SplitInput, SplitOutput
from .paths import CARGO_MANIFEST

RUNNER_UNAVAILABLE = 1


class RunnerUnavailable(RuntimeError):
    """Apple Intelligence cannot run here (exit code 1); the reason is the message."""


class RunnerFailed(RuntimeError):
    """The runner refused its input or crashed."""


def runner_command(repeat: int, manifest: Path = CARGO_MANIFEST) -> list[str]:
    return [
        'cargo',
        'run',
        '--quiet',
        '--manifest-path',
        str(manifest),
        '--example',
        'ai_eval',
        '--',
        '--repeat',
        str(repeat),
    ]


def cases_jsonl(inputs: Sequence[SplitInput]) -> str:
    rows = ({'id': i.id, 'title': i.title, 'note': i.note, 'locale': i.locale} for i in inputs)
    return ''.join(json.dumps(row, ensure_ascii=False) + '\n' for row in rows)


def parse_results(stdout: str) -> dict[str, list[SplitOutput]]:
    """The runner's lines grouped by case id, each case's attempts in attempt order."""
    by_case: dict[str, list[SplitOutput]] = defaultdict(list)
    for line in stdout.splitlines():
        if not line.strip():
            continue
        record = json.loads(line)
        by_case[record.pop('id')].append(SplitOutput.model_validate(record))
    for attempts in by_case.values():
        attempts.sort(key=lambda output: output.attempt)
    return dict(by_case)


def run_runner(
    inputs: Sequence[SplitInput],
    repeat: int,
    command: Sequence[str] | None = None,
    progress: Callable[[int, int], None] | None = None,
) -> dict[str, list[SplitOutput]]:
    """Runs every case through the runner in one subprocess; `progress(done, total)` after each attempt."""
    total = len(inputs) * repeat
    lines: list[str] = []
    done = 0
    with tempfile.TemporaryFile(mode='w+', encoding='utf-8') as stderr:
        try:
            process = subprocess.Popen(
                list(command or runner_command(repeat)),
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=stderr,
                text=True,
                encoding='utf-8',
            )
        except OSError as error:  # no cargo on PATH (or the command is not executable)
            raise RunnerFailed(f'cannot start the runner ({error}); it needs cargo (rustup.rs)') from error
        with process:
            assert process.stdin is not None and process.stdout is not None
            process.stdin.write(cases_jsonl(inputs))
            process.stdin.close()
            for line in process.stdout:
                lines.append(line)
                if line.strip():
                    done += 1
                    if progress:
                        progress(done, total)
        stderr.seek(0)
        errors = stderr.read().strip()
    if process.returncode == RUNNER_UNAVAILABLE:
        raise RunnerUnavailable(errors.splitlines()[-1] if errors else 'Apple Intelligence is not available')
    if process.returncode != 0:
        raise RunnerFailed(f'runner exited {process.returncode}: {errors[-2000:]}')
    by_case = parse_results(''.join(lines))
    missing = [i.id for i in inputs if len(by_case.get(i.id, [])) != repeat]
    if missing:
        raise RunnerFailed(f'runner answered fewer than {repeat} attempts for: {", ".join(missing)}')
    return by_case


@dataclass
class AttemptPool:
    """Hands out each case's attempts in order, one per call: the pydantic-evals task of a finished runner run."""

    by_case: dict[str, list[SplitOutput]]
    _queues: dict[str, deque[SplitOutput]] = field(init=False)

    def __post_init__(self) -> None:
        self._queues = {case: deque(attempts) for case, attempts in self.by_case.items()}

    async def task(self, inputs: SplitInput) -> SplitOutput:
        queue = self._queues.get(inputs.id)
        if not queue:
            raise RunnerFailed(f'no attempt left for case {inputs.id!r}')
        return queue.popleft()
