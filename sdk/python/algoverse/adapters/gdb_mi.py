"""The GDB/MI wire format: parsing what GDB prints and quoting what is sent to it."""

from __future__ import annotations

import re
from typing import Any, cast


def _unescape_mi(text: str) -> str:
    return text.replace(r"\n", "\n").replace(r"\t", "\t").replace(r"\"", '"').replace(r"\\", "\\")


def parse_mi_results(payload: str) -> dict[str, Any]:
    """Parse the ``k=v,k=v`` tail of a GDB/MI record into a dict."""
    values, _ = _parse_tuple_body(payload, 0, end_char=None)
    return cast("dict[str, Any]", values)  # a record's tail is ``k=v`` pairs


_IDENT = re.compile(r"[\w-]*")


def _skip_ws(s: str, i: int) -> int:
    while i < len(s) and s[i] in " \t":
        i += 1
    return i


def _parse_value(s: str, i: int) -> tuple[Any, int]:
    i = _skip_ws(s, i)
    if i >= len(s):
        return "", i
    ch = s[i]
    if ch == '"':
        return _parse_cstring(s, i)
    if ch == "{":
        return _parse_tuple(s, i)
    if ch == "[":
        return _parse_list(s, i)
    # bare token (rare)
    j = i
    while j < len(s) and s[j] not in ",}]":
        j += 1
    if j == i and i < len(s):
        j = i + 1
    return s[i:j], j


def _parse_cstring(s: str, i: int) -> tuple[str, int]:
    assert s[i] == '"'
    i += 1
    end = s.find('"', i)
    if end >= 0 and s.find("\\", i, end) < 0:  # nothing escaped: most strings
        return s[i:end], end + 1
    out: list[str] = []
    while i < len(s):
        ch = s[i]
        if ch == "\\":
            if i + 1 >= len(s):
                break
            nxt = s[i + 1]
            mapping = {"n": "\n", "t": "\t", "r": "\r", "\\": "\\", '"': '"'}
            out.append(mapping.get(nxt, nxt))
            i += 2
            continue
        if ch == '"':
            return "".join(out), i + 1
        out.append(ch)
        i += 1
    return "".join(out), i


def _parse_tuple(s: str, i: int) -> tuple[Any, int]:
    assert s[i] == "{"
    values, j = _parse_tuple_body(s, i + 1, end_char="}")
    return values, j


def _parse_tuple_body(s: str, i: int, end_char: str | None) -> tuple[dict[str, Any] | list[Any], int]:
    """Parse either ``k=v,k=v`` or a comma-separated list of values inside ``{}``."""
    i = _skip_ws(s, i)
    # Detect list-of-values vs key=value. GDB uses {k=v} or {1, 2} rarely in results
    # (arrays appear as c-strings in value=). Tuples are key=value.
    items: dict[str, Any] = {}
    order: list[Any] = []
    saw_eq = False
    while i < len(s):
        i = _skip_ws(s, i)
        if i >= len(s):
            break
        if end_char and s[i] == end_char:
            return (items if saw_eq else order), i + 1
        if s[i] == ",":
            i += 1
            continue
        # key=value or a bare value
        # read key / value start
        if s[i] in '"{[':
            val, i = _parse_value(s, i)
            order.append(val)
            continue
        # ident
        ident = _IDENT.match(s, i)[0]  # type: ignore[index]  # matches the empty text too
        j = i + len(ident)
        j = _skip_ws(s, j)
        if j < len(s) and s[j] == "=":
            saw_eq = True
            val, i = _parse_value(s, j + 1)
            # Repeated keys (e.g. multiple frame=) become lists.
            if ident in items:
                prev = items[ident]
                if not isinstance(prev, list):
                    items[ident] = [prev, val]
                else:
                    prev.append(val)
            else:
                items[ident] = val
        else:
            order.append(ident)
            i = j if j > i else i + 1
    return (items if saw_eq else order), i


def _parse_list(s: str, i: int) -> tuple[list[Any], int]:
    assert s[i] == "["
    i += 1
    out: list[Any] = []
    while i < len(s):
        i = _skip_ws(s, i)
        if i < len(s) and s[i] == "]":
            return out, i + 1
        if i < len(s) and s[i] == ",":
            i += 1
            continue
        # list items may be key=value (frame={...} shown as frame={...}) or values
        if i < len(s) and (s[i].isalpha() or s[i] == "_"):
            ident = _IDENT.match(s, i)[0]  # type: ignore[index]
            j = i + len(ident)
            k = _skip_ws(s, j)
            if k < len(s) and s[k] == "=":
                val, i = _parse_value(s, k + 1)
                out.append({ident: val} if not isinstance(val, dict) else {**({ident: val} if ident not in val else val), **(val if ident in val else {ident: val})})
                # Prefer a dict with the ident as a wrapper only when needed.
                # stack=[frame={...}, frame={...}] -> list of {"frame": {...}}
                out[-1] = {ident: val}
                continue
        val, i = _parse_value(s, i)
        out.append(val)
    return out, i


