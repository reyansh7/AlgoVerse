"""
Apply an Algorithm Story to a Trace.

Instrumentation may capture raw semantic events; this layer rewrites them into
an educational narrative. Trace v0.1 schema is unchanged — only descriptions,
highlights, and which events remain.
"""

from __future__ import annotations

from typing import Any, Optional, Union

from algoverse.recorder import Trace
from algoverse.instrument.session import _SEMANTIC_LOCALS
from algoverse.story.profiles import PROFILES, resolve_profile
from algoverse.story.validate import StoryReport, validate_story


def _is_story_noise(event: dict[str, Any]) -> bool:
    """Bookkeeping that does not belong in the teaching narrative.

    The raw session still recorded these (honesty). The story layer is a
    filtered view: ``line`` events and non-semantic local assigns stay out.
    """
    kind = event.get("type")
    if kind == "line":
        return True
    # CPython 3.11 (and earlier) still traces list/gen/lambda frames;
    # 3.13 inlines list comps. They are real in the raw session, but they
    # are not teaching beats.
    if kind in {"call", "return"}:
        frame = (event.get("data") or {}).get("frame")
        if isinstance(frame, str) and frame.startswith("<") and frame.endswith(">"):
            return True
    if kind == "assign":
        data = event.get("data") or {}
        name = data.get("name")
        if not isinstance(name, str):
            return False
        if name in _SEMANTIC_LOCALS or name in {"array", "heap", "graph", "tree", "table", "list"}:
            return False
        # Whole-structure snapshots are teaching material (profiles turn them
        # into writes); only scalar bookkeeping assigns are dropped.
        value = data.get("value")
        if isinstance(value, (list, dict)):
            return False
        return True
    return False


def apply_story(
    trace: Trace,
    *,
    profile: Union[str, None] = "auto",
    validate: bool = True,
) -> StoryReport:
    """Transform ``trace`` events into an educational story in place.

    Parameters
    ----------
    profile:
        ``\"auto\"`` infers from ``trace.algorithm``; otherwise a known profile
        name (``bubble``, ``selection``, ``generic``, …).
    validate:
        Run the educational validator after rewriting.
    """
    raw_profile = profile or "auto"
    if raw_profile == "auto":
        resolved = resolve_profile(trace.algorithm)
    else:
        resolved = raw_profile if raw_profile in PROFILES else resolve_profile(raw_profile)

    transform = PROFILES.get(resolved) or PROFILES["generic"]
    initial = trace.metadata.get("initial") if isinstance(trace.metadata, dict) else {}
    array = initial.get("array") if isinstance(initial, dict) else None
    ctx: dict[str, Any] = {
        "algorithm": trace.algorithm,
        "array": list(array) if isinstance(array, list) else [],
        "graph": initial.get("graph") if isinstance(initial, dict) else None,
        "profile": resolved,
    }

    # Drop pure noise before profile transform (defense in depth).
    seed = [
        dict(e)
        for e in trace.to_dict()["events"]
        if not _is_story_noise(e)
    ]
    story_events = transform(seed, ctx)
    trace.replace_events(story_events)

    meta = trace.metadata
    if not isinstance(meta, dict):
        meta = {}
        trace.metadata = meta
    meta["story"] = {
        "profile": resolved,
        "purpose": "educational",
        "frames": len(story_events),
    }

    if not validate:
        return StoryReport(
            ok=True,
            warnings=[],
            errors=[],
            frame_count=len(story_events),
            profile=resolved,
        )
    return validate_story(trace, profile=resolved)
