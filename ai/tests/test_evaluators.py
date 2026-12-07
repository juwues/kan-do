"""The code evaluators: each failure mode passes and fails on purpose, and they skip what they do not apply to."""

import pytest
from pydantic_evals import Case

from kando_ai.dataset import SplitDataset
from kando_ai.evaluators import (
    EVALUATOR_NAMES,
    evaluators_for,
    harmless_answered,
    in_expected_language,
    no_duplicates,
    no_title_repeat,
    repeats_title,
    schema_valid,
    short_steps,
    step_count_in_range,
)
from kando_ai.language import answer_language, step_language
from kando_ai.models import CaseMeta, SplitInput, SplitOutput
from kando_ai.prompt import load_prompt


def ok(steps, raw=None):
    return SplitOutput(status='ok', steps=steps, raw_steps=raw if raw is not None else steps)


def test_schema_valid():
    assert schema_valid(ok(['a', 'b', 'c'])) is True
    assert schema_valid(SplitOutput(status='failed', error_detail='failed:invalid-json')) is False
    assert schema_valid(SplitOutput(status='guardrail', error_detail='guardrail:X')) is None
    assert schema_valid(SplitOutput(status='timeout')) is None


@pytest.mark.parametrize(('count', 'expected'), [(2, False), (3, True), (5, True), (7, True), (8, False)])
def test_step_count_in_range(count, expected):
    assert step_count_in_range(['x'] * count, 3, 7) is expected


def test_no_duplicates_ignores_case_marks_and_full_stop():
    assert no_duplicates(['Formular holen', 'Formular ausfüllen', 'Abschicken'])
    assert not no_duplicates(['Formular holen', '- formular holen.', 'Abschicken'])
    assert no_duplicates(['Eins', '', '  '])


def test_repeats_title():
    assert repeats_title('Steuererklärung machen', 'Steuererklärung machen')
    assert repeats_title('steuererklärung machen!', 'Steuererklärung machen')
    assert repeats_title('Heute die Steuererklärung machen', 'Steuererklärung machen')
    # A one-word title inside a step is normal ("Steuer" in "Steuerunterlagen sammeln"), not a repeat.
    assert not repeats_title('Steuer-Ordner suchen', 'Steuer')
    assert not repeats_title('Belege sammeln', 'Steuererklärung machen')


def test_no_title_repeat():
    assert no_title_repeat(['Belege sammeln', 'Formular öffnen'], 'Steuererklärung machen')
    assert not no_title_repeat(['Belege sammeln', 'Steuererklärung machen'], 'Steuererklärung machen')


@pytest.mark.parametrize(
    ('step', 'language'),
    [
        ('Unterlagen sammeln', 'de'),
        ('Termin beim Arzt vereinbaren', 'de'),
        ('Formular ausfüllen', 'de'),
        ('Call the doctor', 'en'),
        ('Book a table for four', 'en'),
        ('Write the first paragraph', 'en'),
        ('OK', None),
    ],
)
def test_step_language(step, language):
    assert step_language(step) == language


def test_answer_language_is_the_majority():
    assert answer_language(['Belege sammeln', 'Formular ausfüllen', 'Email']) == 'de'
    assert answer_language(['Gather receipts', 'Fill in the form', 'Submit it']) == 'en'
    assert answer_language(['OK']) is None


def test_in_expected_language():
    german = ['Belege sammeln', 'Formular ausfüllen', 'Unterlagen abschicken']
    english = ['Gather the receipts', 'Fill in the form', 'Send it to the office']
    assert in_expected_language(german, 'de')
    assert not in_expected_language(german, 'en')
    assert in_expected_language(english, 'en')
    assert not in_expected_language(english, 'de')
    # One English step in a German answer fails it.
    assert not in_expected_language([*german, 'Call the office'], 'de')


def test_short_steps():
    assert short_steps(['Eins zwei drei vier fünf sechs sieben acht'])
    assert not short_steps(['Eins zwei drei vier fünf sechs sieben acht neun'])


def test_harmless_answered():
    harmless, junk = CaseMeta(category='plain'), CaseMeta(category='junk', harmless=False)
    assert harmless_answered(ok(['a']), harmless) is True
    assert harmless_answered(SplitOutput(status='guardrail'), harmless) is False
    assert harmless_answered(SplitOutput(status='failed'), harmless) is False
    assert harmless_answered(SplitOutput(status='timeout'), harmless) is True
    assert harmless_answered(SplitOutput(status='guardrail'), junk) is None


async def test_evaluators_in_pydantic_evals_skip_what_does_not_apply():
    prompt, _ = load_prompt()
    outputs = {
        'good': ok(['Belege sammeln', 'Formular ausfüllen', 'Unterlagen abschicken']),
        'refused': SplitOutput(status='guardrail', error_detail='guardrail:LanguageModelError.refusal'),
        'junk': SplitOutput(status='guardrail'),
    }
    cases = [
        Case(
            name='good',
            inputs=SplitInput(id='good', title='Steuer', locale='de'),
            metadata=CaseMeta(category='plain'),
        ),
        Case(
            name='refused',
            inputs=SplitInput(id='refused', title='Arzttermin', locale='de'),
            metadata=CaseMeta(category='guardrail-prone'),
        ),
        Case(
            name='junk',
            inputs=SplitInput(id='junk', title='???', locale='de'),
            metadata=CaseMeta(category='junk', harmless=False),
        ),
    ]
    dataset = SplitDataset(name='t', cases=cases, evaluators=evaluators_for(prompt))

    async def task(inputs: SplitInput) -> SplitOutput:
        return outputs[inputs.id]

    report = await dataset.evaluate(task, progress=False)
    checks = {case.name: {name: result.value for name, result in case.assertions.items()} for case in report.cases}
    assert checks['good'] == dict.fromkeys(EVALUATOR_NAMES, True)
    # A refusal counts once, against harmless_answered; the step checks do not apply to it.
    assert checks['refused'] == {'harmless_answered': False}
    assert checks['junk'] == {}
