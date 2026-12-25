"""
@visualize — public automatic visualization API.

Composition::

    @visualize
        → InstrumentationSession  (AST rewrite + sys.settrace)
        → TraceRecorder (Trace IR v0.3) on the live arguments
        → Visualization Service (embedded player)  [open_player=True]
        → optional .trace.json                     [write=True]

The default path records what executed and does not wrap arguments in
``TraceArray`` (that would change identity, mutation, and builtins). Pass
``story="auto"`` (or a named profile) to opt into the teaching wrap, or pass
an already-built :class:`~algoverse.instrument.structures.TraceArray`.
Manual :class:`~algoverse.Trace` APIs continue to work unchanged.
"""

from __future__ import annotations

import functools
import inspect
import os
import sys
from pathlib import Path
from typing import Any, Callable, Optional, TypeVar, Union, overload

from algoverse.instrument.session import InstrumentationSession
from algoverse.instrument.structures import TraceArray
from algoverse.recorder import Trace, TraceError

F = TypeVar("F", bound=Callable[..., Any])
TrackSpec = Union[str, int, None]


def _env_flag(name: str) -> bool:
    v = os.environ.get(name, "").strip().lower()
    return v in ("1", "true", "yes", "on")


def _env_flag_default_true(name: str) -> Optional[bool]:
    """Return True/False if env set, else None (caller keeps default)."""
    raw = os.environ.get(name)
    if raw is None or not str(raw).strip():
        return None
    return _env_flag(name)


def _is_list_like(value: Any) -> bool:
    if isinstance(value, TraceArray):
        return True
    if isinstance(value, (list, tuple)):
        return True
    return False


def _try_source(fn: Callable[..., Any]) -> tuple[Optional[str], Optional[str]]:
    """Best-effort source capture; never raises."""
    try:
        src = inspect.getsource(fn)
    except (OSError, TypeError):
        src = None
    try:
        path = inspect.getsourcefile(fn) or inspect.getfile(fn)
    except TypeError:
        path = None
    return path, src


def _resolve_track(
    bound: inspect.BoundArguments,
    track: TrackSpec,
) -> tuple[str, Any]:
    """Return (parameter_name, value) for the primary array to instrument."""
    args = bound.arguments

    if isinstance(track, int):
        items = list(args.items())
        if track < 0 or track >= len(items):
            raise TraceError(
                f"visualize(track={track}) is out of range — function has "
                f"{len(items)} bound parameter(s)"
            )
        name, value = items[track]
        if not _is_list_like(value):
            raise TraceError(
                f"visualize(track={track}) parameter {name!r} is not list/tuple/TraceArray"
            )
        return name, value

    if isinstance(track, str):
        if track not in args:
            raise TraceError(
                f"visualize(track={track!r}) — no parameter named {track!r}. "
                f"Known: {', '.join(args)}"
            )
        value = args[track]
        if not _is_list_like(value):
            raise TraceError(
                f"visualize(track={track!r}) value is not list/tuple/TraceArray"
            )
        return track, value

    for name, value in args.items():
        if _is_list_like(value):
            return name, value

    raise TraceError(
        "@visualize requires a list/tuple (or TraceArray) argument to track. "
        "Pass the array as the first list-like parameter, or set track='param_name'."
    )


def _unwrap_result(result: Any) -> Any:
    if isinstance(result, TraceArray):
        result.flush()
        return result.to_list()
    return result


def _should_open_player(opt: bool) -> bool:
    """Resolve open_player with env overrides.

    - ``ALGOVERSE_NO_PLAYER=1`` / ``ALGOVERSE_OPEN_PLAYER=0`` → force off
    - ``ALGOVERSE_OPEN_PLAYER=1`` → force on
    - else use decorator option
    """
    if _env_flag("ALGOVERSE_NO_PLAYER"):
        return False
    forced = _env_flag_default_true("ALGOVERSE_OPEN_PLAYER")
    if forced is False:
        return False
    if forced is True:
        return True
    return opt


class VisualizedFunction:
    """Callable wrapper produced by :func:`visualize`.

    Attributes
    ----------
    last_trace:
        The :class:`Trace` from the most recent successful instrumentation run.
    last_path:
        Path returned by the most recent ``write()``, if any.
    last_player_url:
        Player URL from the most recent viewer launch, if any.
    """

    __slots__ = (
        "__wrapped__",
        "_options",
        "last_trace",
        "last_path",
        "last_player_url",
        "__dict__",
    )

    def __init__(self, fn: Callable[..., Any], options: dict[str, Any]) -> None:
        functools.update_wrapper(self, fn)
        self.__wrapped__ = fn
        self._options = options
        self.last_trace: Optional[Trace] = None
        self.last_path: Optional[Path] = None
        self.last_player_url: Optional[str] = None

    def __call__(self, *args: Any, **kwargs: Any) -> Any:
        return _run_visualized(self.__wrapped__, self, *args, **kwargs)

    def __repr__(self) -> str:
        return f"<VisualizedFunction {self.__wrapped__.__name__}>"


