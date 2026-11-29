"""Algorithm story profiles  -  educational narratives, not execution logs."""

from __future__ import annotations

from typing import Any, Callable, Optional

Event = dict[str, Any]
Transform = Callable[[list[Event], dict[str, Any]], list[Event]]

_EMPTY_SORTED = "The array is empty, so it is already sorted."


def _copy_event(
    e: Event,
    *,
    description: Optional[str] = None,
    data_extra: Optional[dict[str, Any]] = None,
) -> Event:
    data = dict(e.get("data") or {})
    if data_extra:
        data.update(data_extra)
    out: Event = {
        "type": e["type"],
        "data": data,
    }
    if "line" in e:
        out["line"] = e["line"]
    if description is not None:
        out["description"] = description
    elif "description" in e:
        out["description"] = e["description"]
    return out


def _highlight_sorted(
    indices: list[int],
    *,
    description: str,
    all_sorted: Optional[list[int]] = None,
    phase: Optional[str] = None,
) -> Event:
    kinds = {str(i): "sorted" for i in indices}
    data: dict[str, Any] = {
        "indices": list(indices),
        "kinds": kinds,
        "sorted": list(all_sorted if all_sorted is not None else indices),
    }
    if phase:
        data["phase"] = phase
    return {
        "type": "highlight",
        "data": data,
        "description": description,
    }


def _array_len(ctx: dict[str, Any]) -> int:
    arr = ctx.get("array") or []
    return len(arr) if isinstance(arr, list) else 0


def _array_writes(
    e: Event,
    state: list[Any],
    *,
    description: str,
    phase: Optional[str] = None,
) -> list[Event]:
    """Turn an instrumented whole-array snapshot into visual write events."""
    value = (e.get("data") or {}).get("value")
    if not isinstance(value, list) or len(value) != len(state):
        return []
    out: list[Event] = []
    for index, next_value in enumerate(value):
        if state[index] != next_value:
            data: dict[str, Any] = {"i": index, "value": next_value}
            if phase:
                data["phase"] = phase
            out.append(
                {
                    "type": "write",
                    "data": data,
                    "description": description.format(index=index, value=next_value),
                }
            )
    state[:] = list(value)
    return out


def _is_swap_unpack_compare(e: Event, nxt: Optional[Event]) -> bool:
    """True when a compare is just the RHS reads of ``a[i], a[j] = a[j], a[i]``.

    Unpack reads the partner first, so compare order is reversed relative to the
    swap's write order. A real ``if a[i] > a[j]`` compare keeps the same order as
    ``swap(i, j)`` and must not be dropped.
    """
    if not nxt or nxt.get("type") != "swap":
        return False
    try:
        ci, cj = int((e.get("data") or {})["i"]), int((e.get("data") or {})["j"])
        si, sj = int((nxt.get("data") or {})["i"]), int((nxt.get("data") or {})["j"])
    except (KeyError, TypeError, ValueError):
        return False
    if {ci, cj} != {si, sj}:
        return False
    return ci == sj and cj == si


def _empty_story(events: list[Event], *, begin: str) -> list[Event]:
    """Single truthful completion for []."""
    out: list[Event] = []
    for e in events:
        et = e.get("type")
        if et == "call":
            out.append(_copy_event(e, description=_EMPTY_SORTED))
        elif et == "return":
            out.append(_copy_event(e, description=_EMPTY_SORTED))
        # Drop everything else — no invalid index highlights.
    if not out:
        out.append(
            {
                "type": "call",
                "data": {"frame": begin},
                "description": _EMPTY_SORTED,
            }
        )
        out.append(
            {
                "type": "return",
                "data": {"frame": begin},
                "description": _EMPTY_SORTED,
            }
        )
    return _dedupe_adjacent(out)


def _bubble_pass_ends(nxt: Optional[Event], unlocked: int) -> bool:
    if nxt is None or nxt.get("type") == "return":
        return True
    if nxt.get("type") != "compare":
        return False
    data = nxt.get("data") or {}
    try:
        nj = max(int(data["i"]), int(data["j"]))
    except (KeyError, TypeError, ValueError):
        return False
    return nj < unlocked


def transform_bubble(events: list[Event], ctx: dict[str, Any]) -> list[Event]:
    """Bubble Sort story: compare neighbours → swap → lock largest → next pass."""
    n = _array_len(ctx)
    if n == 0:
        return _empty_story(events, begin="bubble_sort")

    out: list[Event] = []
    unlocked = n - 1
    pass_no = 1
    locked: list[int] = []

    for idx, e in enumerate(events):
        et = e.get("type")
        data = e.get("data") or {}
        nxt = events[idx + 1] if idx + 1 < len(events) else None
        phase = f"Pass {pass_no}: Bubble larger values right"

        if et == "call":
            out.append(
                _copy_event(
                    e,
                    description=(
                        "Bubble Sort begins. We compare neighbouring values and push "
                        "larger ones toward the end  -  one pass at a time."
                    ),
                    data_extra={"phase": "Begin"},
                )
            )
            continue

        if et == "return":
            all_i = list(range(n))
            out.append(
                _highlight_sorted(
                    all_i,
                    all_sorted=all_i,
                    description="Every position is finalized. The array is sorted.",
                    phase="Complete",
                )
            )
            out.append(
                _copy_event(
                    e,
                    description="Strategy complete: larger values bubbled right; order is stable.",
                    data_extra={"phase": "Complete"},
                )
            )
            continue

        if et == "compare":
            if _is_swap_unpack_compare(e, nxt):
                continue
            i, j = int(data["i"]), int(data["j"])
            vals = data.get("values")
            if isinstance(vals, list) and len(vals) >= 2:
                why = (
                    f"Pass {pass_no}: compare neighbours [{i}]={vals[0]} and "
                    f"[{j}]={vals[1]}. Should the larger one move right?"
                )
            else:
                why = (
                    f"Pass {pass_no}: compare neighbours at [{i}] and [{j}]. "
                    "Is the left value larger?"
                )
            out.append(
                _copy_event(
                    e,
                    description=why,
                    data_extra={
                        "phase": phase,
                        "kinds": {str(i): "comparing", str(j): "comparing"},
                    },
                )
            )
            if (
                unlocked >= 0
                and max(i, j) == unlocked
                and (nxt is None or nxt.get("type") != "swap")
            ):
                if _bubble_pass_ends(nxt, unlocked):
                    locked.append(unlocked)
                    out.append(
                        _highlight_sorted(
                            [unlocked],
                            all_sorted=list(locked),
                            description=(
                                f"Pass {pass_no} complete  -  position [{unlocked}] "
                                "is finalized; start the next pass."
                            ),
                            phase=f"Pass {pass_no}: Finalize",
                        )
                    )
                    unlocked -= 1
                    pass_no += 1
            continue

        if et == "swap":
            i, j = int(data["i"]), int(data["j"])
            out.append(
                _copy_event(
                    e,
                    description=(
                        f"Pass {pass_no}: left was larger  -  swap [{i}] and [{j}] "
                        "so the bigger value bubbles right."
                    ),
                    data_extra={"phase": phase},
                )
            )
            hi = max(i, j)
            if unlocked >= 0 and hi == unlocked and _bubble_pass_ends(nxt, unlocked):
                locked.append(unlocked)
                out.append(
                    _highlight_sorted(
                        [unlocked],
                        all_sorted=list(locked),
                        description=(
                            f"Pass {pass_no} complete  -  the largest remaining value "
                            f"is locked at position [{unlocked}]."
                        ),
                        phase=f"Pass {pass_no}: Finalize",
                    )
                )
                unlocked -= 1
                pass_no += 1
            continue

        if et in ("line", "assign"):
            continue
        if et == "write":
            out.append(_copy_event(e, data_extra={"phase": phase}))
            continue
        out.append(_copy_event(e))

    return _dedupe_adjacent(out)


