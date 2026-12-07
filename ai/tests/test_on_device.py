"""Task `on_device` against a stand-in runner that speaks the JSONL contract (the real one needs Apple Intelligence)."""

import json
import sys
from pathlib import Path

import pytest

from kando_ai.models import SplitInput
from kando_ai.on_device import (
    AttemptPool,
    RunnerFailed,
    RunnerUnavailable,
    cases_jsonl,
    parse_results,
    run_runner,
    runner_command,
)

FAKE_RUNNER = """
import json, sys
repeat = int(sys.argv[sys.argv.index('--repeat') + 1])
mode = sys.argv[sys.argv.index('--mode') + 1]
if mode == 'unavailable':
    print('Apple Intelligence is not available: not-enabled', file=sys.stderr)
    sys.exit(1)
if mode == 'bad':
    print('line 1: not a case', file=sys.stderr)
    sys.exit(2)
for line in sys.stdin:
    case = json.loads(line)
    for attempt in range(1, repeat + 1):
        if mode == 'short' and attempt == repeat:
            continue
        steps = [f"{case['title']} {attempt}.{n}" for n in range(3)]
        print(json.dumps({'id': case['id'], 'attempt': attempt, 'raw_steps': steps, 'steps': steps, 'status': 'ok',
                          'error_detail': None, 'latency_ms': 5, 'prompt_version': '1', 'os_build': '26A5421a'}))
"""

INPUTS = [
    SplitInput(id='a', title='Alpha', locale='de'),
    SplitInput(id='b', title='Beta', note='Notiz', locale='en'),
]


@pytest.fixture
def runner(tmp_path: Path):
    script = tmp_path / 'runner.py'
    script.write_text(FAKE_RUNNER)

    def command(mode: str, repeat: int) -> list[str]:
        return [sys.executable, str(script), '--repeat', str(repeat), '--mode', mode]

    return command


def test_runner_command_runs_the_cargo_example():
    command = runner_command(3)
    assert command[:2] == ['cargo', 'run']
    assert command[command.index('--example') + 1] == 'ai_eval'
    assert command[-2:] == ['--repeat', '3']


def test_cases_jsonl_has_the_contract_fields():
    lines = [json.loads(line) for line in cases_jsonl(INPUTS).splitlines()]
    assert lines == [
        {'id': 'a', 'title': 'Alpha', 'note': None, 'locale': 'de'},
        {'id': 'b', 'title': 'Beta', 'note': 'Notiz', 'locale': 'en'},
    ]


def test_one_subprocess_maps_every_attempt_back_to_its_case(runner):
    progress = []
    by_case = run_runner(INPUTS, 3, command=runner('ok', 3), progress=lambda *step: progress.append(step))
    assert set(by_case) == {'a', 'b'}
    assert [attempt.attempt for attempt in by_case['a']] == [1, 2, 3]
    assert by_case['b'][0].steps == ['Beta 1.0', 'Beta 1.1', 'Beta 1.2']
    assert by_case['b'][0].os_build == '26A5421a'
    assert progress[-1] == (6, 6)


def test_exit_1_is_unavailable_with_the_reason(runner):
    with pytest.raises(RunnerUnavailable, match='not-enabled'):
        run_runner(INPUTS, 1, command=runner('unavailable', 1))


def test_exit_2_and_missing_attempts_fail_the_run(runner):
    with pytest.raises(RunnerFailed, match='exited 2'):
        run_runner(INPUTS, 1, command=runner('bad', 1))
    with pytest.raises(RunnerFailed, match='fewer than 2 attempts'):
        run_runner(INPUTS, 2, command=runner('short', 2))


def test_parse_results_sorts_attempts():
    lines = [
        {'id': 'a', 'attempt': 2, 'raw_steps': None, 'steps': [], 'status': 'guardrail',
         'error_detail': 'guardrail:LanguageModelError.guardrailViolation', 'latency_ms': 1,
         'prompt_version': '1', 'os_build': 'x'},
        {'id': 'a', 'attempt': 1, 'raw_steps': ['x'], 'steps': ['x'], 'status': 'ok', 'error_detail': None,
         'latency_ms': 1, 'prompt_version': '1', 'os_build': 'x'},
    ]  # fmt: skip
    by_case = parse_results('\n'.join(json.dumps(line) for line in lines) + '\n\n')
    assert [(a.attempt, a.status) for a in by_case['a']] == [(1, 'ok'), (2, 'guardrail')]


async def test_attempt_pool_hands_out_each_attempt_once(runner):
    pool = AttemptPool(run_runner(INPUTS, 2, command=runner('ok', 2)))
    first = await pool.task(INPUTS[0])
    second = await pool.task(INPUTS[0])
    assert (first.attempt, second.attempt) == (1, 2)
    with pytest.raises(RunnerFailed):
        await pool.task(INPUTS[0])