def parse_mi_record(line: str) -> dict[str, Any] | None:
    raw = line.strip()
    if not raw:
        return None
    if raw == "(gdb)" or raw.startswith("(gdb)"):
        return {"kind": "prompt"}
    i = 0
    while i < len(raw) and raw[i].isdigit():
        i += 1
    token = raw[:i] if i else None
    if i >= len(raw):
        return None
    typ = raw[i]
    rest = raw[i + 1 :]
    if typ not in "^*+=~@&":
        return None
    rec: dict[str, Any] = {"kind": typ, "token": token, "raw": raw}
    if typ in "~@&":
        val, _ = _parse_cstring('"' + rest.lstrip('"') if not rest.startswith('"') else rest, 0) if rest.startswith('"') else (rest, 0)
        if rest.startswith('"'):
            val, _ = _parse_cstring(rest, 0)
        rec["text"] = val if isinstance(val, str) else rest
        return rec
    # result or async: optional class, then comma results
    if typ in "^*+=":
        if "," in rest:
            cls, payload = rest.split(",", 1)
            rec["cls"] = cls
            rec["results"] = parse_mi_results(payload)
        else:
            rec["cls"] = rest
            rec["results"] = {}
        return rec
    return rec


def _unwrap_frames(stack: Any) -> list[dict[str, Any]]:
    frames: list[dict[str, Any]] = []
    if isinstance(stack, dict) and "frame" in stack:
        stack = stack["frame"]
        if isinstance(stack, dict):
            return [stack]
        if isinstance(stack, list):
            return [f for f in stack if isinstance(f, dict)]
    if isinstance(stack, list):
        for item in stack:
            if isinstance(item, dict) and "frame" in item and isinstance(item["frame"], dict):
                frames.append(item["frame"])
            elif isinstance(item, dict) and "func" in item:
                frames.append(item)
    return frames


def _parse_exit_code(raw: str | None) -> int | None:
    if raw is None or raw == "":
        return None
    text = str(raw).strip()
    try:
        # GDB MI documents exit-code as octal (e.g. "03", "012").
        if text.startswith("0") and text != "0" and all(c in "01234567" for c in text):
            return int(text, 8)
        return int(text, 10)
    except ValueError:
        return None


def _has_stop_or_error(recs: list[dict[str, Any]]) -> bool:
    for r in recs:
        if r.get("kind") == "^" and r.get("cls") == "error":
            return True
        if r.get("kind") == "*" and (r.get("cls") == "stopped" or str(r.get("cls") or "").startswith("stopped")):
            return True
    return False


def last_stop(recs: list[dict[str, Any]]) -> dict[str, Any] | None:
    stops = [r for r in recs if r.get("kind") == "*" and (r.get("cls") == "stopped" or str(r.get("cls") or "").startswith("stopped"))]
    return stops[-1] if stops else None


def last_error(recs: list[dict[str, Any]]) -> str | None:
    for r in recs:
        if r.get("kind") == "^" and r.get("cls") == "error":
            msg = (r.get("results") or {}).get("msg")
            return str(msg) if msg is not None else "error"
    return None


def _breakpoint_answer(recs: list[dict[str, Any]]) -> str:
    """What -break-insert replied: where it landed, or why it did not."""
    for r in recs:
        bkpt = (r.get("results") or {}).get("bkpt")
        if isinstance(bkpt, dict):
            return f"set at {bkpt.get('addr') or 'unknown address'}"
    return (last_error(recs) or "no reply")[:160]


def _breakpoint_numbers(records: list[dict[str, Any]]) -> list[str]:
    """The numbers of the breakpoints that replies to ``-break-insert`` made."""
    return [str(bkpt["number"]) for record in records
            if isinstance(bkpt := (record.get("results") or {}).get("bkpt"), dict) and bkpt.get("number")]


def _mi_quote(s: str) -> str:
    if "\n" in s or "\r" in s:  # the debugger would read what follows as another command
        raise ValueError("a path or argument with a line break cannot be given to the debugger")
    return '"' + s.replace("\\", "\\\\").replace('"', '\\"') + '"'
