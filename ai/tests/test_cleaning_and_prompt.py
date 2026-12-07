"""The Python ports of the app's request rules (`src-tauri/src/apple_intelligence.rs`) and the prompt file."""

import json

import pytest

from kando_ai.cleaning import MAX_STEPS, clean_steps
from kando_ai.paths import PROMPT_FILE
from kando_ai.prompt import (
    MAX_NOTE_CHARS,
    InvalidRequest,
    load_prompt,
    prompt_hash,
    request_locale,
    request_message,
    request_text,
)


def test_clean_steps_trims_drops_empty_and_repeated():
    # The same case as the Rust test `clean_steps_trims_drops_empty_and_repeated`.
    raw = ['  Unterlagen sammeln ', '', '- Formular öffnen.', 'unterlagen sammeln.', '   ', 'Warten...']
    assert clean_steps(raw) == ['Unterlagen sammeln', 'Formular öffnen', 'Warten...']


def test_clean_steps_keeps_at_most_seven():
    assert len(clean_steps([f'Schritt {n}' for n in range(1, 11)])) == MAX_STEPS


def test_clean_steps_cuts_bullets_and_stars():
    assert clean_steps(['• Erstens', '* Zweitens', '-  Drittens.']) == ['Erstens', 'Zweitens', 'Drittens']


def test_request_locale_is_english_or_german():
    assert request_locale('en') == 'en'
    assert request_locale('en-US') == 'en'
    assert request_locale('de') == 'de'
    assert request_locale('fr') == 'de'
    assert request_locale(None) == 'de'


def test_request_text_cuts_and_refuses_bad_input():
    title, note = request_text('  Steuer  ', 'x' * (MAX_NOTE_CHARS + 50))
    assert title == 'Steuer'
    assert len(note) == MAX_NOTE_CHARS
    with pytest.raises(InvalidRequest):
        request_text('   ', None)
    with pytest.raises(InvalidRequest):
        request_text('a\0b', None)


def test_request_message_matches_the_swift_bridge():
    prompt, _ = load_prompt()
    de = prompt.for_locale('de')
    assert request_message(de, 'Steuer', '') == 'Aufgabe: Steuer'
    assert request_message(de, 'Steuer', 'Bis Juli') == 'Aufgabe: Steuer\nNotiz: Bis Juli'
    assert request_message(prompt.for_locale('en-GB'), 'Taxes', '') == 'Task: Taxes'


def test_prompt_hash_is_sha256_of_the_raw_bytes():
    _, digest = load_prompt()
    assert digest == prompt_hash(PROMPT_FILE.read_bytes())
    assert len(digest) == 64


def test_prompt_file_has_both_locales_and_a_version():
    data = json.loads(PROMPT_FILE.read_text(encoding='utf-8'))
    prompt, _ = load_prompt()
    assert prompt.version == data['version']
    assert set(prompt.locales) == {'de', 'en'}
