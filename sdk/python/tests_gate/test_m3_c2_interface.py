"""C2 (backend interface) is frozen at M3: both backends expose exactly the
documented surface, so the session layer cannot depend on either one."""

from __future__ import annotations

import inspect
import sys

import pytest

pytestmark = pytest.mark.skipif(sys.version_info < (3, 11), reason="tracing needs CPython 3.11+")

KWARGS = {"detail": "lines", "max_depth": 3, "max_items": 1000, "str_len": 200, "max_events": 2_000_000,
          "checkpoint_every": 4096, "max_bytes": None}


def _backends():
    from algoverse.tracing.monitoring import MonitoringBackend
    from algoverse.tracing.settrace import SettraceBackend

    return [MonitoringBackend, SettraceBackend]


@pytest.mark.parametrize("i", [0, 1])
def test_backend_surface_is_the_frozen_c2_interface(i):
    from algoverse.ir import EventLog

    B = _backends()[i]
    assert B.BACKEND_NAME in ("sys.monitoring", "settrace")
    assert isinstance(B.capabilities, list) and all(isinstance(c, str) for c in B.capabilities)
    for k in ("frames", "lines", "branches", "var.set", "exceptions"):
        assert k in B.capabilities
    params = inspect.signature(B.__init__).parameters
    for k, default in KWARGS.items():
        assert k in params and params[k].kind is inspect.Parameter.KEYWORD_ONLY
        assert params[k].default == default, k
    for m, args in (("start", ["attach_frame"]), ("stop", ["attach_frame"]),
                    ("detach_for_timeout", ["seconds"]), ("checkpoint", [])):
        sig = inspect.signature(getattr(B, m))
        assert [p for p in sig.parameters if p != "self"] == args, m
    b = B(EventLog())
    assert b.failed is False and b.error is None and b.stopped_for_limit is False and b.degraded is False


def test_settrace_declares_what_it_reconstructs():
    from algoverse.tracing.settrace import SettraceBackend

    assert "exc.reraise:reconstructed" in SettraceBackend.capabilities
