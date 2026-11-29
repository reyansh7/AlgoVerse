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
]
__version__ = "0.2.0"
