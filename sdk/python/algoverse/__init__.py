"""AlgoVerse Python SDK — emit Trace IR JSON from instrumented programs."""

from .emit import emit
from .instrument import (
    InstrumentationSession,
    TraceArray,
    TraceStructure,
    VisualizedFunction,
    visualize,
)
from .recorder import Trace, TraceError
from .story import apply_story, validate_story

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
    "Recording",
    "TraceTimeout",
    "animate",
]
__version__ = "0.2.0"


def __getattr__(name):  # PEP 562: keep `import algoverse` cost unchanged for the new API
    if name in ("trace", "run", "animate", "annotate", "Recording", "TraceTimeout"):
        from .tracing import api as _api

        value = getattr(_api, name)
        globals()[name] = value
        return value
    raise AttributeError(f"module 'algoverse' has no attribute {name!r}")
