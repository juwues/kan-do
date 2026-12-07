"""Python port of `clean_steps` (`src-tauri/src/apple_intelligence.rs`), for the baseline task only.

The on-device task never uses it: the runner prints the app's own cleaned steps. The baseline is never shipped, so a
port is acceptable (design doc, component 3); `tests/test_cleaning.py` mirrors the Rust tests.
"""

MAX_STEPS = 7

_LEADING_MARKS = ('-', '*', '•')


def strip_marks(entry: str) -> str:
    text = entry.strip()
    while text and (text[0] in _LEADING_MARKS or text[0].isspace()):
        text = text[1:]
    text = text.strip()
    if text.endswith('.') and not text[:-1].endswith('.'):
        text = text[:-1].rstrip()
    return text


def clean_steps(raw: list[str]) -> list[str]:
    """The steps as the app adds them: trimmed, list marks and one closing full stop cut, empty ones and repeats
    (ignoring case) dropped, at most seven."""
    seen: set[str] = set()
    steps: list[str] = []
    for entry in raw:
        title = strip_marks(entry)
        key = title.lower()
        if not title or key in seen:
            continue
        seen.add(key)
        steps.append(title)
        if len(steps) == MAX_STEPS:
            break
    return steps
