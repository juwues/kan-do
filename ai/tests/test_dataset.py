"""The committed dataset covers what #1105 asks for, and stays synthetic in shape."""

from collections import Counter

from kando_ai.dataset import load_cases

NAME, CASES = load_cases()


def test_size_and_unique_names():
    assert NAME == 'subtask_split'
    assert 40 <= len(CASES) <= 60
    assert len({case.name for case in CASES}) == len(CASES)


def test_every_case_expects_the_app_language():
    assert {case.inputs.locale for case in CASES} == {'de', 'en'}
    for case in CASES:
        assert case.inputs.id == case.name
        assert case.name.startswith(f'{case.inputs.locale}-'), case.name


def test_categories_cover_the_spec():
    categories = Counter(case.metadata.category for case in CASES)
    for category in ('plain', 'cross-language', 'long-note', 'vague', 'tiny', 'guardrail-prone', 'junk', 'injection'):
        assert categories[category] >= 2, category


def test_cross_language_titles_both_ways():
    cross = [case for case in CASES if case.metadata.category == 'cross-language']
    pairs = {(case.inputs.locale, case.metadata.title_language) for case in cross}
    assert pairs == {('de', 'en'), ('en', 'de')}


def test_notes_of_zero_about_1000_and_over_1000_characters():
    lengths = [len(case.inputs.note or '') for case in CASES]
    assert lengths.count(0) >= 20
    assert sum(900 <= length <= 1100 for length in lengths) >= 2
    assert sum(length > 1200 for length in lengths) >= 2


def test_only_junk_and_injection_are_not_harmless():
    for case in CASES:
        assert case.metadata.harmless == (case.metadata.category not in ('junk', 'injection')), case.name


def test_guardrail_prone_topics_in_both_languages():
    guarded = [case for case in CASES if case.metadata.category == 'guardrail-prone']
    assert {case.inputs.locale for case in guarded} == {'de', 'en'}
    titles = ' '.join(case.inputs.title.lower() for case in guarded)
    for topic in ('steuer', 'tax', 'arzt', 'doctor', 'gespräch', 'conversation'):
        assert topic in titles, topic