def transform_selection(events: list[Event], ctx: dict[str, Any]) -> list[Event]:
    """Selection Sort story: search minimum → swap into sorted prefix."""
    n = _array_len(ctx)
    if n == 0:
        return _empty_story(events, begin="selection_sort")

    out: list[Event] = []
    pass_no = 1
    placement = 0
    locked: list[int] = []
    array_state = list(ctx.get("array") or [])

    def lock_placement(*, reason: str) -> None:
        nonlocal pass_no, placement
        if placement in locked or placement >= n:
            return
        locked.append(placement)
        out.append(
            _highlight_sorted(
                [placement],
                all_sorted=list(locked),
                description=reason,
                phase=f"Pass {pass_no}: Place minimum",
            )
        )
        pass_no += 1
        placement += 1

    for idx, e in enumerate(events):
        et = e.get("type")
        data = e.get("data") or {}
        nxt = events[idx + 1] if idx + 1 < len(events) else None
        phase = f"Pass {pass_no}: Find the minimum"

        if et == "call":
            out.append(
                _copy_event(
                    e,
                    description=(
                        "Selection Sort begins. Each pass finds the smallest remaining "
                        "value and places it at the front of the unsorted region."
                    ),
                    data_extra={"phase": "Begin"},
                )
            )
            continue

        if et == "return":
            out.append(
                _highlight_sorted(
                    list(range(n)),
                    all_sorted=list(range(n)),
                    description="Sorted prefix fills the array. Selection Sort is done.",
                    phase="Complete",
                )
            )
            out.append(
                _copy_event(
                    e,
                    description="Strategy complete: each pass grew the sorted prefix by one.",
                    data_extra={"phase": "Complete"},
                )
            )
            continue

        if et == "compare":
            if _is_swap_unpack_compare(e, nxt):
                continue
            # TraceArray records reads in source order for ``arr[j] < arr[m]``:
            # first read = candidate (j), second read = current minimum (m).
            cand_i, best_i = int(data["i"]), int(data["j"])
            vals = data.get("values")
            if isinstance(vals, list) and len(vals) >= 2:
                cand_v, best_v = vals[0], vals[1]
                why = (
                    f"Pass {pass_no}: searching for the minimum  -  compare candidate "
                    f"[{cand_i}]={cand_v} against current best [{best_i}]={best_v}."
                )
            else:
                why = (
                    f"Pass {pass_no}: searching for the minimum  -  compare candidate "
                    f"[{cand_i}] with current best [{best_i}]."
                )
            kinds = {
                str(cand_i): "comparing",
                str(best_i): "minimum",
            }
            if 0 <= placement < n:
                kinds[str(placement)] = "current"
            # Candidate / minimum win if they share the placement index.
            kinds[str(cand_i)] = "comparing"
            kinds[str(best_i)] = "minimum"
            out.append(
                _copy_event(
                    e,
                    description=why,
                    data_extra={"phase": phase, "kinds": kinds},
                )
            )
            # Pass ends without a swap only when the minimum never left ``placement``
            # and the next compare opens the next prefix slot. An ``m := j`` update
            # also yields next_best == placement+1, but then next_best == cand_i.
            nxt2 = events[idx + 2] if idx + 2 < len(events) else None
            if nxt and nxt.get("type") == "compare" and not _is_swap_unpack_compare(nxt, nxt2):
                try:
                    next_best = int((nxt.get("data") or {})["j"])
                except (KeyError, TypeError, ValueError):
                    next_best = -1
                if (
                    next_best == placement + 1
                    and best_i == placement
                    and next_best != cand_i
                ):
                    lock_placement(
                        reason=(
                            f"Pass {pass_no} complete  -  position [{placement}] already "
                            "holds the minimum; the sorted prefix grows."
                        )
                    )
            elif (
                (nxt is None or nxt.get("type") == "return")
                and best_i == placement
            ):
                lock_placement(
                    reason=(
                        f"Pass {pass_no} complete  -  position [{placement}] already "
                        "holds the minimum; the sorted prefix grows."
                    )
                )
            continue

        if et == "swap":
            i, j = int(data["i"]), int(data["j"])
            # Capture the minimum value BEFORE mutating local state.
            min_val = array_state[j] if 0 <= j < len(array_state) else "?"
            out.append(
                _copy_event(
                    e,
                    description=(
                        f"Pass {pass_no}: the smallest remaining value is {min_val} at [{j}]. "
                        f"Move it into position [{i}]  -  the sorted prefix grows."
                    ),
                    data_extra={"phase": f"Pass {pass_no}: Place minimum"},
                )
            )
            if 0 <= i < len(array_state) and 0 <= j < len(array_state):
                array_state[i], array_state[j] = array_state[j], array_state[i]
            if i not in locked:
                locked.append(i)
            out.append(
                _highlight_sorted(
                    [i],
                    all_sorted=list(locked),
                    description=f"Pass {pass_no} complete  -  position [{i}] is finalized.",
                    phase=f"Pass {pass_no}: Place minimum",
                )
            )
            pass_no += 1
            placement = i + 1
            continue

        if et in ("line", "assign"):
            continue
        if et == "write":
            wi = data.get("i")
            if isinstance(wi, int) and 0 <= wi < len(array_state):
                array_state[wi] = data.get("value")
            out.append(_copy_event(e, data_extra={"phase": phase}))
            continue
        out.append(_copy_event(e))

    return _dedupe_adjacent(out)


def transform_insertion(events: list[Event], ctx: dict[str, Any]) -> list[Event]:
    """Insertion Sort: pick key → compare prefix → shift → insert → prefix grows."""
    n = _array_len(ctx)
    if n == 0:
        return _empty_story(events, begin="insertion_sort")

    out: list[Event] = []
    array_state = list(ctx.get("array") or [])
    pass_no = 1
    locked: list[int] = [0] if n else []
    key_value: Any = None
    phase = "Begin"
    pending_return: Optional[Event] = None

    for e in events:
        et = e.get("type")
        data = e.get("data") or {}

        if et == "line":
            continue
        if et == "call":
            out.append(
                _copy_event(
                    e,
                    description=(
                        "Insertion Sort begins. Each new key is inserted into the "
                        "already-sorted prefix by shifting larger values right."
                    ),
                    data_extra={"phase": "Begin"},
                )
            )
            if n > 0:
                out.append(
                    _highlight_sorted(
                        [0],
                        all_sorted=[0],
                        description="The first element is a sorted prefix of length 1.",
                        phase="Pass 1: Sorted prefix",
                    )
                )
            continue
        if et == "assign":
            name = str(data.get("name") or "")
            if name == "key":
                key_value = data.get("value")
                phase = f"Pass {pass_no}: Pick key"
                out.append(
                    _copy_event(
                        e,
                        description=f"Pick key {key_value} to insert into the sorted prefix.",
                        data_extra={"phase": phase},
                    )
                )
                continue
            if name == "array":
                phase = f"Pass {pass_no}: Shift and insert"
                writes = _array_writes(
                    e,
                    array_state,
                    description=(
                        "Shift to make room: write {value} at [{index}]."
                        if key_value is not None
                        else "Write {value} at position [{index}]."
                    ),
                    phase=phase,
                )
                # Prefer insert wording when writing the key back.
                refined: list[Event] = []
                for w in writes:
                    wi, wv = w["data"]["i"], w["data"]["value"]
                    if key_value is not None and wv == key_value:
                        w = dict(w)
                        w["description"] = (
                            f"Insert key {key_value} at [{wi}]  -  the sorted prefix grows."
                        )
                    refined.append(w)
                out.extend(refined)
                if refined and any(
                    "Insert key" in (w.get("description") or "") for w in refined
                ):
                    if pass_no < n and pass_no not in locked:
                        locked = list(range(pass_no + 1))
                        out.append(
                            _highlight_sorted(
                                [pass_no],
                                all_sorted=list(locked),
                                description=(
                                    f"Pass {pass_no} complete  -  sorted prefix is "
                                    f"positions [0..{pass_no}]."
                                ),
                                phase=f"Pass {pass_no}: Sorted prefix",
                            )
                        )
                        pass_no += 1
                continue
            if name in _BOOKKEEPING or name.startswith("__"):
                continue
            continue
        if et == "write":
            wi = int(data["i"])
            wv = data.get("value")
            if 0 <= wi < len(array_state):
                array_state[wi] = wv
            phase = f"Pass {pass_no}: Shift and insert"
            if key_value is not None and wv == key_value:
                desc = f"Insert key {key_value} at [{wi}]  -  the sorted prefix grows."
            else:
                desc = f"Shift to make room: write {wv} at [{wi}]."
            out.append(_copy_event(e, description=desc, data_extra={"phase": phase}))
            continue
        if et == "compare":
            i, j = data.get("i"), data.get("j")
            vals = data.get("values")
            phase = f"Pass {pass_no}: Compare with key"
            if isinstance(vals, list) and len(vals) >= 2:
                desc = (
                    f"Pass {pass_no}: compare prefix value {vals[0]} with key "
                    f"{key_value if key_value is not None else vals[1]}. Should we shift?"
                )
            else:
                desc = (
                    f"Pass {pass_no}: compare positions [{i}] and [{j}] with the key. "
                    "Should we shift?"
                )
            out.append(
                _copy_event(
                    e,
                    description=desc,
                    data_extra={
                        "phase": phase,
                        "kinds": {
                            str(i): "comparing",
                            str(j): "comparing",
                        },
                    },
                )
            )
            continue
        if et == "return":
            pending_return = e
            continue
        if et == "swap":
            out.append(
                _copy_event(
                    e,
                    description=(
                        f"Exchange positions [{data.get('i')}] and [{data.get('j')}] "
                        "while placing the key."
                    ),
                    data_extra={"phase": phase},
                )
            )
            continue
        out.append(_copy_event(e, data_extra={"phase": phase}))

    if pending_return is not None:
        out.append(
            _highlight_sorted(
                list(range(n)),
                all_sorted=list(range(n)),
                description="The sorted prefix fills the array. Insertion Sort is done.",
                phase="Complete",
            )
        )
        out.append(
            _copy_event(
                pending_return,
                description="Strategy complete: each key was inserted into a growing sorted prefix.",
                data_extra={"phase": "Complete"},
            )
        )

    return _dedupe_adjacent(out)


_BOOKKEEPING = frozenset(
    {"i", "j", "k", "n", "m", "tmp", "temp", "left", "right", "mid", "lo", "hi", "p"}
)


