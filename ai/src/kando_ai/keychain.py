"""The Mistral API key (only for a second model `mistral:<model>`), from the macOS Keychain only (ADR 007):
never git, never a file.

The user stores it once (`docs/ai/README.md` "Manual setup"):
`security add-generic-password -U -s kan-do-ai-eval -a mistral -w`
"""

from __future__ import annotations

import shutil
import subprocess

KEYCHAIN_SERVICE = 'kan-do-ai-eval'
KEYCHAIN_ACCOUNT = 'mistral'


def mistral_api_key() -> str | None:
    """The key, or `None` when there is no Keychain (Linux) or no entry."""
    if shutil.which('security') is None:
        return None
    result = subprocess.run(
        ['security', 'find-generic-password', '-s', KEYCHAIN_SERVICE, '-a', KEYCHAIN_ACCOUNT, '-w'],
        capture_output=True,
        text=True,
        check=False,
    )
    key = result.stdout.strip()
    return key if result.returncode == 0 and key else None
