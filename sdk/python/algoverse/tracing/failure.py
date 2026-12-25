"""Terminal failure diagnostic for a traced function that raised (M2).

Everything here is read-only and dunder-free:

* values are rendered by :func:`safe_repr`, which formats only exact builtin
  types (``type(v) is int`` ...) and prints ``<TypeName>`` for anything else,
  so no user ``__repr__``/``__str__``/``__eq__``/``__len__`` ever runs;
* the failing column range comes from ``code.co_positions()`` of the frame the
  exception was raised in (observed by CPython);
* the "heuristic" line re-evaluates the failing sub-expression with a tiny
  evaluator over the frame's final locals (names, int constants, + - * // %,
  subscripts of exact list/tuple/dict). It is labelled as a heuristic.

The original exception object and traceback are never modified.
"""
from __future__ import annotations

import ast
import keyword
import os
import re
import sys
from types import TracebackType
from typing import Any, Callable

# The descriptor itself, so a subclass that overrides __traceback__ is not run.
_TB: Callable[[BaseException], TracebackType | None] = vars(BaseException)["__traceback__"].__get__
_IDENT = re.compile(r"[A-Za-z_][A-Za-z0-9_]*")
_MISSING = object()


def safe_repr(v: Any, depth: int = 0, limit: int = 12) -> str:
    t = type(v)
    if v is None or t is bool or t is int or t is float:
        return repr(v)  # exact builtin types: their own C repr, no user code
    if t is str:
        return repr(v if len(v) <= 60 else v[:60]) + ("…" if len(v) > 60 else "")
    if t in (list, tuple, set, frozenset, dict):
        if depth >= 2:
            elided: dict[type, str] = {list: "[…]", tuple: "(…)"}
            return elided.get(t, "{…}")
        if t is dict:
            items = list(dict.items(v))[:limit]
            body = ", ".join(f"{safe_repr(k, depth + 1)}: {safe_repr(x, depth + 1)}" for k, x in items)
            more = ", …" if dict.__len__(v) > limit else ""
            return "{" + body + more + "}"
        seq = list(v)[:limit] if t in (set, frozenset) else v[:limit]
        body = ", ".join(safe_repr(x, depth + 1) for x in seq)
        n = len(v)  # exact builtin container: C-level length
        more = ", …" if n > limit else ""
        if t is tuple:
            return "(" + body + ("," if n == 1 else "") + more + ")"
        if t is list:
            return "[" + body + more + "]"
        return ("{" + body + more + "}") if n else f"{t.__name__}()"
    name = getattr(t, "__name__", None)
    return f"<{name if type(name) is str else 'object'}>"


class _NoValue(Exception):
    pass


def _eval(node: ast.AST, names: dict[str, Any]) -> Any:
    """Restricted, side-effect-free evaluation over exact builtin values."""
    if isinstance(node, ast.Constant) and type(node.value) in (int, str):
        return node.value
    if isinstance(node, ast.Name):
        v = names.get(node.id, _MISSING)
        if v is _MISSING:
            raise _NoValue
        return v
    if isinstance(node, ast.UnaryOp) and isinstance(node.op, ast.USub):
        v = _eval(node.operand, names)
        if type(v) is not int:
            raise _NoValue
        return -v
    if isinstance(node, ast.BinOp) and isinstance(node.op, (ast.Add, ast.Sub, ast.Mult, ast.FloorDiv, ast.Mod)):
        a, b = _eval(node.left, names), _eval(node.right, names)
        if type(a) is not int or type(b) is not int:
            raise _NoValue
        if isinstance(node.op, ast.Add):
            return a + b
        if isinstance(node.op, ast.Sub):
            return a - b
        if isinstance(node.op, ast.Mult):
            return a * b
        if b == 0:
            raise _NoValue
        return a // b if isinstance(node.op, ast.FloorDiv) else a % b
    if isinstance(node, ast.Subscript):
        c = _eval(node.value, names)
        k = _eval(node.slice, names)
        if type(c) in (list, tuple) and type(k) is int and -len(c) <= k < len(c):
            return c[k]
        if type(c) is dict and type(k) in (int, str) and k in c:
            return dict.__getitem__(c, k)
        raise _NoValue
    raise _NoValue


def _num(v: Any) -> bool:
    return type(v) in (int, float)