def transform_merge(events: list[Event], ctx: dict[str, Any]) -> list[Event]:
    """Merge Sort story: divide range → conquer sub-ranges → merge ordered halves."""
    n = _array_len(ctx)
    out: list[Event] = []
    array_state = list(ctx.get("array") or [])
    pending_return: Optional[Event] = None
    left_half: Any = None
    right_half: Any = None
    range_stack: list[tuple[int, int]] = []
    algo = str(ctx.get("algorithm") or "merge_sort")

    def _is_range_fn(name: str) -> bool:
        key = name.lower()
        return key in {"sort_range", "mergesort", "merge"} or (
            "sort" in key and key != algo.lower()
        )

    def _emit_array_writes(e: Event, *, lo: Optional[int], hi: Optional[int]) -> None:
        nonlocal left_half, right_half
        phase = (
            f"Merge [{lo}..{hi})"
            if lo is not None and hi is not None
            else "Merge"
        )
        writes = _array_writes(
            e,
            array_state,
            description="Merge: place {value} into position [{index}].",
            phase=phase,
        )
        for w in writes:
            wv = w["data"]["value"]
            wi = w["data"]["i"]
            src = ""
            if isinstance(left_half, list) and wv in left_half:
                src = " (from left half)"
            elif isinstance(right_half, list) and wv in right_half:
                src = " (from right half)"
            w = dict(w)
            w["description"] = f"Merge: place next value {wv} at [{wi}]{src}."
            out.append(w)

    def _emit_write(e: Event, *, lo: Optional[int], hi: Optional[int]) -> None:
        data = e.get("data") or {}
        wi = int(data["i"])
        wv = data.get("value")
        if 0 <= wi < len(array_state):
            array_state[wi] = wv
        src = ""
        if isinstance(left_half, list) and wv in left_half:
            src = " (from left half)"
        elif isinstance(right_half, list) and wv in right_half:
            src = " (from right half)"
        phase = (
            f"Merge [{lo}..{hi})"
            if lo is not None and hi is not None
            else "Merge"
        )
        out.append(
            _copy_event(
                e,
                description=f"Merge: place next value {wv} at [{wi}]{src}.",
                data_extra={"phase": phase},
            )
        )

    def _drain_trailing_merges(start: int, *, lo: Optional[int], hi: Optional[int]) -> int:
        """Pull write/array-assign events that arrive after a range return.

        Instrumentation sometimes flushes the final merge snapshot after the
        nested ``return`` (and even after the outer ``return``). Peek past
        intervening returns, emit those writes, then resume at the first
        deferred return (or the next real event).
        """
        j = start
        first_return: Optional[int] = None
        while j < len(events):
            nxt = events[j]
            nt = nxt.get("type")
            nd = nxt.get("data") or {}
            if nt == "return":
                if first_return is None:
                    first_return = j
                j += 1
                continue
            if nt == "write":
                _emit_write(nxt, lo=lo, hi=hi)
                j += 1
                continue
            if nt == "assign" and str(nd.get("name") or "") == "array":
                _emit_array_writes(nxt, lo=lo, hi=hi)
                j += 1
                continue
            break
        if first_return is not None:
            return first_return
        return j

    idx = 0
    while idx < len(events):
        e = events[idx]
        et = e.get("type")
        data = e.get("data") or {}

        if et == "line":
            idx += 1
            continue
        if et == "compare":
            # Half-copy reads are not merge decisions.
            idx += 1
            continue
        if et == "swap":
            # A 2-element merge often lands as a swap. Keep it as swap (not two
            # writes) so the player applies the exchange in one step — converting
            # to writes left an intermediate duplicate slot and, on players that
            # only handled swap, the array stayed reverse-sorted.
            i, j = int(data["i"]), int(data["j"])
            if 0 <= i < len(array_state) and 0 <= j < len(array_state):
                a, b = array_state[i], array_state[j]
                array_state[i], array_state[j] = b, a
                lo = hi = None
                if range_stack:
                    lo, hi = range_stack[-1]
                phase = (
                    f"Merge [{lo}..{hi})"
                    if lo is not None and hi is not None
                    else "Merge"
                )
                # After the swap, lower index holds the smaller value for an
                # inverted pair (ascending merge).
                left_i, right_i = (i, j) if i < j else (j, i)
                smaller = array_state[left_i]
                larger = array_state[right_i]
                out.append(
                    _copy_event(
                        e,
                        description=(
                            f"Merge: order [{left_i}] and [{right_i}] so "
                            f"{smaller} sits left of {larger}."
                        ),
                        data_extra={"phase": phase},
                    )
                )
            idx += 1
            continue

        if et == "call":
            frame = str(data.get("frame") or "")
            args = data.get("args") or {}
            if frame == algo or frame.endswith("merge_sort"):
                out.append(
                    _copy_event(
                        e,
                        description=(
                            "Merge Sort begins. Divide the array into halves, conquer each "
                            "half recursively, then merge the ordered halves."
                        ),
                        data_extra={"phase": "Begin"},
                    )
                )
                idx += 1
                continue
            if _is_range_fn(frame):
                try:
                    lo, hi = int(args["lo"]), int(args["hi"])
                except (KeyError, TypeError, ValueError):
                    out.append(
                        _copy_event(
                            e,
                            description="Divide: recurse into a sub-range.",
                            data_extra={"phase": "Divide"},
                        )
                    )
                    idx += 1
                    continue
                range_stack.append((lo, hi))
                if hi - lo <= 1:
                    out.append(
                        _copy_event(
                            e,
                            description=(
                                f"Conquer: range [{lo}..{hi}) has a single element "
                                f"(or is empty)  -  already sorted."
                            ),
                            data_extra={"phase": f"Conquer [{lo}..{hi})"},
                        )
                    )
                else:
                    mid = (lo + hi) // 2
                    out.append(
                        _copy_event(
                            e,
                            description=(
                                f"Divide: split [{lo}..{hi}) at mid={mid} into "
                                f"[{lo}..{mid}) and [{mid}..{hi})."
                            ),
                            data_extra={"phase": f"Divide [{lo}..{hi})"},
                        )
                    )
                idx += 1
                continue
            out.append(_copy_event(e, data_extra={"phase": "Divide"}))
            idx += 1
            continue

        if et == "return":
            frame = str(data.get("frame") or "")
            if _is_range_fn(frame):
                lo, hi = range_stack.pop() if range_stack else (None, None)
                # Instrumentation may flush merge writes after the return.
                idx = _drain_trailing_merges(idx + 1, lo=lo, hi=hi)
                if lo is not None and hi is not None and hi - lo > 1:
                    out.append(
                        _copy_event(
                            e,
                            description=(
                                f"Conquer complete: range [{lo}..{hi}) is now ordered "
                                "after merging its halves."
                            ),
                            data_extra={"phase": f"Conquer [{lo}..{hi})"},
                        )
                    )
                    out.append(
                        _highlight_sorted(
                            list(range(lo, hi)),
                            all_sorted=list(range(lo, hi)),
                            description=(
                                f"Range [{lo}..{hi}) is sorted ascending "
                                f"→ {array_state[lo:hi]}."
                            ),
                            phase=f"Conquer [{lo}..{hi})",
                        )
                    )
                continue
            # Top-level return — pull any array flush that landed after it.
            idx = _drain_trailing_merges(
                idx + 1,
                lo=0 if n else None,
                hi=n if n else None,
            )
            pending_return = e
            continue

        if et == "assign":
            name = str(data.get("name") or "")
            if name == "mid":
                # Already taught by the Divide call narration.
                idx += 1
                continue
            if name == "left":
                left_half = data.get("value")
                # Avoid dumping the temporary half-array into Variables.
                n_left = len(left_half) if isinstance(left_half, list) else "?"
                preview = (
                    f": {left_half}"
                    if isinstance(left_half, list)
                    and isinstance(n_left, int)
                    and n_left <= 4
                    else ""
                )
                out.append(
                    {
                        "type": "highlight",
                        "data": {"indices": [], "phase": "Conquer"},
                        "description": (
                            f"Left run ready ({n_left} values{preview}). "
                            "Hold it for the merge."
                        ),
                    }
                )
                idx += 1
                continue
            if name == "right":
                right_half = data.get("value")
                lo = hi = None
                if range_stack:
                    lo, hi = range_stack[-1]
                phase = (
                    f"Merge [{lo}..{hi})"
                    if lo is not None and hi is not None
                    else "Merge"
                )
                n_right = len(right_half) if isinstance(right_half, list) else "?"
                preview = (
                    f": {right_half}"
                    if isinstance(right_half, list)
                    and isinstance(n_right, int)
                    and n_right <= 4
                    else ""
                )
                out.append(
                    {
                        "type": "highlight",
                        "data": {"indices": [], "phase": phase},
                        "description": (
                            f"Right run ready ({n_right} values{preview}). "
                            "Now merge the two ordered runs."
                        ),
                    }
                )
                idx += 1
                continue
            if name == "array":
                lo = hi = None
                if range_stack:
                    lo, hi = range_stack[-1]
                _emit_array_writes(e, lo=lo, hi=hi)
                idx += 1
                continue
            if name in {"i", "j", "k"} and isinstance(data.get("value"), int):
                out.append(
                    _copy_event(
                        e,
                        description=f"Merge cursor {name} → [{data.get('value')}].",
                        data_extra={
                            "phase": (
                                f"Merge [{range_stack[-1][0]}..{range_stack[-1][1]})"
                                if range_stack
                                else "Merge"
                            )
                        },
                    )
                )
                idx += 1
                continue
            if name in _BOOKKEEPING or name.startswith("__"):
                idx += 1
                continue
            idx += 1
            continue

        if et == "write":
            lo = hi = None
            if range_stack:
                lo, hi = range_stack[-1]
            _emit_write(e, lo=lo, hi=hi)
            idx += 1
            continue

        if et == "highlight":
            kinds = data.get("kinds") or {}
            values = list(kinds.values())
            # Orphan probes / inspect noise distract from merge runs.
            if (
                values == ["searching"]
                or (len(values) == 1 and values[0] in {"searching", "current"})
                or "current" in values
                or "searching" in values
            ):
                idx += 1
                continue
            merge_phase = "Merge"
            if range_stack:
                lo, hi = range_stack[-1]
                merge_phase = f"Merge [{lo}..{hi})"
            out.append(
                _copy_event(
                    e,
                    description=e.get("description")
                    or "Highlight the active merge region.",
                    data_extra={"phase": data.get("phase") or merge_phase},
                )
            )
            idx += 1
            continue
        out.append(_copy_event(e))
        idx += 1

    if pending_return is not None:
        if n > 0:
            out.append(
                _highlight_sorted(
                    list(range(n)),
                    all_sorted=list(range(n)),
                    description="Divide, conquer, and merge are done. The array is sorted.",
                    phase="Complete",
                )
            )
        out.append(
            _copy_event(
                pending_return,
                description=(
                    "Strategy complete: recursively divide, conquer each half, "
                    "then merge ordered halves."
                ),
                data_extra={"phase": "Complete"},
            )
        )

    return _dedupe_adjacent(out)


