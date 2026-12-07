"""Task `baseline` with Pydantic AI's test models: never a real call."""

import pytest
from pydantic_ai.exceptions import ContentFilterError
from pydantic_ai.messages import ModelMessage, ModelRequest, ModelResponse, TextPart, ToolCallPart, UserPromptPart
from pydantic_ai.models.function import AgentInfo, FunctionModel
from pydantic_ai.models.test import TestModel

from kando_ai.baseline import Baseline, answer_type
from kando_ai.models import SplitInput
from kando_ai.prompt import load_prompt

PROMPT, _ = load_prompt()


def answering(steps: list[str], seen: list[str] | None = None):
    def respond(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        if seen is not None:
            for message in messages:
                if isinstance(message, ModelRequest):
                    seen.extend(part.content for part in message.parts if isinstance(part, UserPromptPart))
                    seen.append(message.instructions or '')
        return ModelResponse(parts=[ToolCallPart(info.output_tools[0].name, {'steps': steps})])

    return respond


def test_answer_type_is_the_generable_schema():
    schema = answer_type('Kleine Schritte', 3, 7).model_json_schema()
    assert schema['title'] == 'SuggestedSteps'
    steps = schema['properties']['steps']
    assert (steps['minItems'], steps['maxItems'], steps['description']) == (3, 7, 'Kleine Schritte')


async def test_sends_the_app_request_and_cleans_the_answer():
    seen: list[str] = []
    raw = ['- Belege sammeln.', 'belege sammeln', 'Formular öffnen', 'Abschicken']
    baseline = Baseline(PROMPT, FunctionModel(answering(raw, seen)), os_build='26A5421a')
    output = await baseline.task(SplitInput(id='c', title='  Steuer  ', note='Bis Juli', locale='de'))
    assert 'Aufgabe: Steuer\nNotiz: Bis Juli' in seen
    assert PROMPT.locales['de'].instructions in seen
    assert output.status == 'ok'
    assert output.raw_steps == raw
    assert output.steps == ['Belege sammeln', 'Formular öffnen', 'Abschicken']
    assert (output.attempt, output.prompt_version, output.os_build) == (1, PROMPT.version, '26A5421a')
    second = await baseline.task(SplitInput(id='c', title='Steuer', locale='de'))
    assert second.attempt == 2


async def test_english_app_gets_english_instructions():
    seen: list[str] = []
    baseline = Baseline(PROMPT, FunctionModel(answering(['Gather', 'Fill', 'Send'], seen)))
    await baseline.task(SplitInput(id='e', title='Taxes', locale='en'))
    assert 'Task: Taxes' in seen
    assert PROMPT.locales['en'].instructions in seen


async def test_with_the_test_model():
    baseline = Baseline(PROMPT, TestModel(custom_output_args={'steps': ['Eins', 'Zwei', 'Drei']}))
    output = await baseline.task(SplitInput(id='t', title='Umzug', locale='de'))
    assert output.status == 'ok'
    assert output.steps == ['Eins', 'Zwei', 'Drei']


async def test_too_few_steps_twice_is_failed_invalid_json():
    baseline = Baseline(PROMPT, FunctionModel(answering(['Nur einer'])))
    output = await baseline.task(SplitInput(id='f', title='Umzug', locale='de'))
    assert output.status == 'failed'
    assert output.error_detail.startswith('failed:invalid-json')
    assert output.raw_steps is None


async def test_a_content_filter_is_guardrail():
    def refuse(messages, info):
        raise ContentFilterError('blocked', body=None)

    output = await Baseline(PROMPT, FunctionModel(refuse)).task(SplitInput(id='g', title='X', locale='de'))
    assert output.status == 'guardrail'
    assert output.error_detail == 'guardrail:ContentFilterError'


async def test_repeats_only_is_empty():
    output = await Baseline(PROMPT, FunctionModel(answering(['.', ' ', '-']))).task(
        SplitInput(id='h', title='X', locale='de')
    )
    assert output.status == 'empty'


@pytest.mark.parametrize('title', ['   ', 'a\0b'])
async def test_invalid_request_never_calls_the_model(title):
    def never(messages, info):
        raise AssertionError('no request expected')

    output = await Baseline(PROMPT, FunctionModel(never)).task(SplitInput(id='i', title=title, locale='de'))
    assert output.status == 'invalid-request'


async def test_native_output_for_local_servers_reads_the_json_answer():
    def respond(messages, info: AgentInfo) -> ModelResponse:
        assert info.output_tools == []  # the schema goes as the response format, not as a tool
        return ModelResponse(parts=[TextPart('{"steps": ["Eins", "Zwei", "Drei"]}')])

    baseline = Baseline(PROMPT, FunctionModel(respond), native_output=True)
    output = await baseline.task(SplitInput(id='n', title='Umzug', locale='de'))
    assert output.status == 'ok'
    assert output.steps == ['Eins', 'Zwei', 'Drei']
