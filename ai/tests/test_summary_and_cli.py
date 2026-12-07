"""The summary's numbers, and `kando-ai eval` end to end with a stand-in runner and no Mistral key."""

import json

import pytest

from kando_ai import cli
from kando_ai.models import SplitOutput
from kando_ai.prompt import load_prompt
from kando_ai.summary import AttemptResult, evaluator_stats, step_count_watch, summarize_task


def attempt(case, number, checks, steps=3, status='ok'):
    return AttemptResult(case, SplitOutput(attempt=number, status=status, steps=['x'] * steps), checks)


def test_pass_rate_and_spread_across_repeats():
    results = [
        attempt('a', 1, {'short_steps': True}),
        attempt('b', 1, {'short_steps': True}),
        attempt('a', 2, {'short_steps': True}),
        attempt('b', 2, {'short_steps': False}),
        attempt('a', 3, {}),  # not applicable: left out of n
    ]
    stats = evaluator_stats(results, 'short_steps')
    assert stats == {'pass_rate': 0.75, 'spread': 0.5, 'per_repeat': [1.0, 0.5], 'n': 4}
    assert evaluator_stats(results, 'no_duplicates') == {'pass_rate': None, 'spread': None, 'per_repeat': [], 'n': 0}


def test_step_count_watch_flags_always_the_maximum():
    results = [attempt('a', 1, {}, steps=7), attempt('b', 1, {}, steps=7), attempt('c', 1, {}, steps=4)]
    results.append(attempt('d', 1, {}, steps=0, status='guardrail'))
    watch = step_count_watch(results, 7)
    assert watch == {'distribution': {'4': 1, '7': 2}, 'share_at_max': 0.667, 'max_steps': 7}


def test_summarize_task_counts_statuses():
    results = [attempt('a', 1, {}), attempt('b', 1, {}, status='guardrail')]
    summary = summarize_task(results, 7, task_errors=1)
    assert summary['statuses'] == {'guardrail': 1, 'ok': 1}
    assert summary['task_errors'] == 1
    assert summary['attempts'] == 2


FAKE_RUNNER = """
import json, sys
repeat = int(sys.argv[sys.argv.index('--repeat') + 1])
for line in sys.stdin:
    case = json.loads(line)
    for attempt in range(1, repeat + 1):
        steps = ['Unterlagen sammeln', 'Formular ausfüllen', 'Antrag abschicken'] if case['locale'] == 'de' else \
            ['Gather the papers', 'Fill in the form', 'Send the request']
        print(json.dumps({'id': case['id'], 'attempt': attempt, 'raw_steps': steps, 'steps': steps, 'status': 'ok',
                          'error_detail': None, 'latency_ms': 5, 'prompt_version': '1', 'os_build': '26X1'}))
"""


@pytest.fixture
def bench(tmp_path, monkeypatch):
    """`kando-ai eval` with a stand-in runner, no Langfuse, no Keychain entry, and the summary in a temp folder."""
    import sys

    script = tmp_path / 'runner.py'
    script.write_text(FAKE_RUNNER)
    monkeypatch.setattr(
        'kando_ai.on_device.runner_command', lambda repeat: [sys.executable, str(script), '--repeat', str(repeat)]
    )
    # No local model server here: the baseline skips with a note.
    monkeypatch.setattr('kando_ai.second_model.server_models', lambda url, timeout=3.0: None)
    for name in ('KANDO_AI_MODEL', 'LMSTUDIO_BASE_URL', 'OLLAMA_BASE_URL'):
        monkeypatch.delenv(name, raising=False)
    summary_file = tmp_path / 'summary.json'
    monkeypatch.setattr(cli, 'SUMMARY_FILE', summary_file)
    return summary_file


