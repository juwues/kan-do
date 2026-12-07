"""The second model setting: local LM Studio by default, Ollama or the Mistral API by configuration, nothing else."""

import pytest
from pydantic_ai.models.mistral import MistralModel
from pydantic_ai.models.openai import OpenAIChatModel

from kando_ai.second_model import (
    DEFAULT_MODEL,
    LOCAL_SERVERS,
    configured_model,
    has_model,
    parse_model,
    resolve,
    server_url,
)


@pytest.fixture(autouse=True)
def clean_env(monkeypatch):
    for name in ('KANDO_AI_MODEL', 'LMSTUDIO_BASE_URL', 'OLLAMA_BASE_URL'):
        monkeypatch.delenv(name, raising=False)


def test_default_is_the_lm_studio_model_on_disk(monkeypatch):
    assert configured_model() == DEFAULT_MODEL == 'lmstudio:thinkingmachines/inkling-2-mini'
    monkeypatch.setenv('KANDO_AI_MODEL', 'mistral:mistral-small-latest')
    assert configured_model() == 'mistral:mistral-small-latest'
    assert configured_model('ollama:x') == 'ollama:x'


@pytest.mark.parametrize('spec', ['openai:gpt-5', 'anthropic:claude', 'mistral-small', 'lmstudio:', ''])
def test_only_local_servers_and_mistral(spec):
    with pytest.raises(ValueError, match='lmstudio:<model>'):
        parse_model(spec)


def test_parse_keeps_slashes_and_tags():
    assert parse_model('lmstudio:mistralai/mistral-small-3.2').name == 'mistralai/mistral-small-3.2'
    choice = parse_model('ollama:mistral-small:24b')
    assert (choice.provider, choice.name, choice.spec, choice.is_local) == (
        'ollama',
        'mistral-small:24b',
        'ollama:mistral-small:24b',
        True,
    )
    assert not parse_model('mistral:mistral-small-latest').is_local


@pytest.mark.parametrize('provider', ['lmstudio', 'ollama'])
def test_a_local_server_must_be_local(monkeypatch, provider):
    server = LOCAL_SERVERS[provider]
    monkeypatch.setenv(server.url_env, 'http://gpu-box.example.com:1234')
    with pytest.raises(ValueError, match='not on this Mac'):
        server_url(server)
    monkeypatch.setenv(server.url_env, 'http://127.0.0.1:1234/')
    assert server_url(server) == 'http://127.0.0.1:1234'


def test_default_urls():
    assert server_url(LOCAL_SERVERS['lmstudio']) == 'http://localhost:1234'
    assert server_url(LOCAL_SERVERS['ollama']) == 'http://localhost:11434'


def test_has_model_accepts_tags_and_variants():
    assert has_model(['mistralai/mistral-small-3.2'], 'mistralai/mistral-small-3.2')
    assert has_model(['mistralai/mistral-small-3.2@4bit'], 'mistralai/mistral-small-3.2')
    assert has_model(['mistral-small:latest'], 'mistral-small')
    assert not has_model(['mistral-small:24b'], 'mistral-small')
    assert not has_model(['mistralai/mistral-small-3.20'], 'mistralai/mistral-small-3.2')


def test_no_server_or_no_model_skips_with_the_command():
    choice = parse_model(DEFAULT_MODEL)
    model, note = resolve(choice, list_models=lambda url: None)
    assert model is None and note == 'no lmstudio server on http://localhost:1234 (start it: lms server start)'
    model, note = resolve(choice, list_models=lambda url: ['qwen/qwen3-8b'])
    assert model is None
    assert note == (
        "lmstudio offers no model 'thinkingmachines/inkling-2-mini' (lms load thinkingmachines/inkling-2-mini)"
    )
    model, note = resolve(parse_model('ollama:mistral-small'), list_models=lambda url: [])
    assert 'ollama pull mistral-small' in note


def test_a_ready_local_server_is_an_openai_compatible_model():
    seen = []
    model, note = resolve(
        parse_model(DEFAULT_MODEL), list_models=lambda url: seen.append(url) or ['thinkingmachines/inkling-2-mini']
    )
    assert note is None
    assert seen == ['http://localhost:1234']
    assert isinstance(model, OpenAIChatModel)
    assert model.model_name == 'thinkingmachines/inkling-2-mini'
    assert str(model.client.base_url).rstrip('/') == 'http://localhost:1234/v1'
    assert model.settings == {'openai_reasoning_effort': 'low'}
    assert model.client.max_retries == 0  # a timeout counts as `timeout`, never a silent second request


def test_mistral_api_needs_the_keychain_key():
    choice = parse_model('mistral:mistral-small-latest')
    model, note = resolve(choice, api_key=lambda: None)
    assert model is None and 'kan-do-ai-eval' in note
    model, note = resolve(choice, api_key=lambda: 'test-key')
    assert note is None and isinstance(model, MistralModel)
