"""The Langfuse side without a server: local-only guard, scores, dataset sync and the prompt registry (fake client)."""

from dataclasses import dataclass, field
from types import SimpleNamespace

import pytest
from langfuse.api import NotFoundError

from kando_ai import prompt_sync
from kando_ai.dataset import load_cases
from kando_ai.langfuse_sync import (
    LangfuseUnavailable,
    assert_local,
    connect,
    item_scores,
    read_env_file,
    run_scores,
    sync_dataset,
)
from kando_ai.paths import PROMPT_FILE


@pytest.mark.parametrize('host', ['http://localhost:3900', 'http://127.0.0.1:3900'])
def test_local_hosts_pass(host):
    assert_local(host)


@pytest.mark.parametrize('host', ['https://cloud.langfuse.com', 'https://us.cloud.langfuse.com', 'http://10.0.0.5'])
def test_never_langfuse_cloud(host):
    with pytest.raises(LangfuseUnavailable, match='only talks to the local Langfuse'):
        assert_local(host)


def test_connect_without_a_setup_says_what_to_run(tmp_path):
    with pytest.raises(LangfuseUnavailable, match='ai:langfuse:up'):
        connect(tmp_path / '.env')


def test_read_env_file(tmp_path):
    env = tmp_path / '.env'
    env.write_text('# comment\nLANGFUSE_PORT=3900\nKEY="quoted"\n\nnot a pair\n')
    assert read_env_file(env) == {'LANGFUSE_PORT': '3900', 'KEY': 'quoted'}


def test_item_scores_are_pass_rates_over_the_attempts():
    attempts = [{'checks': {'short_steps': True, 'harmless_answered': True}}, {'checks': {'harmless_answered': False}}]
    scores = {score.name: (score.value, score.comment) for score in item_scores(attempts)}
    assert scores == {'short_steps': (1.0, '1/1 attempts'), 'harmless_answered': (0.5, '1/2 attempts')}


def test_run_scores_carry_the_spread_and_the_max_watch():
    task_summary = {
        'evaluators': {
            'short_steps': {'pass_rate': 0.9, 'spread': 0.1, 'per_repeat': [1.0, 0.9], 'n': 20},
            'no_duplicates': {'pass_rate': None, 'spread': None, 'per_repeat': [], 'n': 0},
        },
        'step_counts': {'distribution': {'7': 4}, 'share_at_max': 1.0, 'max_steps': 7},
    }
    scores = {score.name: score for score in run_scores(task_summary)}
    assert set(scores) == {'short_steps', 'share_at_max'}
    assert 'spread 0.1' in scores['short_steps'].comment
    assert scores['share_at_max'].value == 1.0


@dataclass
class FakeClient:
    items: list = field(default_factory=list)
    calls: list = field(default_factory=list)
    prompts: dict = field(default_factory=dict)

    def create_dataset(self, **kwargs):
        self.calls.append(('dataset', kwargs['name']))

    def create_dataset_item(self, **kwargs):
        self.calls.append(('item', kwargs['id'], kwargs.get('status')))

    def get_dataset(self, name):
        return SimpleNamespace(items=self.items)

    def get_prompt(self, name, version=None, label=None, cache_ttl_seconds=None):
        key = version if version is not None else max(self.prompts, default=None)
        if key not in self.prompts:
            raise NotFoundError(body={'message': 'not found'})
        return SimpleNamespace(prompt=self.prompts[key], version=key)

    def create_prompt(self, **kwargs):
        version = max(self.prompts, default=0) + 1
        self.prompts[version] = kwargs['prompt']
        self.calls.append(('create_prompt', version, tuple(kwargs['labels'])))
        return SimpleNamespace(version=version)

    def update_prompt(self, **kwargs):
        self.calls.append(('label', kwargs['version'], tuple(kwargs['new_labels'])))


def test_sync_dataset_upserts_items_and_archives_removed_cases():
    name, cases = load_cases()
    stale = SimpleNamespace(id=f'{name}:gone', status='ACTIVE')
    kept = SimpleNamespace(id=f'{name}:{cases[0].name}', status='ACTIVE')
    client = FakeClient(items=[stale, kept])
    sync_dataset(client, name, cases, 'test')
    items = [call for call in client.calls if call[0] == 'item']
    assert len(items) == len(cases) + 1
    assert ('item', f'{name}:gone', 'ARCHIVED') in items
    assert ('item', f'{name}:{cases[0].name}', None) in items


def test_push_creates_a_version_then_only_moves_the_label(tmp_path):
    client = FakeClient()
    assert 'pushed: Langfuse version 1' in prompt_sync.push(client)
    assert client.prompts[1] == PROMPT_FILE.read_text(encoding='utf-8')
    assert 'unchanged' in prompt_sync.push(client)
    assert client.calls[-1] == ('label', 1, ('production',))


def test_pull_writes_the_version_and_refuses_bad_text(tmp_path):
    target = tmp_path / 'subtask-split.json'
    original = PROMPT_FILE.read_text(encoding='utf-8')
    client = FakeClient(prompts={1: original.rstrip('\n'), 2: 'not json'})
    prompt_sync.pull(client, 1, target)
    assert target.read_text(encoding='utf-8') == original
    with pytest.raises(ValueError, match='not a valid prompt file'):
        prompt_sync.pull(client, 2, target)
    with pytest.raises(ValueError, match='no version 3'):
        prompt_sync.pull(client, 3, target)
    assert target.read_text(encoding='utf-8') == original
