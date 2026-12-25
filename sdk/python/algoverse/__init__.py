"""AlgoVerse Python SDK — emit Trace IR JSON from instrumented programs.

Import is deliberately cheap: public names are resolved on first access
(PEP 562). ``import algoverse`` must not pull the legacy visualizer, the
AST rewriter, or the HTTP viewer.
"""

from __future__ import annotations

import sys

__version__ = "0.2.0b2"

__all__ = [
    "Trace",
    "TraceError",
    "InstrumentationSession",
    "TraceArray",
    "TraceStructure",
    "VisualizedFunction",
    "visualize",
    "emit",
    "apply_story",
    "validate_story",
    "__version__",
    "trace",
    "run",
    "annotate",
    "check",
    "Recording",
    "TraceTimeout",
    "animate",
]

# Under ``python -m`` the current folder is first on the path while this runs: a file there named
# like a module needed below (``json.py``) must not be imported in its place.
_cwd = sys.path.pop(0) if sys.argv[:1] == ["-m"] and sys.path and not sys.flags.safe_path else None
try:
    # ``emit`` is both a submodule and a public function. ``from algoverse import
    # emit`` would bind the module unless the function is assigned here first.
    from .emit import emit  # noqa: F401
finally:
    if _cwd is not None:
        sys.path.insert(0, _cwd)
del _cwd

# Lazy attribute map: (module, attr) relative to this package.
_LAZY: dict[str, tuple[str, str]] = {
    "Trace": (".recorder", "Trace"),
    "TraceError": (".recorder", "TraceError"),
    "InstrumentationSession": (".instrument.session", "InstrumentationSession"),
    "TraceArray": (".instrument.structures.array", "TraceArray"),
    "TraceStructure": (".instrument.structures.base", "TraceStructure"),
    "VisualizedFunction": (".instrument.visualize", "VisualizedFunction"),
    "visualize": (".instrument.visualize", "visualize"),
    "apply_story": (".story", "apply_story"),
    "validate_story": (".story", "validate_story"),
    "trace": (".tracing.api", "trace"),
    "run": (".tracing.api", "run"),
    "annotate": (".tracing.api", "annotate"),
    "check": (".tracing.api", "check"),
    "Recording": (".tracing.api", "Recording"),
    "TraceTimeout": (".tracing.api", "TraceTimeout"),
    "animate": (".tracing.api", "animate"),
}


def __getattr__(name: str):  # PEP 562
    target = _LAZY.get(name)
    if target is None:
        raise AttributeError(f"module 'algoverse' has no attribute {name!r}")
    mod_name, attr = target
    from importlib import import_module

    value = getattr(import_module(mod_name, __name__), attr)
    globals()[name] = value
    return value


def __dir__() -> list[str]:
    return sorted(set(globals()) | set(__all__))
