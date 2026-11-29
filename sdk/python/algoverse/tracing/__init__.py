"""Observation-first tracing backends (ADR-0001, contract C2).

C2 backend interface, FROZEN at M3 (v1). Changes after M3 are additive only;
see ``docs/architecture/backend-interface.md``::

    backend = Backend(log, *, detail="lines"|"structure", max_depth=3,
                      max_items=1000, str_len=200, max_events=2_000_000,
                      checkpoint_every=4096, max_bytes=None)
    Backend.capabilities: list[str]  # recorded verbatim in the IR header
    Backend.BACKEND_NAME: str        # "sys.monitoring" | "settrace"
    backend.start(attach_frame=None) -> bool   # hooks on the calling thread only
    backend.stop(attach_frame=None) -> None    # hooks off, state restored, flushed
    backend.detach_for_timeout(seconds) -> None  # only the opt-in timeout calls it
    backend.failed: bool             # failed open; the program kept running
    backend.error: BaseException | None
    backend.stopped_for_limit: bool  # a limit or the timeout ended recording
    backend.degraded: bool           # line detail dropped at 3/4 of a limit
    backend.checkpoint() -> None     # full reconstructed state event

Backends append IR v1 events (dicts) to an ``algoverse.ir.EventLog``. Every
backend for every supported runtime emits the SAME IR v1 event kinds with the
same meaning; a backend that cannot observe something records it as
``reconstructed`` (and lists ``<kind>:reconstructed`` in ``capabilities``) or
emits a ``gap``. Backends never wrap, proxy, copy or rebind user objects, never
write ``f_locals`` / ``f_globals``, never call user-defined Python code, never
end or alter the program because of a capture limit, and never drop events
without a ``gap``.
"""

from __future__ import annotations

import os
import sys


def select_backend_name() -> str:
    if sys.implementation.name != "cpython":
        return "unsupported"
    # Test aid: run the 3.11 settrace backend on 3.12+ to compare both backends'
    # IR in one interpreter (tests_gate/test_m3_backends.py). Not a user option.
    if os.environ.get("ALGOVERSE_BACKEND") == "settrace" and sys.version_info >= (3, 11):
        return "settrace"
    if sys.version_info >= (3, 12):
        return "sys.monitoring"
    if sys.version_info >= (3, 11):
        return "settrace"
    return "unsupported"
