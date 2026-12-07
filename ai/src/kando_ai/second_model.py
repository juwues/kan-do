"""The second model (the baseline now, a judge later in #1107): one setting, a Pydantic AI-style model string.

- `lmstudio:<model>` (default `lmstudio:thinkingmachines/inkling-2-mini`, the model already in LM Studio on the dev
  Mac): a model on this Mac in LM Studio's OpenAI-compatible server (`LMSTUDIO_BASE_URL`, default
  `http://localhost:1234`). No key, nothing leaves the Mac. Any other LM Studio model is one setting away, e.g.
  `lmstudio:mistralai/mistral-small-3.2`.
- `ollama:<model>`: the same through Ollama (`OLLAMA_BASE_URL`, default `http://localhost:11434`).
- `mistral:<model>` (e.g. `mistral:mistral-small-latest`): the Mistral API (EU). Its key comes from the macOS Keychain
  only (`keychain.py`), and only the committed, unchanged dataset is sent.

Set it with `KANDO_AI_MODEL` or `npm run ai:eval -- --model <string>` (user decisions on #1105, 2026-12-07). Local
servers must answer on a local address; other providers are refused: the bench sends task text to this Mac or to
Mistral, nowhere else.
"""

from __future__ import annotations

import json
import os
import urllib.request
from collections.abc import Callable
from dataclasses import dataclass
from typing import Literal
from urllib.parse import urlparse

from pydantic_ai.models import Model

from .keychain import KEYCHAIN_ACCOUNT, KEYCHAIN_SERVICE

MODEL_ENV = 'KANDO_AI_MODEL'
DEFAULT_MODEL = 'lmstudio:thinkingmachines/inkling-2-mini'
LOCAL_HOSTS = frozenset({'localhost', '127.0.0.1', '::1'})

Provider = Literal['lmstudio', 'ollama', 'mistral']


@dataclass(frozen=True)
class LocalServer:
    """A local OpenAI-compatible server: where it answers by default, how to list its models, how to start it."""

    url_env: str
    default_url: str
    start: str
    get_model: str  # the command that makes a model available


LOCAL_SERVERS: dict[str, LocalServer] = {
    'lmstudio': LocalServer('LMSTUDIO_BASE_URL', 'http://localhost:1234', 'lms server start', 'lms load {name}'),
    'ollama': LocalServer('OLLAMA_BASE_URL', 'http://localhost:11434', 'ollama serve', 'ollama pull {name}'),
}


@dataclass(frozen=True)
class ModelChoice:
    provider: Provider
    name: str

    @property
    def spec(self) -> str:
        return f'{self.provider}:{self.name}'

    @property
    def is_local(self) -> bool:
        return self.provider in LOCAL_SERVERS


def configured_model(flag: str | None = None) -> str:
    return flag or os.environ.get(MODEL_ENV) or DEFAULT_MODEL


def parse_model(spec: str) -> ModelChoice:
    provider, _, name = spec.partition(':')
    if provider not in ('lmstudio', 'ollama', 'mistral') or not name:
        raise ValueError(
            f'model {spec!r}: use `lmstudio:<model>` or `ollama:<model>` (local) or `mistral:<model>` (Mistral API)'
        )
    return ModelChoice(provider, name)  # type: ignore[arg-type]


def server_url(server: LocalServer) -> str:
    url = os.environ.get(server.url_env) or server.default_url
    if urlparse(url).hostname not in LOCAL_HOSTS:
        raise ValueError(f'{server.url_env}={url!r} is not on this Mac: the local model must stay local')
    return url.rstrip('/')


def server_models(url: str, timeout: float = 3.0) -> list[str] | None:
    """The model ids the server offers (`GET /v1/models`), or `None` when it does not answer."""
    try:
        with urllib.request.urlopen(f'{url}/v1/models', timeout=timeout) as response:
            data = json.load(response)
    except (OSError, ValueError):
        return None
    return [entry.get('id', '') for entry in data.get('data', [])]


def has_model(offered: list[str], name: str) -> bool:
    """The model is offered under its name, with Ollama's `:latest` tag or an LM Studio variant suffix (`@4bit`)."""
    return any(model == name or model == f'{name}:latest' or model.startswith(f'{name}@') for model in offered)


def resolve(
    choice: ModelChoice,
    *,
    list_models: Callable[[str], list[str] | None] | None = None,
    api_key: Callable[[], str | None] | None = None,
) -> tuple[Model | None, str | None]:
    """The Pydantic AI model, or `None` with the note why the second model is skipped."""
    if choice.is_local:
        server = LOCAL_SERVERS[choice.provider]
        url = server_url(server)
        offered = (list_models or server_models)(url)
        if offered is None:
            return None, f'no {choice.provider} server on {url} (start it: {server.start})'
        if not has_model(offered, choice.name):
            command = server.get_model.format(name=choice.name)
            return None, f'{choice.provider} offers no model {choice.name!r} ({command})'
        from openai import AsyncOpenAI
        from pydantic_ai.models.openai import OpenAIChatModel, OpenAIChatModelSettings
        from pydantic_ai.providers.openai import OpenAIProvider

        # Local servers ignore the key; the OpenAI client wants one. No client retries: a timed-out request must count
        # as `timeout`, not be sent again unseen. Low reasoning effort: a reasoning model on this Mac (inkling-2-mini,
        # ~6 tokens/s) answers in about 50 s instead of about 90 s; other models ignore the setting.
        client = AsyncOpenAI(base_url=f'{url}/v1', api_key='local', max_retries=0)
        provider = OpenAIProvider(openai_client=client)
        settings = OpenAIChatModelSettings(openai_reasoning_effort='low')
        return OpenAIChatModel(choice.name, provider=provider, settings=settings), None

    from .keychain import mistral_api_key

    key = (api_key or mistral_api_key)()
    if key is None:
        return None, f'no Mistral key in the Keychain (service {KEYCHAIN_SERVICE}, account {KEYCHAIN_ACCOUNT})'
    from pydantic_ai.models.mistral import MistralModel
    from pydantic_ai.providers.mistral import MistralProvider

    return MistralModel(choice.name, provider=MistralProvider(api_key=key)), None
