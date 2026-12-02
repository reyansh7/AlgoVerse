"""Universal diagnostic classification (syntax / compile / runtime / logic).

Terminal output is a rendering of these records (ADR-0015): certainty is
either confirmed (observed by the compiler or the interpreter) or inferred
(a heuristic explanation that may be wrong). Categories:

* syntax — the file did not parse; it was not imported or executed
* compile — the source could not be decoded or compiled, before execution
* runtime — an exception during import or execution
* logic — an inferred explanation of a confirmed runtime failure
"""

from __future__ import annotations

from typing import Any

CATEGORIES = ("syntax", "compile", "runtime", "logic")


def classify_code(code: str | None, data: dict | None = None) -> str | None:
    """Category from a diag code or ``data.category``."""
    if data:
        cat = data.get("category")
        if cat in CATEGORIES:
            return cat
    if not code:
        return None
    if code.startswith("syntax"):
        return "syntax"
    if code.startswith("compile") or code in {"encoding_error", "source_unreadable"}:
        return "compile"
    if code.startswith("runtime") or code == "runtime_error":
        return "runtime"
    if code.startswith("logic") or code in {"logic_hint", "heuristic"}:
        return "logic"
    return None


def certainty_of(category: str | None, data: dict | None = None) -> str:
    if data and data.get("certainty") in ("confirmed", "inferred"):
        return data["certainty"]
    if category == "logic":
        return "inferred"
    return "confirmed"


def format_location(filename: str, lineno: int | None, text: str | None, offset: int | None) -> list[str]:
    lines: list[str] = []
    if lineno is None:
        lines.append(f'  File "{filename}"')
        return lines
    lines.append(f'  File "{filename}", line {lineno}')
    if text:
        stripped = text.lstrip("\n")
        src_line = stripped.splitlines()[0] if stripped else ""
        shown = src_line.lstrip()
        cut = len(src_line) - len(shown)
        lines.append(f"  {lineno:>5} | {shown}")
        if offset is not None and offset > cut:
            caret = offset - cut
            lines.append(f"  {'':>5} | {' ' * max(0, caret - 1)}^")
    return lines


def syntax_report(exc: SyntaxError) -> list[str]:
    """Confirmed syntax diagnostic. The file must not have been imported."""
    name = type(exc).__name__
    msg = BaseException.__str__(exc) if type(exc).__module__ == "builtins" else ""
    filename = exc.filename or "<unknown>"
    out = [f"ERROR {name}" + (f": {msg}" if msg else ""),
           *format_location(filename, exc.lineno, exc.text, exc.offset),
           "  confirmed (observed): syntax error; the file was not imported or executed"]
    return out


def compile_report(path: str, message: str, *, code: str = "compile_error") -> list[str]:
    _ = code
    return [
        f"ERROR compile error: {message}",
        f'  File "{path}"',
        "  confirmed (observed): the source could not be compiled; it was not imported or executed",
    ]


def runtime_diag_fields(exc: BaseException) -> dict[str, Any]:
    """Fields for an IR v1 ``diag`` event describing a confirmed runtime exception."""
    t = type(exc)
    tname = t.__name__ if type(getattr(t, "__name__", None)) is str else "exception"
    msg = ""
    if t.__module__ == "builtins":
        try:
            msg = BaseException.__str__(exc)
        except Exception:  # noqa: BLE001
            msg = ""
    return {
        "level": "error",
        "code": "runtime_error",
        "message": f"{tname}: {msg}" if msg else tname,
        "component": "trace",
        "data": {"category": "runtime", "certainty": "confirmed", "type": tname},
    }