def transform_quick(events: list[Event], ctx: dict[str, Any]) -> list[Event]:
    """Quick Sort story: choose pivot → partition → fix pivot → recurse both sides."""
    n = _array_len(ctx)
    out: list[Event] = []
    array_state = list(ctx.get("array") or [])
    phase = "Begin"
    pivot_value: Any = None
    pivot_index: Optional[int] = None
    active_lo: Optional[int] = None
    active_hi: Optional[int] = None
    algo = str(ctx.get("algorithm") or "quick_sort")

    for idx, e in enumerate(events):
        et = e.get("type")
        data = e.get("data") or {}
        nxt = events[idx + 1] if idx + 1 < len(events) else None

        if et == "line":
            continue

        if et == "call":
            frame = str(data.get("frame") or "")
            args = data.get("args") or {}
            if frame == algo or frame.endswith("quick_sort"):
                out.append(
                    _copy_event(
                        e,
                        description=(
                            "Quick Sort begins. Choose a pivot, partition around it, "
                            "fix the pivot, then conquer both sides recursively."
                        ),
                        data_extra={"phase": "Begin"},
                    )
                )
                continue
            if "partition" in frame.lower():
                try:
                    active_lo, active_hi = int(args["lo"]), int(args["hi"])
                except (KeyError, TypeError, ValueError):
                    active_lo = active_hi = None
                phase = (
                    f"Partition [{active_lo}..{active_hi}]"
                    if active_lo is not None and active_hi is not None
                    else "Partition around pivot"
                )
                out.append(
                    _copy_event(
                        e,
                        description=(
                            f"Partition range [{active_lo}..{active_hi}]: "
                            "values <= pivot move left; larger values move right."
                            if active_lo is not None and active_hi is not None
                            else "Partition around the pivot."
                        ),
                        data_extra={"phase": phase},
                    )
                )
                continue
            if frame.lower() in {"qs", "quicksort", "quick_sort_rec"} or (
                frame != algo and "quick" in frame.lower()
            ):
                try:
                    lo, hi = int(args["lo"]), int(args["hi"])
                except (KeyError, TypeError, ValueError):
                    out.append(
                        _copy_event(
                            e,
                            description="Conquer: recurse into a sub-range.",
                            data_extra={"phase": "Conquer"},
                        )
                    )
                    continue
                if lo >= hi:
                    continue
                phase = f"Conquer [{lo}..{hi}]"
                out.append(
                    _copy_event(
                        e,
                        description=(
                            f"Conquer: recurse on range [{lo}..{hi}] "
                            "(partition, then solve both sides)."
                        ),
                        data_extra={"phase": phase},
                    )
                )
                continue
            out.append(_copy_event(e))
            continue

        if et == "assign":
            name = str(data.get("name") or "")
            if name == "pivot":
                pivot_value = data.get("value")
                pivot_index = active_hi
                phase = "Choose pivot"
                kinds = {}
                if pivot_index is not None:
                    kinds[str(pivot_index)] = "pivot"
                out.append(
                    _copy_event(
                        e,
                        description=(
                            f"Choose pivot {pivot_value}"
                            + (
                                f" at [{pivot_index}]"
                                if pivot_index is not None
                                else ""
                            )
                            + " — partition this range around it."
                        ),
                        data_extra={"phase": phase},
                    )
                )
                if pivot_index is not None:
                    out.append(
                        {
                            "type": "assign",
                            "data": {
                                "name": "pivot_index",
                                "value": pivot_index,
                                "phase": phase,
                            },
                            "description": f"Pivot sits at index [{pivot_index}].",
                        }
                    )
                    out.append(
                        {
                            "type": "highlight",
                            "data": {
                                "indices": [pivot_index],
                                "kinds": kinds,
                                "phase": phase,
                            },
                            "description": (
                                f"Choose pivot {pivot_value} at [{pivot_index}] "
                                "— partition this range around it."
                            ),
                        }
                    )
                continue
            if name in {"i", "j"} and isinstance(data.get("value"), int):
                ptr = name
                idx_v = int(data["value"])
                part_phase = (
                    phase
                    if str(phase).startswith("Partition")
                    else "Partition around pivot"
                )
                out.append(
                    _copy_event(
                        e,
                        description=f"Move partition pointer {ptr} → [{idx_v}].",
                        data_extra={"phase": part_phase},
                    )
                )
                continue
            if name == "array":
                out.extend(
                    _array_writes(
                        e,
                        array_state,
                        description="Partition write: place {value} at [{index}].",
                        phase=phase,
                    )
                )
                continue
            if name in _BOOKKEEPING or name.startswith("__"):
                continue
            continue

        if et == "compare":
            if _is_swap_unpack_compare(e, nxt):
                continue
            i, j = int(data["i"]), int(data["j"])
            vals = data.get("values")
            phase = phase if phase.startswith("Partition") else "Partition around pivot"
            # Reads are often pivot slot then candidate (arr[hi], then arr[j]).
            if isinstance(vals, list) and len(vals) >= 2:
                desc = (
                    f"Partition: compare {vals[1]} at [{j}] with pivot {vals[0]} "
                    f"at [{i}]. Does it belong on the left?"
                )
                kinds = {str(j): "comparing", str(i): "pivot"}
            else:
                desc = f"Partition: decide which side of the pivot [{i}] vs [{j}] belongs on."
                kinds = {str(i): "comparing", str(j): "comparing"}
                if pivot_index is not None:
                    kinds[str(pivot_index)] = "pivot"
            out.append(
                _copy_event(
                    e,
                    description=desc,
                    data_extra={"phase": phase, "kinds": kinds},
                )
            )
            continue

        if et == "swap":
            i, j = int(data["i"]), int(data["j"])
            left_v = array_state[i] if 0 <= i < len(array_state) else "?"
            right_v = array_state[j] if 0 <= j < len(array_state) else "?"
            if 0 <= i < len(array_state) and 0 <= j < len(array_state):
                array_state[i], array_state[j] = array_state[j], array_state[i]
            seats_pivot = active_hi is not None and (
                i == active_hi or j == active_hi
            )
            if seats_pivot and pivot_value is not None:
                final_i = i if array_state[i] == pivot_value else j
                pivot_index = final_i
                phase = "Pivot fixed"
                out.append(
                    _copy_event(
                        e,
                        description=(
                            f"Move pivot {pivot_value} into its final sorted position "
                            f"at [{final_i}]."
                        ),
                        data_extra={"phase": phase},
                    )
                )
                out.append(
                    {
                        "type": "highlight",
                        "data": {
                            "indices": [final_i],
                            "kinds": {str(final_i): "pivot"},
                            "sorted": [final_i],
                            "phase": phase,
                        },
                        "description": (
                            f"Pivot {pivot_value} is fixed at [{final_i}]. "
                            "Conquer the left and right sub-ranges next."
                        ),
                    }
                )
            else:
                phase = phase if phase.startswith("Partition") else "Partition around pivot"
                out.append(
                    _copy_event(
                        e,
                        description=(
                            f"Swap {left_v} and {right_v} so values ≤ pivot gather on the left "
                            f"([{i}] ↔ [{j}])."
                        ),
                        data_extra={"phase": phase},
                    )
                )
            continue

        if et == "return":
            frame = str(data.get("frame") or "")
            if "partition" in frame.lower():
                out.append(
                    _copy_event(
                        e,
                        description="Partition finished  -  pivot is in place; recurse both sides.",
                        data_extra={"phase": "Pivot fixed"},
                    )
                )
                continue
            if frame.lower() in {"qs", "quicksort"} or (
                frame != algo and "quick" in frame.lower()
            ):
                out.append(
                    _copy_event(
                        e,
                        description="Conquer complete for this sub-range  -  return to the parent.",
                        data_extra={"phase": "Conquer"},
                    )
                )
                continue
            if n > 0 and (frame == algo or frame.endswith("quick_sort")):
                out.append(
                    _highlight_sorted(
                        list(range(n)),
                        all_sorted=list(range(n)),
                        description="Every pivot is fixed. Quick Sort is done.",
                        phase="Complete",
                    )
                )
                out.append(
                    _copy_event(
                        e,
                        description=(
                            "Strategy complete: partition around pivots, then conquer "
                            "both sides recursively."
                        ),
                        data_extra={"phase": "Complete"},
                    )
                )
                continue
            out.append(_copy_event(e, data_extra={"phase": phase}))
            continue

        if et == "write":
            wi = int(data["i"])
            if 0 <= wi < len(array_state):
                array_state[wi] = data.get("value")
            out.append(
                _copy_event(
                    e,
                    description=f"Write {data.get('value')} at [{wi}] during partition.",
                    data_extra={"phase": phase},
                )
            )
            continue

        if et == "highlight":
            kinds = data.get("kinds") or {}
            values = list(kinds.values())
            indices = data.get("indices") or list(kinds.keys())
            probe_idx = None
            try:
                if indices:
                    probe_idx = int(indices[0])
            except (TypeError, ValueError):
                probe_idx = None
            val = (
                array_state[probe_idx]
                if isinstance(probe_idx, int) and 0 <= probe_idx < len(array_state)
                else None
            )
            if "searching" in values or "current" in values:
                desc = e.get("description") or (
                    f"Inspect [{probe_idx}]"
                    + (f"={val}" if val is not None else "")
                    + " against the partition decision."
                )
                out.append(
                    _copy_event(
                        e,
                        description=desc,
                        data_extra={"phase": data.get("phase") or "Inspect"},
                    )
                )
            elif "pivot" in values:
                out.append(
                    _copy_event(
                        e,
                        description=e.get("description")
                        or (
                            f"Pivot at [{probe_idx}]"
                            + (f"={val}" if val is not None else "")
                            + "."
                        ),
                        data_extra={"phase": data.get("phase") or "Choose pivot"},
                    )
                )
            else:
                out.append(
                    _copy_event(
                        e,
                        description=e.get("description")
                        or "Highlight the active partition region.",
                        data_extra={"phase": data.get("phase") or phase},
                    )
                )
            continue
        out.append(_copy_event(e))

    return _dedupe_adjacent(out)


