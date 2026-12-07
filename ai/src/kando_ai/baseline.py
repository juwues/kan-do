"""Task `baseline`: the same prompt on a second model through Pydantic AI, a reference for the on-device model.

The model is one setting (`second_model.py`): the model already in LM Studio on this Mac by default
(`thinkingmachines/inkling-2-mini`); another LM Studio model, Ollama or the Mistral API by configuration.
Same instructions, labels and request text as the app (`prompt.py`), an answer schema
equivalent to the app's `@Generable SuggestedSteps` (a list of strings with the `@Guide` description and count range),
and the Python port of `clean_steps`.
"""

from __future__ import annotations

import time
from collections import defaultdict

from pydantic import BaseModel, Field, create_model
from pydantic_ai import Agent, NativeOutput
from pydantic_ai.exceptions import ContentFilterError, ModelTimeoutError, UnexpectedModelBehavior
from pydantic_ai.models import Model

from .cleaning import clean_steps
from .models import SplitInput, SplitOutput
from .prompt import InvalidRequest, PromptFile, request_message, request_text

# Far longer than the app's 30 s: a local reasoning model (inkling-2-mini at about 6 tokens/s) needs 50-200 s for an
# answer, and its first request loads it into memory. A request that runs out answers `timeout` (no silent retry).
TIMEOUT_SECONDS = 300


def answer_type(description: str, low: int, high: int) -> type[BaseModel]:
    """The answer schema, named like the app's `@Generable` type so the schema title the model sees matches."""
    return create_model(
        'SuggestedSteps',
        steps=(list[str], Field(description=description, min_length=low, max_length=high)),
    )


class Baseline:
    """One agent per locale; `task` is the pydantic-evals task. `os_build` is recorded for symmetry with the runner."""

    def __init__(self, prompt: PromptFile, model: Model | str, os_build: str = '', native_output: bool = False) -> None:
        """`native_output`: ask for the schema as the response format (a local server's constrained decoding, the
        closest to the app's guided generation) instead of a tool call."""
        self.prompt = prompt
        self.os_build = os_build
        self.agents: dict[str, Agent[None, BaseModel]] = {}
        for locale, spec in prompt.locales.items():
            answer = answer_type(spec.steps.description, spec.steps.min, spec.steps.max)
            self.agents[locale] = Agent(
                model,
                output_type=NativeOutput(answer) if native_output else answer,
                instructions=spec.instructions,
                model_settings={'timeout': TIMEOUT_SECONDS},
            )
        self._attempts: defaultdict[str, int] = defaultdict(int)

    def _output(self, attempt: int, started: float, **fields) -> SplitOutput:
        latency_ms = int((time.monotonic() - started) * 1000)
        return SplitOutput(
            attempt=attempt,
            latency_ms=latency_ms,
            prompt_version=self.prompt.version,
            os_build=self.os_build,
            **fields,
        )

    async def task(self, inputs: SplitInput) -> SplitOutput:
        self._attempts[inputs.id] += 1
        attempt = self._attempts[inputs.id]
        started = time.monotonic()
        spec = self.prompt.for_locale(inputs.locale)
        try:
            title, note = request_text(inputs.title, inputs.note)
        except InvalidRequest:
            return self._output(attempt, started, status='invalid-request', error_detail='invalid-request')
        agent = self.agents[inputs.locale]
        try:
            result = await agent.run(request_message(spec, title, note))
        except ContentFilterError as error:
            return self._output(attempt, started, status='guardrail', error_detail=f'guardrail:{type(error).__name__}')
        except ModelTimeoutError:
            return self._output(attempt, started, status='timeout', error_detail='timeout')
        except UnexpectedModelBehavior as error:
            detail = f'failed:invalid-json:{type(error).__name__}'
            return self._output(attempt, started, status='failed', error_detail=detail)
        raw = list(result.output.steps)
        steps = clean_steps(raw)
        if not steps:
            return self._output(attempt, started, status='empty', raw_steps=raw, error_detail='empty')
        return self._output(attempt, started, status='ok', raw_steps=raw, steps=steps)
