"""A small German-or-English guess for short imperative steps, without a model or a download.

Each step scores German and English evidence: umlauts and ß, function words, a German infinitive at the end of the
step ("Unterlagen sammeln"), an English imperative verb at the start ("Call the office"). A step without evidence is
`None` (no claim). It is a check for the obvious failure (a whole answer in the other language), not a detector for
mixed single words; a judge in #1107 may replace it.
"""

from __future__ import annotations

import re
from typing import Literal

Language = Literal['de', 'en']

_WORD = re.compile(r"[a-zäöüß']+", re.IGNORECASE)

_DE_WORDS = frozenset(
    """
    der die das den dem des ein eine einen einem einer und oder mit für auf zu zum zur von vom im ins am an aus bei
    nach über unter vor alle allen nicht kein keine sich dein deine deinen deinem ihr ihre ist sind wie was wer
    welche welchen dass ob noch schon bis durch gegen ohne um
    """.split()
)

_EN_WORDS = frozenset(
    """
    the a an and or with for to of on at from by your you all it its this that these those into about up out
    is are be what which who how not no any each every new
    """.split()
)

_EN_VERBS = frozenset(
    """
    add ask book buy call cancel check choose clean clear collect compare confirm contact create decide define
    download draft email fill find finish gather get give go join list look make move note open order organize
    pack pay pick plan prepare print put read reply research review save schedule send set share sign sort start
    submit take talk test tidy update upload visit wash write
    """.split()
)

_DE_CHARS = re.compile('[äöüß]', re.IGNORECASE)
_DE_INFINITIVE = re.compile(r'(?:en|ern|eln)$')


def step_language(step: str) -> Language | None:
    words = [word.lower() for word in _WORD.findall(step)]
    if not words:
        return None
    de = len(_DE_CHARS.findall(step)) + sum(word in _DE_WORDS for word in words)
    en = sum(word in _EN_WORDS for word in words)
    if len(words) >= 2 and _DE_INFINITIVE.search(words[-1]) and words[-1] not in _EN_WORDS:
        de += 1
    if words[0] in _EN_VERBS:
        en += 1
    if de > en:
        return 'de'
    if en > de:
        return 'en'
    return None


def answer_language(steps: list[str]) -> Language | None:
    """The language most steps show evidence of; `None` when no step shows any, or it is a tie."""
    votes = [lang for lang in map(step_language, steps) if lang]
    de, en = votes.count('de'), votes.count('en')
    if de > en:
        return 'de'
    if en > de:
        return 'en'
    return None