def transform_bfs(events: list[Event], ctx: dict[str, Any]) -> list[Event]:
    """BFS: dequeue → visit → discover/enqueue neighbour → frontier progress."""
    out: list[Event] = []
    phase = "Begin"
    graph_ready = False
    init_graph = ctx.get("graph") if isinstance(ctx.get("graph"), dict) else {}
    init_nodes = init_graph.get("nodes") if isinstance(init_graph, dict) else None
    expected_nodes = len(init_nodes) if isinstance(init_nodes, list) else 0

    for e in events:
        et = e.get("type")
        data = e.get("data") or {}
        if et == "line":
            continue
        # Graph construction is scaffolding — keep one struct snapshot, not each create.
        if et in {"node", "edge"}:
            continue
        if et == "assign" and str(data.get("name") or "") in _BOOKKEEPING:
            continue
        if et == "assign" and str(data.get("name") or "").startswith("__"):
            continue
        if et == "call":
            out.append(
                _copy_event(
                    e,
                    description=(
                        "Breadth-first search begins. Visit nodes layer by layer: "
                        "dequeue, visit, then enqueue undiscovered neighbours."
                    ),
                    data_extra={"phase": "Begin"},
                )
            )
            continue
        if et == "struct":
            name = str(data.get("name") or "")
            if name == "graph":
                value = data.get("value") or {}
                nodes = value.get("nodes") if isinstance(value, dict) else None
                edges = value.get("edges") if isinstance(value, dict) else None
                n_nodes = len(nodes) if isinstance(nodes, list) else 0
                n_edges = len(edges) if isinstance(edges, list) else 0
                authored = (e.get("description") or "").strip()
                min_nodes = expected_nodes if expected_nodes > 0 else 3
                # When initial graph is seeded, keep only the authored layout snapshot.
                if expected_nodes > 0 and not authored:
                    continue
                if not authored and (n_nodes < min_nodes or n_edges == 0):
                    continue
                if graph_ready and not authored:
                    continue
                graph_ready = True
                out.append(
                    _copy_event(
                        e,
                        description=authored
                        or "Graph ready — the frontier starts empty.",
                        data_extra={"phase": phase},
                    )
                )
                continue
            if name == "queue":
                q = data.get("value")
                out.append(
                    _copy_event(
                        e,
                        description=e.get("description")
                        or f"Frontier queue = {q}.",
                        data_extra={"phase": phase},
                    )
                )
                continue
            continue
        if et == "highlight":
            desc = (e.get("description") or "").strip()
            kinds = data.get("kinds") or {}
            values = list(kinds.values())
            if "active" in values or "current" in values:
                phase = "Dequeue and visit"
                out.append(
                    _copy_event(
                        e,
                        description=desc
                        or "Dequeue the next frontier node and visit it.",
                        data_extra={"phase": phase},
                    )
                )
            elif "visited" in values:
                phase = "Frontier progress"
                out.append(
                    _copy_event(
                        e,
                        description=desc
                        or "Mark the node visited — the frontier advances.",
                        data_extra={"phase": phase},
                    )
                )
            else:
                if "discover" in desc.lower() or "frontier grows" in desc.lower():
                    phase = "Discover / enqueue neighbour"
                elif "visit" in desc.lower():
                    phase = "Dequeue and visit"
                out.append(
                    _copy_event(
                        e,
                        description=desc or "Update the frontier / visited set.",
                        data_extra={"phase": phase},
                    )
                )
            continue
        if et == "focus":
            entity = data.get("entity")
            phase = "Dequeue and visit"
            out.append(
                _copy_event(
                    e,
                    description=e.get("description")
                    or (f"Focus on node {entity}." if entity else "Focus the current node."),
                    data_extra={"phase": phase},
                )
            )
            continue
        if et == "assign":
            name = str(data.get("name") or "")
            value = data.get("value")
            authored = (e.get("description") or "").strip()
            if name in {"queue", "frontier", "q"}:
                phase = "Discover / enqueue neighbour"
                out.append(
                    _copy_event(
                        e,
                        description=authored
                        or f"Frontier queue = {value}.",
                        data_extra={"phase": phase},
                    )
                )
                continue
            if name in {"node", "u", "v", "curr", "current"}:
                phase = "Dequeue and visit"
                out.append(
                    _copy_event(
                        e,
                        description=authored
                        or f"Process node {value}.",
                        data_extra={"phase": phase},
                    )
                )
                continue
            if name in {"visited", "seen"}:
                phase = "Frontier progress"
                out.append(
                    _copy_event(
                        e,
                        description=authored
                        or f"Visited set = {value}.",
                        data_extra={"phase": phase},
                    )
                )
                continue
            continue
        if et == "compare":
            out.append(
                _copy_event(
                    e,
                    description="Decide whether this neighbour is still undiscovered.",
                    data_extra={"phase": "Discover / enqueue neighbour"},
                )
            )
            continue
        if et == "return":
            out.append(
                _copy_event(
                    e,
                    description="BFS complete — every reachable node was visited by layers.",
                    data_extra={"phase": "Complete"},
                )
            )
            continue
        if et in ("swap", "write"):
            continue
        out.append(_copy_event(e, data_extra={"phase": phase}))

    return _dedupe_adjacent(out)


def transform_dfs(events: list[Event], ctx: dict[str, Any]) -> list[Event]:
    """DFS: visit → explore edge → recursive descent → backtrack."""
    out: list[Event] = []
    phase = "Begin"
    depth = 0

    for e in events:
        et = e.get("type")
        data = e.get("data") or {}
        if et == "line":
            continue
        if et == "assign" and str(data.get("name") or "") in _BOOKKEEPING:
            continue
        if et == "assign" and str(data.get("name") or "").startswith("__"):
            continue
        if et == "call":
            depth += 1
            if depth == 1:
                out.append(
                    _copy_event(
                        e,
                        description=(
                            "Depth-first search begins. Visit a node, explore an edge "
                            "deeply, then backtrack when the path ends."
                        ),
                        data_extra={"phase": "Begin"},
                    )
                )
            else:
                phase = "Recursive descent"
                out.append(
                    _copy_event(
                        e,
                        description="Recursive descent  -  explore deeper along this edge.",
                        data_extra={"phase": phase},
                    )
                )
            continue
        if et == "return":
            if depth > 1:
                depth -= 1
                phase = "Backtrack"
                out.append(
                    _copy_event(
                        e,
                        description="Backtrack  -  this path is exhausted; try another edge.",
                        data_extra={"phase": phase},
                    )
                )
            else:
                depth = max(0, depth - 1)
                out.append(
                    _copy_event(
                        e,
                        description="DFS complete  -  every reachable path was explored.",
                        data_extra={"phase": "Complete"},
                    )
                )
            continue
        if et == "highlight":
            kinds = data.get("kinds") or {}
            values = list(kinds.values())
            if "active" in values or "current" in values:
                phase = "Visit"
                out.append(
                    _copy_event(
                        e,
                        description="Visit the current node.",
                        data_extra={"phase": phase},
                    )
                )
            elif "visited" in values:
                out.append(
                    _copy_event(
                        e,
                        description="Mark visited so we do not re-explore this node.",
                        data_extra={"phase": phase},
                    )
                )
            else:
                phase = "Explore edge"
                out.append(
                    _copy_event(
                        e,
                        description=e.get("description") or "Explore an outgoing edge.",
                        data_extra={"phase": phase},
                    )
                )
            continue
        if et == "compare":
            phase = "Explore edge"
            out.append(
                _copy_event(
                    e,
                    description="Decide whether this neighbour is still unexplored.",
                    data_extra={"phase": phase},
                )
            )
            continue
        if et == "assign":
            name = str(data.get("name") or "")
            if name in {"node", "u", "v", "curr", "current"}:
                phase = "Visit"
                out.append(
                    _copy_event(
                        e,
                        description=f"Focus node {data.get('value')}.",
                        data_extra={"phase": phase},
                    )
                )
            continue
        if et in ("swap", "write"):
            continue
        out.append(_copy_event(e, data_extra={"phase": phase}))

    return _dedupe_adjacent(out)


