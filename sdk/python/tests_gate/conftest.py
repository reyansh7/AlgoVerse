"""Shared fixtures for the M1 release-gate suites (transparency, honesty, security).

These suites are deliberately kept OUT of ``sdk/python/tests`` so that the
existing unittest-discover CI job keeps its current meaning. Run them with::

    cd sdk/python
    python -m pytest tests_gate -p no:cacheprovider

Many of these tests are EXPECTED TO FAIL against the current (v0.2.0) tracer.
That is the M1 baseline; see ``tests_gate/README.md`` for the ledger. Do not
weaken an assertion to make it pass; fix the tracer instead (M2/M3).
"""

from __future__ import annotations

import sys
import webbrowser
from pathlib import Path

import pytest

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))


@pytest.fixture(autouse=True)
def _no_browser_no_player(monkeypatch, tmp_path):
    """Never open a browser or spawn the detached viewer from a gate test."""
    opened: list[str] = []

    def _refuse_open(url, *args, **kwargs):  # pragma: no cover - only on regression
        opened.append(url)
        return False

    monkeypatch.setattr(webbrowser, "open", _refuse_open)
    monkeypatch.setenv("ALGOVERSE_NO_PLAYER", "1")
    monkeypatch.setenv("ALGOVERSE_TRACE_CACHE", str(tmp_path / "trace-cache.json"))
    yield
    assert not opened, f"a gate test tried to open a browser: {opened}"


@pytest.fixture(autouse=True)
def _restore_trace_hooks():
    """A tracer under test must not leave hooks behind; restore defensively."""
    before = sys.gettrace()
    yield
    after = sys.gettrace()
    if after is not before:
        sys.settrace(before)
