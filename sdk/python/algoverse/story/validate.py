"""Educational validator  -  ask whether a human teacher would keep each frame."""

from __future__ import annotations

import re
from typing import Any, Optional

from algoverse.recorder import Trace


class StoryReport:
    __slots__ = ("ok", "warnings", "errors", "frame_count", "profile")

    def __init__(
        self,
        *,
        ok: bool,
        warnings: list[str],
        errors: list[str],
        frame_count: int,
        profile: str,
    ) -> None:
        self.ok = ok
        self.warnings = warnings
        self.errors = errors
        self.frame_count = frame_count
        self.profile = profile

    def __repr__(self) -> str:
        return (
            f"StoryReport(ok={self.ok}, frames={self.frame_count}, "
            f"warnings={len(self.warnings)}, errors={len(self.errors)})"
        )


_NOISE_TYPES = frozenset({"line"})
_BOOKKEEPING_NAMES = frozenset(
    {"i", "j", "k", "n", "m", "tmp", "temp", "left", "right", "mid", "lo", "hi", "p"}
)
_KNOWN_PROFILES = frozenset(
    {
        "bubble",
        "selection",
        "insertion",
        "merge",
        "quick",
        "dfs",
        "bfs",
        "dijkstra",
        "heap",
        "binary_search",
    }
)

# Core concepts that must appear in narration for each profile.
_REQUIRED_CONCEPTS: dict[str, tuple[str, ...]] = {
    "bubble": ("pass", "compare", "final"),
    "selection": ("minimum", "candidate", "prefix"),
    "insertion": ("key", "shift", "prefix"),
    "merge": ("merge", "divide", "conquer"),
    "quick": ("pivot", "partition", "conquer"),
    "bfs": ("frontier", "visit"),
    "dfs": ("visit", "backtrack"),
    "dijkstra": ("settle", "relax"),
    "heap": ("heap", "sift", "child"),
    "binary_search": ("window", "probe"),
}

_PHASE_BOUNDARY = {
    "bubble": ("pass", "final"),
    "selection": ("pass", "minimum"),
    "insertion": ("key", "insert"),
    "merge": ("merge", "divide", "conquer"),
    "quick": ("partition", "pivot", "conquer"),
    "bfs": ("visit", "frontier"),
    "dfs": ("visit", "backtrack"),
    "dijkstra": ("settle", "relax"),
    "heap": ("sift", "extract", "complete"),
    "binary_search": ("probe", "narrow", "complete"),
}


def _corpus(events: list[dict[str, Any]]) -> str:
    parts: list[str] = []
    for e in events:
        parts.append(str(e.get("description") or ""))
        phase = (e.get("data") or {}).get("phase")
        if phase:
            parts.append(str(phase))
    return " ".join(parts).lower()


def _frame_budget(n: int, profile: str) -> int:
    """Reasonable educational frame budget by input size / algorithm family."""
    if n <= 0:
        # Empty sorts are 2 frames; graph stories may still narrate a short walk.
        return 8
    base = {
        "bubble": 6 + n * n,
        "selection": 4 + n * n,
        "insertion": 4 + n * n,
        "merge": 6 + n * 8,
        "quick": 8 + n * 9,
        "bfs": 4 + n * 6,
        "dfs": 4 + n * 6,
        "dijkstra": 4 + n * 8,
        "single_number": 4 + n * 3,
        "binary_search": 4 + (n.bit_length() + 2) * 4,
        "heap": 10 + n * 8,
    }.get(profile, 8 + n * 10)
    return max(base, 8)