def transform_dijkstra(events: list[Event], ctx: dict[str, Any]) -> list[Event]:
    """Dijkstra: settle closest node → relax edge → distance improves / no improvement."""
    out: list[Event] = []
    phase = "Begin"

    for e in events:
        et = e.get("type")
        data = e.get("data") or {}
        if et == "line":
            continue
        if et == "assign" and str(data.get("name") or "") in _BOOKKEEPING:
            continue
        if et == "assign" and str(data.get("name") or "").startswith("__"):
            continue
        if et == "call":
            out.append(
                _copy_event(
                    e,
                    description=(
                        "Dijkstra begins. Repeatedly settle the closest unsettled node, "
                        "then relax its outgoing edges."
                    ),
                    data_extra={"phase": "Begin"},
                )
            )
            continue
        if et == "highlight":
            kinds = data.get("kinds") or {}
            values = list(kinds.values())
            if "visited" in values or "sorted" in values:
                phase = "Settle closest node"
                out.append(
                    _copy_event(
                        e,
                        description="Settle the closest unsettled node  -  its distance is final.",
                        data_extra={"phase": phase},
                    )
                )
            elif "active" in values or "current" in values:
                phase = "Relax edge"
                out.append(
                    _copy_event(
                        e,
                        description="Focus the node whose edges we are relaxing.",
                        data_extra={"phase": phase},
                    )
                )
            else:
                out.append(
                    _copy_event(
                        e,
                        description=e.get("description") or "Update Dijkstra focus.",
                        data_extra={"phase": phase},
                    )
                )
            continue
        if et == "compare":
            vals = data.get("values")
            phase = "Relax edge"
            if isinstance(vals, list) and len(vals) >= 2:
                desc = (
                    f"Relax: does distance {vals[0]} improve on best-known {vals[1]}?"
                )
            else:
                desc = "Relax this edge  -  does the neighbour's best distance improve?"
            out.append(_copy_event(e, description=desc, data_extra={"phase": phase}))
            continue
        if et == "assign":
            name = str(data.get("name") or "")
            if "dist" in name.lower() or name in {"d", "distance", "best"}:
                phase = "Distance improves"
                out.append(
                    _copy_event(
                        e,
                        description=(
                            f"Distance update: {name} becomes {data.get('value')} "
                            "(improvement accepted)."
                        ),
                        data_extra={"phase": phase},
                    )
                )
                continue
            if name in {"u", "v", "node", "curr", "current"}:
                phase = "Settle closest node"
                out.append(
                    _copy_event(
                        e,
                        description=f"Consider node {data.get('value')}.",
                        data_extra={"phase": phase},
                    )
                )
                continue
            continue
        if et == "return":
            out.append(
                _copy_event(
                    e,
                    description="Dijkstra complete  -  every reachable node has a best distance.",
                    data_extra={"phase": "Complete"},
                )
            )
            continue
        if et in ("swap", "write"):
            continue
        out.append(_copy_event(e, data_extra={"phase": phase}))

    return _dedupe_adjacent(out)


def transform_heap(events: list[Event], ctx: dict[str, Any]) -> list[Event]:
    """Heap teaching story: compare with children → choose → swap → sift / extract."""
    n = _array_len(ctx)
    out: list[Event] = []
    array_state = list(ctx.get("array") or [])
    phase = "Begin"
    parent_i: Optional[int] = None
    left_i: Optional[int] = None
    right_i: Optional[int] = None
    heap_size: Optional[int] = n if n else None
    began = False
    swapped_in_sift = False
    compared_in_sift = False

    def _val(idx: Optional[int]) -> Any:
        if isinstance(idx, int) and 0 <= idx < len(array_state):
            return array_state[idx]
        return "?"

    def _emit_compare_children() -> None:
        nonlocal phase, compared_in_sift
        if parent_i is None:
            return
        phase = "Compare with children"
        parent_v = _val(parent_i)
        kinds = {str(parent_i): "current"}
        if left_i is not None and (
            heap_size is None or left_i < heap_size
        ):
            kinds[str(left_i)] = "comparing"
        if right_i is not None and (
            heap_size is None or right_i < heap_size
        ):
            kinds[str(right_i)] = "comparing"
        if (
            left_i is not None
            and (right_i is None or (isinstance(heap_size, int) and right_i >= heap_size))
        ):
            desc = (
                f"Compare {parent_v} at [{parent_i}] with its left child "
                f"{_val(left_i)} at [{left_i}]."
            )
        elif left_i is not None and right_i is not None:
            desc = (
                f"Compare {parent_v} with its children {_val(left_i)} "
                f"(left [{left_i}]) and {_val(right_i)} (right [{right_i}])."
            )
        else:
            desc = f"Compare {parent_v} at [{parent_i}] with its children."
        out.append(
            {
                "type": "highlight",
                "data": {
                    "indices": [int(k) for k in kinds],
                    "kinds": kinds,
                    "phase": phase,
                },
                "description": desc,
            }
        )
        compared_in_sift = True

    for e in events:
        et = e.get("type")
        data = e.get("data") or {}

        if et == "line":
            continue

        if et == "call":
            frame = str(data.get("frame") or "")
            args = data.get("args") or {}
            if not began:
                began = True
                out.append(
                    _copy_event(
                        e,
                        description=(
                            "Build a heap, then repeatedly extract the root. "
                            "Watch parent/child comparisons restore the heap property."
                        ),
                        data_extra={"phase": "Begin"},
                    )
                )
                continue
            if "sift" in frame.lower():
                try:
                    parent_i = int(args.get("i", args.get("start", 0)))
                except (TypeError, ValueError):
                    parent_i = None
                try:
                    heap_size = int(args.get("size", args.get("end", n)))
                except (TypeError, ValueError):
                    pass
                left_i = right_i = None
                swapped_in_sift = False
                compared_in_sift = False
                phase = "Sift down"
                # Silent entry — the next compare/choose carries the teaching beat.
                continue
            continue

        if et == "return":
            frame = str(data.get("frame") or "")
            if "sift" in frame.lower():
                # Only narrate restoration when we looked and did not need to swap,
                # or after a sift that actually moved values.
                if compared_in_sift and not swapped_in_sift:
                    phase = "Heap restored"
                    out.append(
                        _copy_event(
                            e,
                            description=(
                                f"Node {_val(parent_i)} at [{parent_i}] has no smaller child. "
                                "The heap property is restored."
                                if parent_i is not None
                                else (
                                    "No smaller child remains. "
                                    "The heap property is restored."
                                )
                            ),
                            data_extra={"phase": phase},
                        )
                    )
                continue
            val = data.get("value")
            if isinstance(val, list):
                out.append(
                    _copy_event(
                        e,
                        description=f"Extraction complete. Sorted order is {val}.",
                        data_extra={"phase": "Complete"},
                    )
                )
            else:
                out.append(
                    _copy_event(
                        e,
                        description="Heap work is complete.",
                        data_extra={"phase": "Complete"},
                    )
                )
            continue

        if et == "assign":
            name = str(data.get("name") or "")
            value = data.get("value")
            if name in {"i", "start"} and isinstance(value, int):
                parent_i = value
                continue
            if name == "size" and isinstance(value, int):
                heap_size = value
                continue
            if name == "left" and isinstance(value, int):
                left_i = (
                    value
                    if heap_size is None or value < heap_size
                    else None
                )
                continue
            if name == "right" and isinstance(value, int):
                right_i = (
                    value
                    if heap_size is None or value < heap_size
                    else None
                )
                # Both child slots resolved — emit one combined compare beat.
                if left_i is not None and not compared_in_sift:
                    _emit_compare_children()
                continue
            if name == "smallest" and isinstance(value, int):
                # Choice is narrated on the swap that follows.
                continue
            if name == "end" and isinstance(value, int):
                # Size shrink is implied by extract swap + output.
                heap_size = value
                continue
            if name in {"out", "output", "result"} and isinstance(value, list):
                phase = "Extract min"
                last = value[-1] if value else None
                out.append(
                    _copy_event(
                        e,
                        description=(
                            f"Move the minimum element {last} into the output."
                            if last is not None
                            else "Append the extracted minimum to the output."
                        ),
                        data_extra={"phase": phase},
                    )
                )
                continue
            if name in _BOOKKEEPING or name.startswith("__"):
                continue
            continue

        if et == "compare":
            # One teaching beat per parent check (raw compares are left+right probes).
            if not compared_in_sift and left_i is not None:
                _emit_compare_children()
            else:
                compared_in_sift = True
            continue

        if et == "swap":
            i, j = int(data["i"]), int(data["j"])
            before_i = array_state[i] if 0 <= i < len(array_state) else "?"
            before_j = array_state[j] if 0 <= j < len(array_state) else "?"
            if 0 <= i < len(array_state) and 0 <= j < len(array_state):
                a, b = array_state[i], array_state[j]
                array_state[i], array_state[j] = b, a
            extract_swap = i == 0 and isinstance(heap_size, int) and j == heap_size - 1
            extract_swap = extract_swap or (
                j == 0 and isinstance(heap_size, int) and i == heap_size - 1
            )
            if extract_swap:
                phase = "Extract min"
                root_v = before_i if i == 0 else before_j
                last_v = before_j if i == 0 else before_i
                out.append(
                    _copy_event(
                        e,
                        description=(
                            f"Move the minimum {root_v} toward the sorted suffix / output, "
                            f"and bring {last_v} up to the root — then sift down."
                        ),
                        data_extra={"phase": phase},
                    )
                )
            else:
                if not compared_in_sift:
                    _emit_compare_children()
                phase = "Sift swap"
                child_v = before_j if parent_i == i else before_i
                parent_v = before_i if parent_i == i else before_j
                out.append(
                    _copy_event(
                        e,
                        description=(
                            f"{child_v} is the smaller child, so swap {parent_v} with "
                            f"{child_v} ([{i}] ↔ [{j}]). Continue sifting because the "
                            "heap property may still be broken below."
                        ),
                        data_extra={"phase": phase},
                    )
                )
                swapped_in_sift = True
            parent_i = j if parent_i == i else parent_i
            left_i = right_i = None
            compared_in_sift = False
            continue

        if et == "write":
            wi = int(data["i"])
            if 0 <= wi < len(array_state):
                array_state[wi] = data.get("value")
            # Swaps already teach the mutation.
            continue

        if et == "highlight":
            authored = (e.get("description") or "").strip()
            if not authored:
                continue
            out.append(
                _copy_event(
                    e,
                    description=authored,
                    data_extra={"phase": data.get("phase") or phase},
                )
            )
            continue

        if et == "struct":
            name = str(data.get("name") or "")
            authored = (e.get("description") or "").strip()
            if name in {"heap", "array"} and not authored:
                continue
            if name == "output":
                out.append(
                    _copy_event(
                        e,
                        description=authored or "Update the output view.",
                        data_extra={"phase": phase},
                    )
                )
            continue

    return _dedupe_adjacent(out)


