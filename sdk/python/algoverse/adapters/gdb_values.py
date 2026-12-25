"""What GDB prints for a value, decoded into IR values. Asks the debugger nothing."""

from __future__ import annotations

import re
from typing import Any

from .cxx_values import CUT_TEXT, NOT_TEXT, literal_bytes, utf8_text

MAX_ITEMS = 256
_clipped = False  # a container held more than MAX_ITEMS during this recording


def reset_clipped() -> None:
    """A new recording begins: nothing has been cut yet."""
    global _clipped
    _clipped = False


def was_clipped() -> bool:
    return _clipped


def _clip(count: int) -> int:
    """``count`` bounded by MAX_ITEMS, remembering that something was left out."""
    global _clipped
    if count > MAX_ITEMS:
        _clipped = True
        return MAX_ITEMS
    return count


_HEX = re.compile(r"^0x[0-9a-fA-F]+$")


_INT = re.compile(r"^-?\d+$")


# A pair or tuple on its way into an event, before it has an object of its own.
_PENDING_TUPLE = "\x00tuple"


def deref_value(raw: str, type_text: str) -> str:
    """GDB prints a reference as ``@0x...: value``; keep the value."""
    if type_text.rstrip().endswith("&") or "(&)" in type_text:
        inline = re.match(r"@0x[0-9a-fA-F]+:\s*(.*)$", raw, re.S)
        if inline:
            return inline.group(1)
    return raw


_CHAR_POINTER = re.compile(r'^0x[0-9a-fA-F]+(?:\s+<[^>]*>)?\s+(".*)$', re.S)


_PRINTED_TEXT = re.compile(r'"((?:\\.|[^"\\])*)"(\.\.\.)?', re.S)


def parse_gdb_value(text: str, *, chars: bool = False) -> Any:
    """Best-effort decode of a GDB ``value=`` string (C literals, arrays).

    ``chars``: the value is a ``char`` array, or an array of them. One whose bytes are not all
    text still holds its text up to the terminator; what follows was never written as text.
    """
    s = text.strip()
    if s == "void":
        return None
    if _INT.match(s):
        return int(s)
    if _HEX.match(s):
        return s
    pointed = _CHAR_POINTER.match(s)  # a char pointer prints as its address and its text
    if pointed:
        s = pointed[1]
    if s.startswith('"'):
        literal = _PRINTED_TEXT.fullmatch(s)
        if literal and literal[2]:
            return dict(CUT_TEXT)
        decoded = utf8_text(literal_bytes(literal[1])) if literal else None
        if decoded is None and chars:
            first = _PRINTED_TEXT.match(s)  # GDB prints a long run of one byte as a separate piece
            data = literal_bytes(first[1]) if first else None
            if data and b"\0" in data:
                decoded = utf8_text(data.split(b"\0", 1)[0])
        return dict(NOT_TEXT) if decoded is None else decoded
    if s.startswith("{") and s.endswith("}"):
        inner = s[1:-1].strip()
        if not inner:
            return []
        # array of values: 1, 2, 3  or  {1, 2}, {3, 4}
        items: list[Any] = []
        buf = ""
        depth = 0
        angles = 0
        in_str = False
        escape = False
        for ch in inner:
            if in_str:
                buf += ch
                if escape:
                    escape = False
                elif ch == "\\":
                    escape = True
                elif ch == '"':
                    in_str = False
                continue
            if ch == '"':
                in_str = True
                buf += ch
                continue
            if ch == "{":
                depth += 1
                buf += ch
                continue
            if ch == "}":
                depth -= 1
                buf += ch
                continue
            # A template argument list contains commas: pair<long long, int>.
            if ch == "<" and depth == 0:
                angles += 1
                buf += ch
                continue
            if ch == ">" and depth == 0 and angles:
                angles -= 1
                buf += ch
                continue
            if ch == "," and depth == 0 and angles == 0:
                items.append(parse_gdb_value(buf.strip(), chars=chars))
                buf = ""
                continue
            buf += ch
        if buf.strip():
            items.append(parse_gdb_value(buf.strip(), chars=chars))
        # struct: a = 1, b = 2
        if items and all(isinstance(x, str) and "=" in x for x in items):
            return {part.split("=", 1)[0].strip(): parse_gdb_value(part.split("=", 1)[1].strip()) for part in (str(x) if not isinstance(x, str) else x for x in items)}
        return items
    return s


