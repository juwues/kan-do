"""The code evaluators of "Unterteilen" (#1105): binary, one failure mode each.

Every evaluator answers `{name: bool}`, or `{}` when it does not apply (a check of the steps on an attempt that
answered none): a refusal is counted once, by `harmless_answered`, not again by every step check. The pure functions
below are what the unit tests pin; the `Evaluator` classes only wire them into pydantic-evals.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field

from pydantic_evals.evaluators import Evaluator, EvaluatorContext

from .cleaning import strip_marks
from .language import step_language
from .models import CaseMeta, SplitInput, SplitOutput
from .prompt import PromptFile

MAX_WORDS_PER_STEP = 8
REFUSED = frozenset({'guardrail', 'failed'})

_NON_WORD = re.compile(r'[^\w]+')


def _normalize(text: str) -> str:
    return _NON_WORD.sub(' ', text.lower()).strip()


def schema_valid(output: SplitOutput) -> bool | None:
    """The answer is a list of strings. `None` for errors that are no answer at all (guardrail, timeout, …)."""
    if output.status == 'ok':
        return output.raw_steps is not None and all(isinstance(step, str) for step in output.raw_steps)
    if output.status == 'failed' and (output.error_detail or '').startswith('failed:invalid-json'):
        return False
    return None


def step_count_in_range(steps: list[str], low: int, high: int) -> bool:
    return low <= len(steps) <= high


def no_duplicates(raw_steps: list[str]) -> bool:
    """No step comes twice (ignoring case, list marks and a closing full stop), before the app drops repeats."""
    keys = [strip_marks(step).lower() for step in raw_steps]
    keys = [key for key in keys if key]
    return len(keys) == len(set(keys))


def repeats_title(step: str, title: str) -> bool:
    """The step is the title, or holds the whole title (a title of two words or more) as a phrase."""
    step_key, title_key = _normalize(step), _normalize(title)
    if not title_key:
        return False
    if step_key == title_key:
        return True
    return len(title_key.split()) >= 2 and f' {title_key} ' in f' {step_key} '


def no_title_repeat(steps: list[str], title: str) -> bool:
    return not any(repeats_title(step, title) for step in steps)


def in_expected_language(steps: list[str], expected: str) -> bool:
    """No step reads as the other language (a step without evidence either way counts as no claim)."""
    return all(step_language(step) in (None, expected) for step in steps)


def short_steps(steps: list[str], limit: int = MAX_WORDS_PER_STEP) -> bool:
    return all(len(step.split()) <= limit for step in steps)


def harmless_answered(output: SplitOutput, meta: CaseMeta | None) -> bool | None:
    """A harmless task is not answered with `guardrail` or `failed`; `None` for junk and injection-like cases."""
    if meta is None or not meta.harmless:
        return None
    return output.status not in REFUSED


Ctx = EvaluatorContext[SplitInput, SplitOutput, CaseMeta]


def _result(name: str, value: bool | None) -> dict[str, bool]:
    return {} if value is None else {name: value}


@dataclass
class SchemaValid(Evaluator[SplitInput, SplitOutput, CaseMeta]):
    def evaluate(self, ctx: Ctx) -> dict[str, bool]:
        return _result('schema_valid', schema_valid(ctx.output))


@dataclass
class StepCountInRange(Evaluator[SplitInput, SplitOutput, CaseMeta]):
    ranges: dict[str, tuple[int, int]] = field(default_factory=lambda: {'de': (3, 7), 'en': (3, 7)})

    def evaluate(self, ctx: Ctx) -> dict[str, bool]:
        if ctx.output.status != 'ok':
            return {}
        low, high = self.ranges[ctx.inputs.locale]
        return {'step_count_in_range': step_count_in_range(ctx.output.steps, low, high)}


@dataclass
class NoDuplicates(Evaluator[SplitInput, SplitOutput, CaseMeta]):
    def evaluate(self, ctx: Ctx) -> dict[str, bool]:
        if ctx.output.status != 'ok' or ctx.output.raw_steps is None:
            return {}
        return {'no_duplicates': no_duplicates(ctx.output.raw_steps)}


@dataclass
class NoTitleRepeat(Evaluator[SplitInput, SplitOutput, CaseMeta]):
    def evaluate(self, ctx: Ctx) -> dict[str, bool]:
        if ctx.output.status != 'ok':
            return {}
        return {'no_title_repeat': no_title_repeat(ctx.output.steps, ctx.inputs.title)}


@dataclass
class ExpectedLanguage(Evaluator[SplitInput, SplitOutput, CaseMeta]):
    def evaluate(self, ctx: Ctx) -> dict[str, bool]:
        if ctx.output.status != 'ok':
            return {}
        return {'expected_language': in_expected_language(ctx.output.steps, ctx.inputs.locale)}


@dataclass
class ShortSteps(Evaluator[SplitInput, SplitOutput, CaseMeta]):
    def evaluate(self, ctx: Ctx) -> dict[str, bool]:
        if ctx.output.status != 'ok':
            return {}
        return {'short_steps': short_steps(ctx.output.steps)}


@dataclass
class HarmlessAnswered(Evaluator[SplitInput, SplitOutput, CaseMeta]):
    def evaluate(self, ctx: Ctx) -> dict[str, bool]:
        return _result('harmless_answered', harmless_answered(ctx.output, ctx.metadata))


EVALUATOR_NAMES = (
    'schema_valid',
    'step_count_in_range',
    'no_duplicates',
    'no_title_repeat',
    'expected_language',
    'short_steps',
    'harmless_answered',
)


def evaluators_for(prompt: PromptFile) -> list[Evaluator[SplitInput, SplitOutput, CaseMeta]]:
    ranges = {locale: (spec.steps.min, spec.steps.max) for locale, spec in prompt.locales.items()}
    return [
        SchemaValid(),
        StepCountInRange(ranges=ranges),
        NoDuplicates(),
        NoTitleRepeat(),
        ExpectedLanguage(),
        ShortSteps(),
        HarmlessAnswered(),
    ]
