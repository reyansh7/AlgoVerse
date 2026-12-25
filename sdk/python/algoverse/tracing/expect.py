"""Expected-output comparison and invariants (M9).

Everything reported here is a *confirmed* observation about values Algoverse compared directly, never a guess:

* ``trace(expect=VALUE)``: after the traced function returns, its result is compared with VALUE. Only exact
  builtin types (int, float, bool, str, bytes, None, list, tuple, dict, set, frozenset, nested) are compared, so
  no user ``__eq__``/``__repr__`` ever runs; anything else is reported as *not compared* (never as a mismatch).
* ``trace(check=PREDICATE)``: PREDICATE(result) is called after the return; a falsy answer or an exception is a
  confirmed failure of *your* predicate.
* ``algoverse.check(cond, message, **context)``: an invariant you place in the code. When ``cond`` is falsy
  inside a traced run it records the source line, your context values and the caller's variables, and returns
  ``cond`` unchanged. It never raises and is a no-op outside a traced run.
"""
from __future__ import annotations

from typing import Any

from .failure import safe_repr

UNSET = object()
_SCALARS = (int, float, bool, str, bytes, type(None))
_CONTAINERS = (list, tuple, dict, set, frozenset)
MAX_INVARIANTS = 50


def _comparable(v: Any, depth: int = 0, budget: list[int] | None = None) -> bool:
    budget = budget if budget is not None else [200_000]
    budget[0] -= 1
    if budget[0] < 0 or depth > 8:
        return False
    t = type(v)
    if t in _SCALARS:
        return True
    if t in (list, tuple, set, frozenset):
        return all(_comparable(x, depth + 1, budget) for x in v)
    if t is dict:
        return all(_comparable(k, depth + 1, budget) and _comparable(x, depth + 1, budget) for k, x in v.items())
    return False


def first_difference(got: Any, want: Any, path: str = "") -> str:
    tg, tw = type(got), type(want)
    if tg is not tw:
        return f"{path or 'value'}: type {tg.__name__} vs expected {tw.__name__}"
    if tg in (list, tuple):
        for i in range(min(len(got), len(want))):
            if not (got[i] == want[i]) or type(got[i]) is not type(want[i]):
                return first_difference(got[i], want[i], f"{path}[{i}]")
        return f"{path or 'value'}: length {len(got)} vs expected {len(want)}"
    if tg is dict:
        for k in want:
            if k not in got:
                return f"{path or 'value'}: key {safe_repr(k)} is missing"
        for k in got:
            if k not in want:
                return f"{path or 'value'}: unexpected key {safe_repr(k)}"
        for k in want:
            if not (got[k] == want[k]) or type(got[k]) is not type(want[k]):
                return first_difference(got[k], want[k], f"{path}[{safe_repr(k)}]")
    if tg in (set, frozenset):
        extra, missing = got - want, want - got
        return f"{path or 'value'}: {len(extra)} unexpected and {len(missing)} missing member(s)"
    if tg is str:
        for i in range(min(len(got), len(want))):
            if got[i] != want[i]:
                return f"{path or 'value'}: first differing character at index {i} ({got[i]!r} vs expected {want[i]!r})"
        return f"{path or 'value'}: length {len(got)} vs expected {len(want)}"
    return f"{path or 'value'}: got {safe_repr(got)}, expected {safe_repr(want)}"


def expectation_diag(result: Any, expected: Any) -> tuple[dict | None, str]:
    """(diag fields or None when it matched, status in met|failed|not_compared)."""
    if not (_comparable(result) and _comparable(expected)):
        return ({
            "level": "warning", "code": "expectation_not_compared",
            "message": "the expected value was not compared: only builtin values are compared",
            "hint": "Comparing custom objects would run their __eq__ (user code); pass a builtin value or use check=.",
            "component": "trace", "data": {"category": "expectation", "certainty": "confirmed", "got": safe_repr(result)},
        }, "not_compared")
    if result == expected and type(result) is type(expected):
        return None, "met"
    diff = first_difference(result, expected)
    return ({
        "level": "error", "code": "expectation_failed",
        "message": f"returned {safe_repr(result)}, expected {safe_repr(expected)}",
        "hint": f"{diff}. Confirmed: the two values were compared directly after the function returned.",
        "component": "trace",
        "data": {"category": "expectation", "certainty": "confirmed", "got": safe_repr(result),
                 "expected": safe_repr(expected), "first_difference": diff},
    }, "failed")


def predicate_diag(result: Any, fn: Any) -> tuple[dict | None, str]:
    name = getattr(fn, "__name__", "check")
    name = name if type(name) is str else "check"
    try:
        ok = fn(result)
    except Exception as exc:  # noqa: BLE001 - the predicate is user code
        t = type(exc).__name__
        return ({
            "level": "error", "code": "check_raised",
            "message": f"check={name}() raised {t} on the returned value",
            "hint": f"Confirmed: your predicate raised {t}; the traced function itself returned normally.",
            "component": "trace", "data": {"category": "expectation", "certainty": "confirmed", "got": safe_repr(result), "type": t},
        }, "failed")
    if ok:
        return None, "met"
    return ({
        "level": "error", "code": "check_failed",
        "message": f"check={name}() is false for the returned value {safe_repr(result)}",
        "hint": "Confirmed: your predicate returned a falsy value for the function's result.",
        "component": "trace", "data": {"category": "expectation", "certainty": "confirmed", "got": safe_repr(result)},
    }, "failed")


def invariant_diag(rec: Any, message: str, context: dict, frame: Any) -> dict:
    import linecache

    fname = frame.f_code.co_filename
    line = frame.f_lineno
    text = (linecache.getline(fname, line) or "").strip()
    locs: dict[str, str] = {}
    try:
        for k, v in list(frame.f_locals.items()):
            if k.startswith("_") or len(locs) >= 12:
                continue
            locs[k] = safe_repr(v)
    except Exception:  # noqa: BLE001, S110 - context for a message; the failed invariant is recorded either way
        pass
    ctx = {str(k): safe_repr(v) for k, v in list(context.items())[:12]}
    where = f"{fname.rsplit('/', 1)[-1].rsplit(chr(92), 1)[-1]}:{line}"
    msg = message or "invariant violated"
    return {
        "level": "error", "code": "invariant_violated",
        "message": f"{msg} ({where})",
        "hint": f"Confirmed at event {len(rec._log.events)}: check(...) on `{text}` was falsy. "
                f"Variables then: " + (", ".join(f"{k}={v}" for k, v in {**locs, **ctx}.items()) or "none"),
        "component": "trace",
        "data": {"category": "invariant", "certainty": "confirmed", "file": fname, "line": line, "text": text,
                 "at_event": len(rec._log.events), "locals": locs, "context": ctx},
    }


def report_lines(name: str, diags: list[dict], tty: bool = False) -> list[str]:
    out: list[str] = []
    red = (lambda s: f"\x1b[31m{s}\x1b[0m") if tty else (lambda s: s)
    for d in diags:
        data = d.get("data", {})
        if d["code"] == "invariant_violated":
            out.append(red(f"✗ invariant violated in {name}: {d['message']}   [confirmed]"))
            out.append(f"    {d['hint']}")
        elif d["level"] == "error":
            out.append(red(f"✗ {name}: {d['message']}   [confirmed]"))
            out.append(f"    {d['hint']}")
        else:
            out.append(f"! {name}: {d['message']}   [{data.get('certainty', 'confirmed')}]")
            out.append(f"    {d['hint']}")
    return out