def test_eval_without_a_second_model_runs_on_device_alone(bench, capsys):
    assert cli.main(['eval', '--repeat', '2', '--no-langfuse']) == 0
    summary = json.loads(bench.read_text())
    prompt, digest = load_prompt()
    assert summary['prompt'] == {'file': 'ai/prompts/subtask-split.json', 'version': prompt.version, 'sha256': digest}
    assert summary['os_build'] == '26X1'
    assert summary['repeats'] == 2
    on_device = summary['tasks']['on_device']
    assert on_device['status'] == 'ran'
    assert on_device['attempts'] == 2 * summary['dataset']['cases']
    assert on_device['evaluators']['schema_valid']['pass_rate'] == 1.0
    assert on_device['model'] == 'apple-foundation-models'
    baseline = summary['tasks']['baseline']
    assert baseline == {
        'status': 'skipped',
        'note': 'no lmstudio server on http://localhost:1234 (start it: lms server start)',
        'model': 'lmstudio:thinkingmachines/inkling-2-mini',
    }
    assert 'baseline: skipped' in capsys.readouterr().err


def test_a_partial_run_leaves_the_summary_alone(bench):
    assert cli.main(['eval', '--repeat', '1', '--no-langfuse', '--cases', 'de-tiny-trash']) == 0
    assert not bench.exists()


def test_no_summary_when_on_device_could_not_run(bench, monkeypatch):
    monkeypatch.setattr(cli, 'run_on_device', lambda dataset, repeat: (None, 'Apple Intelligence not available here'))
    assert cli.main(['eval', '--no-langfuse']) == 0
    assert not bench.exists()


def test_an_uncommitted_dataset_never_goes_to_the_mistral_api(bench, monkeypatch):
    monkeypatch.setattr('kando_ai.keychain.mistral_api_key', lambda: 'test-key')
    monkeypatch.setattr(cli, 'dataset_is_committed', lambda: False)

    def no_model(*args, **kwargs):
        raise AssertionError('no Mistral model expected')

    monkeypatch.setattr(cli, 'resolve', no_model)
    args = ['eval', '--repeat', '1', '--no-langfuse', '--model', 'mistral:mistral-small-latest']
    assert cli.main(args) == 0
    baseline = json.loads(bench.read_text())['tasks']['baseline']
    assert baseline['status'] == 'skipped'
    assert 'uncommitted' in baseline['note']


def test_the_model_comes_from_the_env_and_the_flag_wins(bench, monkeypatch):
    monkeypatch.setenv('KANDO_AI_MODEL', 'ollama:other-model')
    assert cli.main(['eval', '--repeat', '1', '--no-langfuse']) == 0
    assert json.loads(bench.read_text())['tasks']['baseline']['model'] == 'ollama:other-model'
    assert cli.main(['eval', '--repeat', '1', '--no-langfuse', '--model', 'ollama:flag-model']) == 0
    assert json.loads(bench.read_text())['tasks']['baseline']['model'] == 'ollama:flag-model'


def test_an_unknown_provider_is_refused(bench):
    assert cli.main(['eval', '--no-langfuse', '--model', 'openai:gpt-5']) == 2
    assert not bench.exists()


@pytest.mark.parametrize(('env', 'model'), [('LMSTUDIO_BASE_URL', None), ('OLLAMA_BASE_URL', 'ollama:mistral-small')])
def test_a_non_local_server_skips_the_baseline_and_keeps_the_on_device_run(bench, monkeypatch, capsys, env, model):
    monkeypatch.setenv(env, 'http://gpu-box.example.com:1234')
    args = ['eval', '--repeat', '1', '--no-langfuse'] + (['--model', model] if model else [])
    assert cli.main(args) == 0
    summary = json.loads(bench.read_text())
    assert summary['tasks']['on_device']['status'] == 'ran'
    baseline = summary['tasks']['baseline']
    assert baseline['status'] == 'skipped'
    assert 'not on this Mac' in baseline['note']


def test_an_unknown_task_is_refused_before_anything_runs(bench, monkeypatch):
    def no_run(*args, **kwargs):
        raise AssertionError('nothing may run before the task names are checked')

    monkeypatch.setattr(cli, 'run_on_device', no_run)
    assert cli.main(['eval', '--no-langfuse', '--tasks', 'on_device,judge']) == 2
    assert not bench.exists()


def test_a_missing_cargo_is_a_clear_runner_failure(tmp_path):
    from kando_ai.models import SplitInput
    from kando_ai.on_device import RunnerFailed, run_runner

    with pytest.raises(RunnerFailed, match='cannot start the runner'):
        run_runner([SplitInput(id='a', title='A', locale='de')], 1, command=[str(tmp_path / 'no-such-cargo')])
