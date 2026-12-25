"""The SDK's own messages to the user, on stderr."""

from __future__ import annotations

import sys


def notice(msg: str) -> None:
    """``algoverse: msg``. A message that cannot be written must not end the run."""
    try:
        sys.stderr.write(f"algoverse: {msg}\n")
    except Exception:  # noqa: BLE001, S110 - a traced program may have replaced sys.stderr with anything
        pass
