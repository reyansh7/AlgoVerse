"""AlgoVerse Python SDK — emit Trace v0.1 JSON from instrumented algorithms."""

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
    "apply_story",
    "validate_story",
    "__version__",
]
__version__ = "0.1.0"