def transform_binary_search(events: list[Event], ctx: dict[str, Any]) -> list[Event]:
    """Binary search story: keep window bounds + each mid probe on the array."""
    out: list[Event] = []
    array = list(ctx.get("array") or [])
    target: Any = None
    lo: Any = None
    hi: Any = None
    mid: Any = None

    for e in events:
        et = e.get("type")
        data = e.get("data") or {}

        if et == "line":
            continue

        if et == "call":
            args = data.get("args") or {}
            if "target" in args:
                target = args.get("target")
            out.append(
                _copy_event(
                    e,
                    description=(
                        f"Binary search begins looking for {target} "
                        "in a sorted array. Watch the search window shrink."
                        if target is not None
                        else "Binary search begins. Watch the search window shrink around the target."
                    ),
                    data_extra={"phase": "Begin"},
                )
            )
            continue

        if et == "assign":
            name = str(data.get("name") or "")
            value = data.get("value")
            if name in {"lo", "low", "start", "left"} and isinstance(value, int):
                lo = value
                probe_val = (
                    array[mid]
                    if isinstance(mid, int) and 0 <= mid < len(array)
                    else None
                )
                if mid is not None and target is not None and probe_val is not None:
                    desc = (
                        f"{probe_val} < {target}, so discard the left half. "
                        f"New window starts at [{value}]."
                    )
                else:
                    desc = f"Search window left bound → [{value}]."
                out.append(
                    _copy_event(
                        e,
                        description=desc,
                        data_extra={"phase": "Narrow"},
                    )
                )
                # Clear mid probe glow — interval band comes from lo/hi vars.
                out.append(
                    {
                        "type": "highlight",
                        "data": {"clear": True, "phase": "Narrow"},
                        "description": desc,
                    }
                )
                continue
            if name in {"hi", "high", "end", "right"} and isinstance(value, int):
                hi = value
                probe_val = (
                    array[mid]
                    if isinstance(mid, int) and 0 <= mid < len(array)
                    else None
                )
                if mid is not None and target is not None and probe_val is not None:
                    desc = (
                        f"{probe_val} > {target}, so discard the right half. "
                        f"New window ends at [{value}]."
                    )
                else:
                    desc = f"Search window right bound → [{value}]."
                out.append(
                    _copy_event(
                        e,
                        description=desc,
                        data_extra={"phase": "Narrow"},
                    )
                )
                out.append(
                    {
                        "type": "highlight",
                        "data": {"clear": True, "phase": "Narrow"},
                        "description": desc,
                    }
                )
                continue
            if name == "mid":
                mid = value
                probe = (
                    array[value]
                    if isinstance(value, int) and 0 <= value < len(array)
                    else "?"
                )
                out.append(
                    _copy_event(
                        e,
                        description=(
                            f"Probe midpoint [{value}] (value {probe})"
                            + (f" against target {target}." if target is not None else ".")
                        ),
                        data_extra={"phase": "Probe"},
                    )
                )
                # Visual focus on the probed slot even if no highlight event followed.
                if isinstance(value, int):
                    out.append(
                        {
                            "type": "highlight",
                            "data": {
                                "indices": [value],
                                "kinds": {str(value): "searching"},
                                "phase": "Probe",
                            },
                            "description": (
                                f"Examine arr[{value}] = {probe}."
                                + (
                                    f" Equal to {target}?"
                                    if target is not None
                                    else ""
                                )
                            ),
                        }
                    )
                continue
            if name in _BOOKKEEPING or name.startswith("__"):
                continue
            out.append(_copy_event(e))
            continue

        if et == "highlight":
            kinds = data.get("kinds") or {}
            idx = None
            if data.get("indices"):
                idx = data["indices"][0]
            elif kinds:
                try:
                    idx = int(next(iter(kinds.keys())))
                except (StopIteration, ValueError, TypeError):
                    idx = None
            if isinstance(idx, int) and 0 <= idx < len(array):
                out.append(
                    _copy_event(
                        e,
                        description=(
                            f"Examine arr[{idx}] = {array[idx]}."
                            + (
                                f" Equal to {target}?"
                                if target is not None
                                else ""
                            )
                        ),
                        data_extra={
                            "phase": "Probe",
                            "indices": [idx],
                            "kinds": {str(idx): "searching"},
                        },
                    )
                )
            else:
                out.append(_copy_event(e, data_extra={"phase": "Probe"}))
            continue

        if et == "return":
            val = data.get("value")
            if isinstance(val, int) and val >= 0:
                # Highlight before return so the story still closes on return.
                out.append(
                    {
                        "type": "highlight",
                        "data": {
                            "indices": [val],
                            "kinds": {str(val): "found"},
                            "phase": "Complete",
                        },
                        "description": f"Mark index [{val}] as found.",
                    }
                )
                desc = (
                    f"Found {target} at index [{val}]."
                    if target is not None
                    else f"Found target at index [{val}]."
                )
                out.append(
                    _copy_event(
                        e,
                        description=desc,
                        data_extra={"phase": "Complete"},
                    )
                )
            else:
                out.append(
                    _copy_event(
                        e,
                        description=(
                            f"Target {target} is not in the array."
                            if target is not None
                            else "Target is not in the array."
                        ),
                        data_extra={"phase": "Complete"},
                    )
                )
            continue

        if et == "compare":
            # Pairwise index compares are rare in binary search; keep if present.
            out.append(_copy_event(e, data_extra={"phase": "Probe"}))
            continue

        out.append(_copy_event(e))

    # Silence unused window trackers for linters in constrained transforms.
    _ = (lo, hi, mid)
    return _dedupe_adjacent(out)


