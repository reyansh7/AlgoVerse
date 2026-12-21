"""Loops whose body shares the header's line: Python's LINE event fires once for them."""
from __future__ import annotations

import re

_PYTHON = re.compile(r"^\s*(?:async\s+)?(?:for|while)\b.*:\s*[^\s#]")


def python_one_line_loop(line: str) -> bool:
    return _PYTHON.match(line) is not None