def explain(segment: str, exc_type: str, names: dict[str, Any]) -> str | None:
    """One heuristic sentence about the failing sub-expression, or None."""
    try:
        node = ast.parse(segment.strip(), mode="eval").body
    except SyntaxError:
        return None
    try:
        if exc_type == "IndexError" and isinstance(node, ast.Subscript):
            c = _eval(node.value, names)
            k = _eval(node.slice, names)
            if type(c) in (list, tuple) and type(k) is int and not (-len(c) <= k < len(c)):
                cs, ks = ast.unparse(node.value), ast.unparse(node.slice)
                idx = f"{ks} == {k}" if ks != str(k) else str(k)
                return f"{cs}[{ks}]: index {idx}, but len({cs}) == {len(c)} (valid 0..{len(c) - 1})"
        if exc_type == "KeyError" and isinstance(node, ast.Subscript):
            c = _eval(node.value, names)
            k = _eval(node.slice, names)
            if type(c) is dict and type(k) in (int, str) and k not in c:
                return f"{ast.unparse(node.value)} has no key {safe_repr(k)} ({len(c)} keys)"
        if exc_type == "ZeroDivisionError" and isinstance(node, ast.BinOp) and \
                isinstance(node.op, (ast.Div, ast.FloorDiv, ast.Mod)):
            d = _eval(node.right, names)
            if _num(d) and d == 0:
                return f"divisor {ast.unparse(node.right)} == {safe_repr(d)}"
    except (_NoValue, RecursionError):
        return None
    return None


def _user_tb(exc: BaseException, paths: set[str]):
    tb = _TB(exc)
    found = None
    while tb is not None:
        if tb.tb_frame.f_code.co_filename in paths:
            found = tb
        tb = tb.tb_next
    return found


def _colors() -> tuple[str, str, str, str]:
    try:
        tty = sys.stderr.isatty()
    except Exception:  # noqa: BLE001
        tty = False
    if not tty or os.environ.get("NO_COLOR") or os.environ.get("CI"):
        return "", "", "", ""
    return "\x1b[1;31m", "\x1b[2m", "\x1b[36m", "\x1b[0m"


def build_report(*, name: str, exc: BaseException, events: list[dict], complete: bool,
                 url: str | None, tty: bool) -> list[str]:
    t = type(exc)
    tname = t.__name__ if type(getattr(t, "__name__", None)) is str else "exception"
    msg = ""
    if t.__module__ == "builtins":
        try:
            msg = BaseException.__str__(exc)
        except Exception:  # noqa: BLE001
            msg = ""
    red, dim, cyan, off = _colors()
    srcs = {e["fid"]: e for e in events if e["k"] == "source"}
    paths = {s["path"] for s in srcs.values() if isinstance(s.get("path"), str)}
    out = [f"{red}ERROR{off} {tname}" + (f": {msg}" if msg else "") + f"  {dim}(in traced function {name}){off}"]
    tb = _user_tb(exc, paths) if paths else None
    names: dict[str, Any] = {}
    if tb is not None:
        code = tb.tb_frame.f_code
        lineno = tb.tb_lineno
        pos = None
        try:
            pos = list(code.co_positions())[tb.tb_lasti // 2]
        except Exception:  # noqa: BLE001
            pos = None
        text = ""
        for s in srcs.values():
            if s.get("path") == code.co_filename:
                text = s.get("text") or ""
        lines = text.splitlines()
        src_line = lines[lineno - 1] if 0 < lineno <= len(lines) else ""
        out.append(f'  File "{code.co_filename}", line {lineno}, in {code.co_name}')
        if src_line:
            stripped = src_line.lstrip()
            cut = len(src_line) - len(stripped)
            out.append(f"  {dim}{lineno:>5} |{off} {stripped}")
            segment = ""
            if pos and pos[0] == lineno == pos[1] and pos[2] is not None and pos[3] is not None and pos[3] > pos[2]:
                segment = src_line[pos[2]:pos[3]]
                out.append(f"  {dim}{'':>5} |{off} {' ' * (pos[2] - cut)}{red}{'^' * (pos[3] - pos[2])}{off}")
            try:
                loc = tb.tb_frame.f_locals
                for ident in dict.fromkeys(_IDENT.findall(stripped)):
                    if keyword.iskeyword(ident):
                        continue
                    v = loc.get(ident, _MISSING)
                    if v is not _MISSING:
                        names[ident] = v
            except Exception:  # noqa: BLE001
                names = {}
            out.append(f"  {cyan}confirmed{off} (observed): {tname} raised at line {lineno}; "
                       f"{len(events)} events recorded up to the failure ({'complete' if complete else 'with gaps'})")
            if names:
                shown = "  ".join(f"{k} = {safe_repr(v)}" for k, v in list(names.items())[:6])
                out.append(f"  {cyan}locals{off} on this line (observed in the failing frame): {shown}")
            hint = explain(segment, tname, names) if segment else None
            if hint:
                out.append(f"  {cyan}heuristic{off} (re-evaluated from those locals, may be wrong): {hint}")
    else:
        out.append(f"  {cyan}confirmed{off} (observed): {len(events)} events recorded up to the failure")
    if url:
        if not tty:
            url = url.split("&token=")[0] + "&token=<hidden: use trace.last.url>"
        out.append(f"  Studio (still running, shows the history and last state): {url}")
    else:
        out.append("  live Studio not enabled")
    out.append("  recording preserved: algoverse.trace.last  (trace.last.save('run.avtrace') to keep it)")
    out.append("  the original traceback follows (Algoverse adds one frame: algoverse/tracing/api.py wrapper)")
    return out
