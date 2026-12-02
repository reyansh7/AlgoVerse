"""Algoverse Execution IR v1 (producer side).

Spec: ``docs/architecture/ir-v1/README.md`` (contract C1). This package only
*writes* IR; it never interprets it (semantics live in the Studio worker,
ADR-0005).
"""

from .writer import IR_VERSION, EventLog, dumps_line

__all__ = ["IR_VERSION", "EventLog", "dumps_line"]