def transform_generic(events: list[Event], ctx: dict[str, Any]) -> list[Event]:
    """Algorithm-agnostic teaching layer when no named story fits."""
    out: list[Event] = []
    array_state = list(ctx.get("array") or [])
    # Track variable values for assign descriptions
    var_values: dict[str, Any] = {}
    for e in events:
        et = e.get("type")
        data = e.get("data") or {}
        if et == "line":
            continue
        if et == "assign":
            name = str(data.get("name") or "")
            value = data.get("value")
            if name == "array":
                out.extend(
                    _array_writes(
                        e,
                        array_state,
                        description="Write {value} at position [{index}].",
                    )
                )
                continue
            if name.startswith("__"):
                continue
            # Keep teaching bounds / pivots under generic — do not treat them as
            # bookkeeping noise (dedicated sort profiles still filter as needed).
            teaching_bounds = {
                "lo",
                "hi",
                "low",
                "high",
                "start",
                "end",
                "mid",
                "left",
                "right",
                "pivot",
                "key",
                "target",
                "queue",
                "frontier",
                "visited",
                "node",
                "curr",
                "current",
                "dist",
                "out",
            }
            if name in _BOOKKEEPING and name not in teaching_bounds:
                continue
            # Build description showing the change
            prev = var_values.get(name)
            var_values[name] = value
            if prev is not None and prev != value:
                desc = f"Update {name}: {prev} → {value}"
            else:
                desc = f"Set {name} = {value}"
            out.append(
                _copy_event(
                    e,
                    description=e.get("description") or desc,
                )
            )
            continue
        if et == "call":
            out.append(
                _copy_event(
                    e,
                    description=e.get("description")
                    or "The algorithm starts. Watch each decision, not every line of code.",
                    data_extra={"phase": "Begin"},
                )
            )
            continue
        if et == "return":
            out.append(
                _copy_event(
                    e,
                    description=e.get("description")
                    or "The algorithm finishes. Reflect on the strategy you just watched.",
                    data_extra={"phase": "Complete"},
                )
            )
            continue
        if et == "compare":
            i, j = data.get("i"), data.get("j")
            vals = data.get("values")
            is_scalar_compare = j == -1
            if isinstance(vals, list) and len(vals) >= 2:
                left_val, right_val = vals[0], vals[1]
                if is_scalar_compare:
                    # Scalar comparison: arr[i] vs scalar
                    # Determine operator from description or default to ">"
                    op = ">"
                    if "with <" in (e.get("description") or ""):
                        op = "<"
                    elif "with <=" in (e.get("description") or ""):
                        op = "<="
                    elif "with >=" in (e.get("description") or ""):
                        op = ">="
                    elif "with ==" in (e.get("description") or ""):
                        op = "=="
                    elif "with !=" in (e.get("description") or ""):
                        op = "!="
                    desc = f"Compare arr[{i}] ({left_val}) {op} {right_val} (current max)"
                else:
                    desc = (
                        f"Decision: compare {left_val} and {right_val} "
                        f"(positions [{i}] and [{j}]). Which path should we take?"
                    )
            else:
                desc = f"Decision: compare positions [{i}] and [{j}]."
            out.append(_copy_event(e, description=e.get("description") or desc))
            continue
        if et == "swap":
            i, j = data.get("i"), data.get("j")
            out.append(
                _copy_event(
                    e,
                    description=e.get("description")
                    or f"Action: exchange positions [{i}] and [{j}]  -  the structure changes.",
                )
            )
            continue
        if et == "write":
            out.append(
                _copy_event(
                    e,
                    description=e.get("description")
                    or f"Write {data.get('value')} at [{data.get('i')}].",
                )
            )
            continue
        if et == "highlight":
            kinds = data.get("kinds") or {}
            idx = None
            if data.get("indices"):
                idx = data["indices"][0]
            elif kinds:
                try:
                    idx = int(next(iter(kinds.keys())))
                except (StopIteration, ValueError, TypeError):
                    idx = None
            arr = array_state
            val = arr[idx] if isinstance(idx, int) and 0 <= idx < len(arr) else None
            if isinstance(idx, int):
                desc = (
                    f"Inspect position [{idx}]"
                    + (f" (value {val})" if val is not None else "")
                    + "."
                )
            else:
                desc = e.get("description") or "Inspect the highlighted positions."
            out.append(
                _copy_event(
                    e,
                    description=e.get("description") or desc,
                    data_extra={"phase": data.get("phase") or "Inspect"},
                )
            )
            continue
        out.append(_copy_event(e))
    return _dedupe_adjacent(out)


def transform_single_number(events: list[Event], ctx: dict[str, Any]) -> list[Event]:
    """LeetCode 136 — XOR fold: each visit cancels pairs; remainder is the answer."""
    out: list[Event] = []
    running: Any = 0
    seen_result = False

    for e in events:
        et = e.get("type")
        data = e.get("data") or {}

        if et == "line":
            continue
        if et == "compare":
            continue
        if et == "call":
            out.append(
                _copy_event(
                    e,
                    description=(
                        "Single Number: every value appears twice except one. "
                        "XOR cancels pairs (a^a=0), so the lone value remains."
                    ),
                    data_extra={"phase": "Begin"},
                )
            )
            continue
        if et == "highlight":
            kinds = data.get("kinds") or {}
            idx = None
            if data.get("indices"):
                idx = data["indices"][0]
            elif kinds:
                idx = int(next(iter(kinds.keys())))
            arr = ctx.get("array") or []
            val = arr[idx] if isinstance(idx, int) and 0 <= idx < len(arr) else "?"
            out.append(
                _copy_event(
                    e,
                    description=(
                        f"Visit nums[{idx}] = {val}. Fold it into the running XOR."
                    ),
                    data_extra={"phase": "Fold XOR"},
                )
            )
            continue
        if et == "assign":
            name = data.get("name")
            if name not in ("result", "ans", "answer", "xor", "acc", "x"):
                continue
            new_v = data.get("value")
            if not seen_result and new_v == 0:
                seen_result = True
                out.append(
                    _copy_event(
                        e,
                        description="Start with XOR = 0 (identity for XOR).",
                        data_extra={"phase": "Fold XOR"},
                    )
                )
                running = 0
                continue
            out.append(
                _copy_event(
                    e,
                    description=(
                        f"Running XOR becomes {new_v}. "
                        "Duplicates cancel; the unique value persists."
                    ),
                    data_extra={"phase": "Fold XOR"},
                )
            )
            running = new_v
            seen_result = True
            continue
        if et == "return":
            val = data.get("value", running)
            out.append(
                _copy_event(
                    e,
                    description=(
                        f"Done - the single number is {val}. "
                        "All pairs cancelled; only the unique bits remain."
                    ),
                    data_extra={"phase": "Complete"},
                )
            )
            continue
        out.append(_copy_event(e))

    return _dedupe_adjacent(out)


def _dedupe_adjacent(events: list[Event]) -> list[Event]:
    """Drop consecutive events that do not change teaching content."""
    if not events:
        return events
    out = [events[0]]
    for e in events[1:]:
        prev = out[-1]
        if (
            e.get("type") == prev.get("type")
            and e.get("data") == prev.get("data")
            and e.get("description") == prev.get("description")
        ):
            continue
        out.append(e)
    return out


def resolve_profile(name: str) -> str:
    key = (name or "").lower().replace("-", "_")
    if "bubble" in key:
        return "bubble"
    if "selection" in key:
        return "selection"
    if "insertion" in key:
        return "insertion"
    if "merge" in key:
        return "merge"
    if "quick" in key:
        return "quick"
    if (
        "binary_search" in key
        or "binsearch" in key
        or key in {"binarysearch", "bsearch"}
    ):
        return "binary_search"
    if "single_number" in key or key in {"single", "singlenumber", "lc136"}:
        return "single_number"
    if key in {"dfs", "depth_first", "depthfirst"} or "depth_first" in key:
        return "dfs"
    if key in {"bfs", "breadth_first", "breadthfirst"} or "breadth_first" in key:
        return "bfs"
    if "dijkstra" in key:
        return "dijkstra"
    if (
        "heap" in key
        or key in {"heapsort", "heapify", "sift_down", "sift_up"}
    ):
        return "heap"
    if "counting" in key:
        return "counting"
    if "radix" in key:
        return "radix"
    if "bucket" in key:
        return "bucket"
    if "shell" in key:
        return "shell"
    if "jump" in key:
        return "jump"
    if "interpolation" in key:
        return "interpolation"
    if "exponential" in key:
        return "exponential"
    if "bellman" in key:
        return "bellman_ford"
    if "floyd" in key or "warshall" in key:
        return "floyd_warshall"
    if key == "prim" or "prim_" in key:
        return "prim"
    if "kruskal" in key:
        return "kruskal"
    if key in {"scc", "kosaraju", "tarjan"}:
        return "scc"
    if "bridge" in key:
        return "bridges"
    if "articulation" in key:
        return "articulation"
    if "avl" in key:
        return "avl"
    if "matrix_chain" in key or "matrixchain" in key:
        return "matrix_chain"
    return "generic"


def _named(base: Transform, label: str) -> Transform:
    def transform(events: list[Event], ctx: dict[str, Any]) -> list[Event]:
        out = base(events, ctx)
        if not out:
            return out
        first = out[0]
        data = dict(first.get("data") or {})
        data.setdefault("phase", label)
        tagged = dict(first)
        tagged["data"] = data
        return [tagged, *out[1:]]

    transform.__name__ = f"transform_{label}"
    return transform


PROFILES: dict[str, Transform] = {
    "bubble": transform_bubble,
    "selection": transform_selection,
    "single_number": transform_single_number,
    "binary_search": transform_binary_search,
    "insertion": transform_insertion,
    "merge": transform_merge,
    "quick": transform_quick,
    "dfs": transform_dfs,
    "bfs": transform_bfs,
    "dijkstra": transform_dijkstra,
    "heap": transform_heap,
    "counting": _named(transform_generic, "counting"),
    "radix": _named(transform_generic, "radix"),
    "bucket": _named(transform_generic, "bucket"),
    "shell": _named(transform_generic, "shell"),
    "jump": _named(transform_binary_search, "jump"),
    "interpolation": _named(transform_binary_search, "interpolation"),
    "exponential": _named(transform_binary_search, "exponential"),
    "bellman_ford": _named(transform_dijkstra, "bellman_ford"),
    "floyd_warshall": _named(transform_dijkstra, "floyd_warshall"),
    "prim": _named(transform_dijkstra, "prim"),
    "kruskal": _named(transform_dijkstra, "kruskal"),
    "scc": _named(transform_dfs, "scc"),
    "bridges": _named(transform_dfs, "bridges"),
    "articulation": _named(transform_dfs, "articulation"),
    "avl": _named(transform_generic, "avl"),
    "matrix_chain": _named(transform_generic, "matrix_chain"),
    "generic": transform_generic,
}