def libstd_string(raw: str) -> str | dict[str, str] | None:
    """The characters of a libstdc++ string already printed by GDB.

    The dump carries ``_M_p`` and ``_M_string_length``. Nothing is called in
    the program. The local buffer is ignored because it contains bytes past
    the length.
    """
    length = re.search(r"_M_string_length = (\d+)", raw)
    ptr = re.search(r'_M_p = 0x[0-9a-fA-F]+ "((?:\\.|[^"\\])*)"', raw)
    if not length or not ptr:
        return None
    n = int(length.group(1))  # in bytes
    data = literal_bytes(ptr.group(1))
    if data is None or len(data) < n:
        return None
    text = utf8_text(data[:n])
    return dict(NOT_TEXT) if text is None else text


# Kinds of value the reader could not decode and showed as opaque: said as a gap at the end of the run.
_UNRENDERED: set[str] = set()


def _plain_scalar(x: Any) -> bool:
    """A number or a text of the program: not an address, and not a library object's dump."""
    return isinstance(x, (bool, int, float)) or (isinstance(x, str) and not _HEX.match(x) and "_M_" not in x)


def _tuple_part(x: Any) -> bool:
    """What a recorded tuple can hold: a plain value, a reference, or another such tuple."""
    if isinstance(x, tuple):
        return len(x) >= 2 and all(_tuple_part(v) for v in x)
    if isinstance(x, dict):
        return x.get("t") in {"ref", "none", "opaque", "str"}
    return _plain_scalar(x)


def enc_value(v: Any) -> dict[str, Any]:
    if isinstance(v, dict) and v.get("t") in {"ref", "none", "opaque", "str"}:
        return v  # already a reference made by the object graph
    if v is None:
        return {"t": "none"}
    if isinstance(v, bool):
        return {"t": "bool", "v": v}
    if isinstance(v, int):
        return {"t": "int", "v": v}
    if isinstance(v, float):
        if v != v or v in (float("inf"), float("-inf")):
            return {"t": "float", "s": "nan" if v != v else ("inf" if v > 0 else "-inf")}
        return {"t": "float", "v": v}
    if isinstance(v, list):
        items = [enc_value(x) for x in v[:_clip(len(v))]]
        snap: dict[str, Any] = {"kind": "list", "items": items, "len": len(v)}
        if len(v) > MAX_ITEMS:
            snap["trunc"] = True
        return {"t": "ref", "oid": -1, "snap": snap}  # oid filled by caller if needed
    if isinstance(v, str) and _HEX.match(v):
        return {"t": "opaque", "type": "pointer"}
    if isinstance(v, str) and v.startswith("<std::") and "_M_" in v:
        # The debugger's dump of a library object (a smart pointer), not a value of the program.
        _UNRENDERED.add("library object")
        return {"t": "opaque", "type": "library object"}
    if isinstance(v, str):
        return {"t": "str", "v": v} if len(v) <= 200 else {"t": "str", "v": v[:200], "len": len(v), "trunc": True}
    if isinstance(v, dict):
        text = _struct_text(v)
        if text is not None:
            return {"t": "str", "v": text[:200]}
    if isinstance(v, tuple) and len(v) >= 2 and all(_tuple_part(x) for x in v):
        return {"t": _PENDING_TUPLE, "items": [enc_value(x) for x in v], "text": ", ".join(str(x) for x in v)}
    # A composite the reader could not decode (a map held inside a map, a library internal):
    # its printed form is not the program's value, so it is not recorded as one.
    _UNRENDERED.add(type(v).__name__)
    return {"t": "opaque", "type": "composite"}


def _struct_text(value: Any) -> str | None:
    """A plain struct as ``{x=1, y=2}``; None when it holds library internals."""
    if value == NOT_TEXT or value == CUT_TEXT:
        return None
    if isinstance(value, dict):
        parts = []
        for name, field_value in value.items():
            text = _struct_text(field_value)
            if text is None or name.startswith(("_M_", "<")):
                return None
            parts.append(f"{name}={text}")
        return "{" + ", ".join(parts) + "}"
    text = str(value)
    return None if "_M_" in text else text