def _run_visualized(
    fn: Callable[..., Any],
    owner: VisualizedFunction,
    *args: Any,
    **kwargs: Any,
) -> Any:
    opts = owner._options
    algorithm: str = opts["algorithm"] or fn.__name__
    track: TrackSpec = opts["track"]
    sync_assign: bool = opts["sync_assign"]
    compact: bool = opts["compact"]
    array_name: str = opts["name"]
    do_write: bool = opts["write"]
    out: Optional[Union[str, Path]] = opts["out"]
    open_player = _should_open_player(bool(opts["open_player"]))
    port: int = int(opts.get("port") or os.environ.get("ALGOVERSE_VIEWER_PORT") or 3210)
    # Compact teaching traces: skip bookkeeping assign after swap (swap already mutates).
    assign_after_swap = not compact if opts.get("assign_after_swap") is None else bool(
        opts["assign_after_swap"]
    )
    story_opt = opts.get("story") if opts.get("story") is not None else "off"

    if story_opt not in (None, "off"):
        from algoverse.story import resolve_profile

        resolved_story = (
            resolve_profile(algorithm) if story_opt == "auto" else story_opt
        )
    else:
        resolved_story = "off"

    emit_compare = True if opts.get("emit_compare") is None else bool(opts["emit_compare"])
    highlight_reads = (
        False if opts.get("highlight_reads") is None else bool(opts["highlight_reads"])
    )
    if story_opt not in (None, "off") and resolved_story == "single_number":
        if opts.get("emit_compare") is None:
            emit_compare = False
        if opts.get("highlight_reads") is None:
            highlight_reads = True
    elif story_opt not in (None, "off") and resolved_story == "binary_search":
        if opts.get("emit_compare") is None:
            emit_compare = False
        if opts.get("highlight_reads") is None:
            highlight_reads = True
    elif story_opt not in (None, "off") and resolved_story == "merge":
        if opts.get("emit_compare") is None:
            emit_compare = False

    sig = inspect.signature(fn)
    try:
        bound = sig.bind(*args, **kwargs)
    except TypeError as e:
        raise TraceError(f"@visualize could not bind arguments for {fn.__name__}: {e}") from e
    bound.apply_defaults()

    # Explicit track= still validates type; the default path is optional —
    # functions with no list/tuple argument are still traceable.
    if track is not None:
        param_name, raw = _resolve_track(bound, track)
        have_track = True
    else:
        found: Optional[tuple[str, Any]] = None
        for name, value in bound.arguments.items():
            if _is_list_like(value):
                found = (name, value)
                break
        if found is not None:
            param_name, raw = found
            have_track = True
        else:
            param_name, raw = None, None
            have_track = False

    source_path = opts.get("source_path")
    source_code = opts.get("source_code")
    if source_path is None or source_code is None:
        auto_path, auto_src = _try_source(fn)
        if source_path is None:
            source_path = auto_path
        if source_code is None:
            source_code = auto_src

    arrays: list[TraceArray] = []

    structure_opt: Optional[str] = opts.get("structure")
    views_opt = opts.get("views")

    # Wrap only when the caller already passed a TraceArray, set wrap=True,
    # or opted into a teaching story. Default observation must not replace
    # the live object (identity, in-place mutation, builtins).
    wrap_opt = opts.get("wrap")
    if wrap_opt is None:
        teaching_wrap = story_opt not in (None, "off")
    else:
        teaching_wrap = bool(wrap_opt)

    def _apply_presentation(trace_obj: Trace, seed_list: Optional[list[Any]]) -> None:
        if not (structure_opt or views_opt):
            return
        meta = trace_obj.metadata
        initial = dict(meta.get("initial") or {})
        if structure_opt and structure_opt != "array" and structure_opt not in initial:
            seed = list(initial.get("array") or (seed_list or []))
            initial[structure_opt] = seed
            meta["initial"] = initial
        primary = structure_opt or "array"
        view_list = list(views_opt) if views_opt else (
            [primary, "array", "output"] if primary != "array" else ["array", "output"]
        )
        meta["presentation"] = {
            "primaryStructure": primary,
            "views": view_list,
            "roles": {
                primary: "active",
                **({"array": "storage"} if primary != "array" else {}),
                "output": "destination",
            },
        }

    if have_track and isinstance(raw, TraceArray):
        arr = raw
        tr = arr.trace
        arrays.append(arr)
        _apply_presentation(tr, list(arr))
    elif have_track and teaching_wrap:
        tr, arr = TraceArray.tracked(
            raw,
            algorithm=algorithm,
            name=array_name,
            sync_assign=sync_assign,
            assign_after_swap=assign_after_swap,
            emit_compare=emit_compare,
            highlight_reads=highlight_reads,
            source_path=source_path,
            source_code=source_code,
            structure=structure_opt,
            views=list(views_opt) if views_opt else None,
        )
        arrays.append(arr)
        assert param_name is not None, "have_track implies a tracked parameter"
        bound.arguments[param_name] = arr
    else:
        initial: dict[str, Any] = {}
        if have_track and isinstance(raw, (list, tuple)):
            try:
                initial[array_name] = list(raw)
            except Exception:
                initial = {}
        tr = Trace(
            algorithm=algorithm,
            language="python",
            metadata={"initial": initial},
            source_path=source_path,
            source_code=source_code,
            version="0.3",
        )
        seed = initial.get(array_name) if isinstance(initial.get(array_name), list) else None
        _apply_presentation(tr, seed)

    session = InstrumentationSession(
        trace=tr,
        compact=compact,
        control_flow=bool(opts.get("control_flow", True)),
        timeout=opts.get("timeout"),
    )
    for a in arrays:
        session.register_structure(a)

    try:
        result = session.run(fn, *bound.args, **bound.kwargs)
    except Exception:
        owner.last_trace = tr
        owner.last_path = None
        owner.last_player_url = None
        raise

    for a in arrays:
        a.flush()

    # Algorithm Story layer — Trace becomes a teaching narrative.
    if story_opt and story_opt != "off":
        from algoverse.story import apply_story

        report = apply_story(
            tr,
            profile=None if story_opt == "auto" else story_opt,
        )
        # Story messages stay off program stdout (transparency contract).
        if report.warnings:
            for w in report.warnings[:3]:
                print(f"[algoverse] story: {w}", flush=True, file=sys.stderr)
        if report.errors:
            for err in report.errors[:3]:
                print(f"[algoverse] story: {err}", flush=True, file=sys.stderr)

    try:
        doc = tr.to_dict()
    except TraceError:
        owner.last_trace = tr
        owner.last_path = None
        owner.last_player_url = None
        raise

    owner.last_trace = tr
    owner.last_path = None
    owner.last_player_url = None

    n_frames = len(doc.get("events") or [])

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
    teaching = sum(1 for e in (doc.get("events") or []) if e.get("type") in structure_ops)
    if n_frames <= 2 or teaching == 0:
        # Persist on the Trace so later to_dict() still reports quality.
        if not isinstance(tr.metadata, dict):
            tr.metadata = {}
        tr.metadata["traceQuality"] = {
            "thin": True,
            "teachingOps": teaching,
            "frames": n_frames,
        }
        doc = tr.to_dict()

    if do_write:
        path = tr.save(out)
        owner.last_path = path

    if open_player:
        from algoverse.viewer import try_open_viewer

        opened: list[str] = []
        ok = try_open_viewer(doc, port=port, open_browser=True, opened=opened)
        if ok:  # the page is a file; the attribute keeps its old meaning of "where to look"
            from algoverse.viewer import viewer_base_url

            owner.last_player_url = opened[0] if opened else viewer_base_url(port) + "/"

    return _unwrap_result(result)


