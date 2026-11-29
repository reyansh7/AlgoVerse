"""Observation-first tracing backends (ADR-0001, contract C2).

Backend interface (provisional until M3 freezes C2)::

    backend = Backend(log, options)
    backend.start(attach_frame=None)  # enable hooks on the current thread
    backend.stop()                    # disable hooks, restore state, flush
    backend.failed                    # True if the backend failed open
    backend.capabilities              # list[str], recorded in the IR header

Backends append IR v1 events (dicts) to an ``algoverse.ir.EventLog``. They
never wrap, proxy, copy or rebind user objects, never write ``f_locals`` /
``f_globals`` and never call user-defined Python code.
"""

from __future__ import annotations

import sys


def select_backend_name() -> str:
    if sys.implementation.name != "cpython":
        return "unsupported"
    if sys.version_info >= (3, 12):
        return "sys.monitoring"
    return "settrace-stub"
