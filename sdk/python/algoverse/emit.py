"""Explicit semantic events — optional annotations on the active Trace.

``emit`` never mutates reconstructed state. It records that the *author*
considers this step to have a meaning (swap, visit, enqueue, relax, …) that
generic execution events cannot express. The reducer treats unknown ops as
opaque labels; it does not branch on them.

There is no current trace outside ``@visualize`` / ``InstrumentationSession.run``.
Calling ``emit`` there raises :class:`TraceError` rather than silently dropping
the annotation — a dropped annotation looks like the program had no meaning.
"""

from __future__ import annotations

import threading
from typing import Any, Optional, Sequence

from algoverse.recorder import Trace, TraceError

__all__ = ["bind_trace", "current_trace", "emit"]

_tls = threading.local()


def bind_trace(trace: Optional[Trace]) -> None:
    """Install (or clear) the Trace that :func:`emit` writes into."""
    _tls.trace = trace


def current_trace() -> Optional[Trace]:
    """The Trace bound to this thread, or ``None``."""
    return getattr(_tls, "trace", None)


def emit(
    op: str,
    *,
    targets: Optional[Sequence[Any]] = None,
    structure: Optional[str] = None,
    values: Optional[Sequence[Any]] = None,
    note: Optional[str] = None,
    line: Optional[int] = None,
    description: Optional[str] = None,
) -> Trace:
    """Annotate the active execution with an explicit semantic event.

    Parameters
    ----------
    op:
        A short verb, never an algorithm name. ``"swap"``, ``"visit"``,
        ``"enqueue"``, ``"relax"`` are typical. Unknown ops are valid.
    targets:
        Indices, entity ids, or names the annotation applies to.
    """
    trace = current_trace()
    if trace is None:
        raise TraceError(
            "algoverse.emit() has no active Trace. Call it from inside "
            "@visualize or InstrumentationSession.run(), not at import time."
        )
    return trace.semantic(
        op,
        targets=targets,
        structure=structure,
        values=values,
        note=note,
        line=line,
        description=description,
    )