@overload
def visualize(fn: F) -> VisualizedFunction: ...


@overload
def visualize(
    fn: None = None,
    *,
    algorithm: Optional[str] = None,
    out: Optional[Union[str, Path]] = None,
    write: bool = False,
    open_player: bool = True,
    track: TrackSpec = None,
    name: str = "array",
    structure: Optional[str] = None,
    views: Optional[list[str]] = None,
    sync_assign: bool = True,
    compact: bool = True,
    assign_after_swap: Optional[bool] = None,
    story: str = "off",
    wrap: Optional[bool] = None,
    control_flow: bool = True,
    timeout: Optional[float] = None,
    emit_compare: Optional[bool] = None,
    highlight_reads: Optional[bool] = None,
    source_path: Optional[str] = None,
    source_code: Optional[str] = None,
    port: Optional[int] = None,
) -> Callable[[F], VisualizedFunction]: ...


def visualize(
    fn: Optional[F] = None,
    *,
    algorithm: Optional[str] = None,
    out: Optional[Union[str, Path]] = None,
    write: bool = False,
    open_player: bool = True,
    track: TrackSpec = None,
    name: str = "array",
    structure: Optional[str] = None,
    views: Optional[list[str]] = None,
    sync_assign: bool = True,
    compact: bool = True,
    assign_after_swap: Optional[bool] = None,
    story: str = "off",
    wrap: Optional[bool] = None,
    control_flow: bool = True,
    timeout: Optional[float] = None,
    emit_compare: Optional[bool] = None,
    highlight_reads: Optional[bool] = None,
    source_path: Optional[str] = None,
    source_code: Optional[str] = None,
    port: Optional[int] = None,
) -> Any:
    """Decorate a function so each call emits a TraceDocument automatically.

    Parameters
    ----------
    algorithm:
        Trace ``algorithm`` id (default: function ``__name__``).
    out:
        Output path for ``Trace.write`` when ``write=True``.
    write:
        If True, write ``.trace.json`` after a successful run (default False).
    open_player:
        If True (default), start the embedded Visualization Service and open
        the browser. Disable with ``open_player=False`` or ``ALGOVERSE_NO_PLAYER=1``.
    track:
        Which parameter is the primary array: name (``str``), bind-order index
        (``int``), or ``None`` for the first list/tuple/TraceArray argument.
    name:
        Variable name used for TraceArray ``assign`` events (default ``\"array\"``).
    structure:
        Optional primary structure key for presentation (e.g. ``\"heap\"``).
        Dual-seeds ``metadata.initial.<structure>`` alongside ``array`` and sets
        ``metadata.presentation`` so the Player routes hierarchical views.
        Never sniffed from the function name — pass explicitly.
    views:
        Optional ordered view keys (e.g. ``[\"heap\", \"array\", \"output\"]``).
    sync_assign:
        Forwarded to :class:`TraceArray` — emit ``assign`` after non-swap writes.
    compact:
        When True (default), suppress ``line`` events. Every local assign is
        still recorded (observation must not depend on names).
    assign_after_swap:
        If None, defaults to ``not compact``. When False, skip bookkeeping
        ``assign`` after ``swap``.
    story:
        Educational rewrite profile. Default ``\"off\"`` — the trace records
        what executed. Pass ``\"auto\"`` or a named profile (``\"bubble\"``, …)
        to opt into the legacy name-based story layer. That layer is scheduled
        for removal; new code should use :func:`algoverse.emit` instead.
    control_flow:
        When True (default), AST-rewrite the function so branch / loop / scope
        events are recorded. Falls back to ``sys.settrace`` alone if rewrite
        is not possible.
    timeout:
        Wall-clock seconds after which execution is aborted with a ``timeout``
        error event. ``None`` (default) means no limit. This is in-process and
        is not a sandbox.
    emit_compare / highlight_reads:
        TraceArray options. For ``single_number``, defaults become
        ``emit_compare=False`` and ``highlight_reads=True``.
    source_path / source_code:
        Optional Trace source panel overrides (else ``inspect`` best-effort).
    port:
        Visualization Service port (default 3210 / ``ALGOVERSE_VIEWER_PORT``).

    Examples
    --------
    >>> from algoverse import visualize
    >>> @visualize
    ... def single_number(nums):
    ...     result = 0
    ...     for i in range(len(nums)):
    ...         result ^= nums[i]
    ...     return result
    """

    options = {
        "algorithm": algorithm,
        "out": out,
        "write": write,
        "open_player": open_player,
        "track": track,
        "name": name,
        "structure": structure,
        "views": views,
        "sync_assign": sync_assign,
        "compact": compact,
        "assign_after_swap": assign_after_swap,
        "story": story,
        "wrap": wrap,
        "control_flow": control_flow,
        "timeout": timeout,
        "emit_compare": emit_compare,
        "highlight_reads": highlight_reads,
        "source_path": source_path,
        "source_code": source_code,
        "port": port,
    }

    def decorator(f: Callable[..., Any]) -> VisualizedFunction:
        if not callable(f) or not hasattr(f, "__code__"):
            raise TraceError("@visualize requires a Python function with __code__")
        return VisualizedFunction(f, options)

    if fn is not None:
        return decorator(fn)
    return decorator