def validate_story(
    trace: Trace,
    *,
    profile: Optional[str] = None,
) -> StoryReport:
    """Review a Trace as an educational story, not an execution log.

    Failures (``ok=False``) are raised for contradictions, generic fallback on a
    known algorithm, missing concepts, implementation noise, bad writes,
    consecutive no-op frames, oversized stories, and missing phase boundaries.
    """
    doc = trace.to_dict()
    events = doc.get("events") or []
    meta = doc.get("metadata") or {}
    story_meta = meta.get("story") if isinstance(meta.get("story"), dict) else {}
    prof = str(profile or story_meta.get("profile") or "generic")
    initial = meta.get("initial") if isinstance(meta.get("initial"), dict) else {}
    array = initial.get("array") if isinstance(initial, dict) else []
    n = len(array) if isinstance(array, list) else 0

    warnings: list[str] = []
    errors: list[str] = []

    if not events:
        errors.append("Story is empty  -  nothing to teach.")
        return StoryReport(
            ok=False,
            warnings=warnings,
            errors=errors,
            frame_count=0,
            profile=prof,
        )

    if events[0].get("type") != "call":
        warnings.append("Story should open with a call (begin the narrative).")
    if events[-1].get("type") != "return":
        warnings.append("Story should close with a return (conclude the narrative).")

    structure_ops = {
        "compare",
        "swap",
        "write",
        "highlight",
        "struct",
        "node",
        "edge",
        "focus",
        "link",
    }
    teaching_ops = [e for e in events if e.get("type") in structure_ops]
    # Empty structures legitimately have almost no ops.
    if n > 0 and len(events) <= 2 and not teaching_ops:
        errors.append(
            "Trace is too thin (only call/return). Array reads/writes/swaps were not "
            "observed — use TraceArray indexing (not iteration copies), or enable "
            "highlight_reads / a dedicated story profile."
        )
    elif n > 0 and len(teaching_ops) == 0 and len(events) < 6:
        warnings.append(
            "Few teaching structure events — the Player may look static. "
            "Prefer mutating the tracked list via indexing."
        )

    missing_desc = 0
    noise = 0
    for e in events:
        et = e.get("type")
        if et in _NOISE_TYPES:
            noise += 1
        if et == "assign":
            name = (e.get("data") or {}).get("name")
            # Bookkeeping without a teaching description is noise. Named D&C
            # state (mid/left/right/pivot) may remain as narrated assigns.
            if name in _BOOKKEEPING_NAMES and not (e.get("description") or "").strip():
                noise += 1
        desc = e.get("description")
        if not desc or not str(desc).strip():
            missing_desc += 1

    if noise:
        errors.append(
            f"{noise} implementation-noise event(s) remain (line / loop counters)."
        )
    if missing_desc:
        errors.append(
            f"{missing_desc} frame(s) lack a teaching description (why this matters)."
        )

    algo = str(trace.algorithm).lower()
    if prof == "generic" and any(name in algo for name in _KNOWN_PROFILES):
        errors.append(
            "Known algorithm fell back to generic narration; choose its teaching profile."
        )

    # Empty-array contract
    if n == 0 and prof in {"bubble", "selection", "insertion"}:
        corpus = _corpus(events)
        if "empty" not in corpus or "already sorted" not in corpus:
            errors.append(
                "Empty-array story must say the array is empty and already sorted."
            )
        for e in events:
            if e.get("type") == "highlight":
                indices = (e.get("data") or {}).get("indices") or []
                if any(int(i) < 0 or int(i) == 0 for i in indices):
                    # index 0 is invalid when n==0
                    errors.append("Empty-array story must not highlight invalid indices.")
                    break

    if prof == "selection":
        for e in events:
            if e.get("type") != "compare":
                continue
            data = e.get("data") or {}
            values = data.get("values")
            desc = str(e.get("description") or "")
            if isinstance(values, list) and len(values) >= 2:
                candidate = f"candidate [{data.get('i')}]={values[0]}"
                current_best = f"current best [{data.get('j')}]={values[1]}"
                # Also catch reversed narration.
                reversed_wrong = (
                    f"candidate [{data.get('j')}]={values[1]}" in desc
                    and f"current best [{data.get('i')}]={values[0]}" in desc
                )
                if candidate not in desc or current_best not in desc or reversed_wrong:
                    errors.append(
                        "Selection Sort narration does not match its compared "
                        "candidate/current minimum."
                    )
                    break
            kinds = data.get("kinds") or {}
            if kinds:
                if kinds.get(str(data.get("i"))) not in {"comparing", "selected"}:
                    errors.append(
                        "Selection Sort compare must mark the candidate as comparing."
                    )
                    break
                if kinds.get(str(data.get("j"))) not in {"minimum", "selected"}:
                    errors.append(
                        "Selection Sort compare must mark the current minimum as minimum."
                    )
                    break

        for e in events:
            if e.get("type") != "swap":
                continue
            desc = str(e.get("description") or "").lower()
            # Must mention a concrete value moved into the prefix, not only indices.
            if not re.search(r"value is -?\d+|value is ['\"]?\w+", desc):
                if "smallest remaining value is" not in desc:
                    errors.append(
                        "Selection Sort swap narration must capture the minimum value "
                        "before swapping."
                    )
                    break

    writes = [e for e in events if e.get("type") == "write"]
    for e in writes:
        data = e.get("data") or {}
        i = data.get("i")
        if not isinstance(i, int) or isinstance(i, bool) or i < 0:
            errors.append("Write events require a valid non-negative array index.")
            break
        if "value" not in data:
            errors.append("Write events require a value.")
            break
        if n > 0 and i >= n:
            errors.append(f"Write index {i} is out of range for array length {n}.")
            break

    # Consecutive frames that teach nothing new
    dupes = 0
    for a, b in zip(events, events[1:]):
        if (
            a.get("type") == b.get("type")
            and a.get("data") == b.get("data")
            and a.get("description") == b.get("description")
        ):
            dupes += 1
    if dupes:
        errors.append(
            f"{dupes} consecutive frame(s) teach nothing new  -  merge or drop them."
        )

    # Structure ops need WHY narration
    structure_ops = {"compare", "swap", "highlight", "write"}
    bare = sum(
        1
        for e in events
        if e.get("type") in structure_ops
        and not (e.get("description") or "").strip()
    )
    if bare:
        errors.append(f"{bare} structure decision(s) have no WHY narration.")

    # Required concepts
    if prof in _REQUIRED_CONCEPTS and n > 0:
        corpus = _corpus(events)
        missing = [c for c in _REQUIRED_CONCEPTS[prof] if c not in corpus]
        # Allow soft synonyms
        synonyms = {
            "final": ("finalized", "locked", "complete", "sorted"),
            "prefix": ("sorted prefix", "prefix", "finalized"),
            "half": ("halves", "half", "left", "right"),
            "divide": ("divide", "split", "recurse"),
            "conquer": ("conquer", "recurse", "sub-range", "both sides"),
            "frontier": ("frontier", "queue", "dequeue", "enqueue"),
            "backtrack": ("backtrack", "return"),
            "settle": ("settle", "settled", "final"),
            "relax": ("relax", "distance", "improve"),
            "shift": ("shift", "write", "insert"),
            "key": ("key",),
            "minimum": ("minimum", "min", "smallest", "best"),
            "candidate": ("candidate",),
            "merge": ("merge",),
            "divide": ("divide", "recurse"),
            "pivot": ("pivot",),
            "partition": ("partition",),
            "visit": ("visit", "visited"),
            "pass": ("pass",),
            "compare": ("compare",),
            "sift": ("sift", "heap property", "restore"),
            "child": ("child", "children"),
            "extract": ("extract", "minimum", "output", "root"),
            "window": ("window", "bound", "discard", "half"),
            "probe": ("probe", "midpoint", "examine"),
            "narrow": ("narrow", "discard", "window"),
        }
        still = []
        for c in missing:
            alts = synonyms.get(c, (c,))
            if not any(a in corpus for a in alts):
                still.append(c)
        if still:
            errors.append(
                f"Required algorithm concepts missing from story: {', '.join(still)}."
            )

    # Phase boundary present
    if prof in _PHASE_BOUNDARY and n > 1:
        corpus = _corpus(events)
        markers = _PHASE_BOUNDARY[prof]
        if not any(m in corpus for m in markers):
            errors.append(
                f"Required phase boundary missing for {prof} "
                f"(expected one of: {', '.join(markers)})."
            )

    # Frame budget
    budget = _frame_budget(n, prof)
    if len(events) > budget:
        errors.append(
            f"Story has {len(events)} frames; budget for {prof} with n={n} is {budget}."
        )

    ok = not errors
    return StoryReport(
        ok=ok,
        warnings=warnings,
        errors=errors,
        frame_count=len(events),
        profile=prof,
    )
