"""Decode GDB's printed C and C++ values by their declared type.

The printed text alone is ambiguous (a ``double`` prints as ``2``, a ``char`` as
``120 'x'``), so the type decides how it is read.
"""
from __future__ import annotations

import codecs
import re
from collections.abc import Callable
from functools import lru_cache
from typing import Any

_INTEGERS = {
    f"{sign}{base}".strip()
    for sign in ("", "signed ", "unsigned ")
    for base in ("short", "short int", "int", "long", "long int", "long long", "long long int", "__int128")
} | {
    "unsigned", "signed", "signed char", "unsigned char", "short unsigned int", "long unsigned int",
    "long long unsigned int", "__int128 unsigned", "wchar_t", "char8_t", "char16_t", "char32_t",
}
_BUILTIN = {
    **dict.fromkeys(_INTEGERS, "int"),
    **dict.fromkeys(("float", "double", "long double"), "float"),
    **dict.fromkeys(("bool", "_Bool"), "bool"),
    "char": "char",
}
_DIMENSION = re.compile(r"\s*\[(\d+)\]$")
_REPEATS = re.compile(r"^(.*?)\s*<repeats (\d+) times>(.*)$", re.S)
_NUMBER = re.compile(r"-?\d+(\.\d+)?([eE][+-]?\d+)?$")


@lru_cache(maxsize=4096)
def bare_type(type_text: str) -> str:
    """The type without qualifiers or reference marks. Pure, and asked for every element."""
    text = re.sub(r"\b(const|volatile)\b", " ", type_text).replace("(&)", " ").replace("&", " ")
    return " ".join(text.split())


def array_type(type_text: str) -> tuple[str, list[int]]:
    """(element type, dimensions) of ``T [2][3]``; no dimensions for anything else."""
    text = bare_type(type_text)
    dims: list[int] = []
    while (hit := _DIMENSION.search(text)) is not None:
        dims.insert(0, int(hit[1]))
        text = text[: hit.start()]
    return text.strip(), dims


class TypeBook:
    """What kind of scalar a type name stands for, aliases and enums included."""

    def __init__(self, describe: Callable[[str], str]) -> None:
        self._describe = describe
        self._kinds: dict[str, str | None] = {}

    def kind(self, type_text: str) -> str | None:
        """``int``, ``float``, ``bool``, ``char``, ``enum``, or None for a non-scalar."""
        name = bare_type(type_text)
        if not name or "*" in name or "[" in name or "(" in name:
            return None
        if name in _BUILTIN:
            return _BUILTIN[name]
        if name not in self._kinds:
            found = re.search(r"type = (.*)", self._describe(name))
            real = bare_type(found[1]) if found else ""  # C names it ``enum Color``
            self._kinds[name] = "enum" if real.startswith("enum ") else _BUILTIN.get(real)
        return self._kinds[name]


# What stands for a text that is not one: its bytes are not UTF-8, or the debugger cut it.
NOT_TEXT = {"t": "opaque", "type": "non-UTF-8 text"}
CUT_TEXT = {"t": "opaque", "type": "cut text"}
_C_PIECE = re.compile(r"\\([0-7]{1,3})|\\x([0-9a-fA-F]{1,2})|\\(.)|([^\\]+)", re.S)
_C_LETTERS = {"a": 7, "b": 8, "t": 9, "n": 10, "v": 11, "f": 12, "r": 13, "e": 27, "\\": 92, '"': 34, "'": 39}


def literal_bytes(body: str) -> bytes | None:
    """The bytes a printed C string literal (without its quotes) stands for; None when it cannot be parsed."""
    out, at = bytearray(), 0
    for piece in _C_PIECE.finditer(body):
        octal, hexadecimal, letter, plain = piece.groups()
        if piece.start() != at:
            return None
        at = piece.end()
        if plain is not None:
            out += plain.encode("utf-8", "surrogatepass")
        elif letter is not None:
            if letter not in _C_LETTERS:
                return None
            out.append(_C_LETTERS[letter])
        else:
            code = int(octal, 8) if octal is not None else int(hexadecimal, 16)
            if code > 255:
                return None
            out.append(code)
    return bytes(out) if at == len(body) else None


def utf8_text(data: bytes | None, *, cut: bool = False) -> str | None:
    """``data`` as UTF-8, or None. ``cut``: a last character left incomplete by the cut is dropped."""
    if data is None:
        return None
    try:
        return codecs.getincrementaldecoder("utf-8")().decode(data, not cut)
    except UnicodeDecodeError:
        return None


def _char(code: int) -> Any:
    """One ``char``. A byte outside ASCII is part of a character, not one itself."""
    return chr(code) if 0 <= code < 128 else dict(NOT_TEXT)


def scalar_value(raw: str, kind: str) -> Any:
    """The Python value of a printed scalar, or None when it cannot be read."""
    text = raw.strip()
    if kind == "bool":
        return {"true": True, "false": False}.get(text)
    if kind == "int":
        hit = re.match(r"(-?\d+)($| (?:u8|[LuU])?')", text)  # a wide character: 233 U'\351'
        return int(hit[1]) if hit else None
    if kind == "char":
        hit = re.match(r"(-?\d+) '", text)
        return _char(int(hit[1])) if hit else None
    if kind == "float":
        if _NUMBER.match(text) or text in {"inf", "-inf"}:
            return float(text)
        return float("nan") if text.startswith(("nan(", "-nan(", "nan", "-nan")) else None
    if kind == "enum":
        return None if not text or text.startswith(("<", "{", "@")) else text
    return None


def split_elements(printed: str) -> list[str] | None:
    """The top-level elements of a printed ``{...}``, repeats expanded."""
    text = printed.strip()
    if not (text.startswith("{") and text.endswith("}")):
        return None
    parts: list[str] = []
    depth, quote, start, body = 0, "", 0, text[1:-1] + ","
    i = 0
    while i < len(body):
        ch = body[i]
        if quote:
            if ch == "\\":
                i += 1
            elif ch == quote:
                quote = ""
        elif ch in "\"'":
            quote = ch
        elif ch in "{<(":
            depth += 1
        elif ch in "}>)":
            depth -= 1
        elif ch == "," and depth <= 0:
            part = body[start:i].strip()
            repeat = _REPEATS.match(part)
            if repeat:
                parts += [repeat[1] + repeat[3]] * min(int(repeat[2]), 100_000)
            elif part:
                parts.append(part)
            start = i + 1
        i += 1
    return parts


def array_values(printed: str, kind: str, depth: int) -> list[Any] | None:
    """A printed scalar array of ``depth`` dimensions as nested lists, or None."""
    parts = split_elements(printed)
    if parts is None:
        return None
    if depth > 1:
        out = [array_values(p, kind, depth - 1) for p in parts]
    else:
        out = [scalar_value(p, kind) for p in parts]
    return None if any(v is None for v in out) else out


_MAPS = {"map", "multimap", "unordered_map", "unordered_multimap"}


# A C library stream or directory, held by value, pointer or reference.
_C_STREAM = re.compile(r"(?:const )?(?:struct )?(?:FILE|DIR|_iobuf|_IO_FILE|__dirstream)\b[\s*&]*(?:const)?")


def is_handle(type_text: str) -> bool:
    """Whether a type is outside the capture scope: a position, a callable or a stream.

    None of these is a data value of the program; what they point at is recorded
    where it lives.
    """
    head, _ = template_parts(type_text)
    return (
        "(*" in type_text or "lambda" in type_text or _C_STREAM.fullmatch(type_text.strip()) is not None
        or head.endswith(("iterator", "function", "stream", "streambuf"))
    )


def template_parts(type_text: str) -> tuple[str, list[str]]:
    """``("vector", ["double", "std::allocator<double>"])`` for a library type."""
    text = bare_type(type_text.removeprefix("type = ").strip())
    head, _, rest = text.partition("<")
    args, depth, current = [], 0, ""
    for ch in rest[: rest.rfind(">")] + "," if rest else "":
        depth += (ch == "<") - (ch == ">")
        if ch == "," and not depth:
            args.append(current.strip())
            current = ""
        else:
            current += ch
    return head.split("::")[-1], args


def _as_kind(value: Any, kind: str) -> Any:
    """``value`` as the reader guessed it from the text, turned into its declared kind."""
    if kind == "float" and isinstance(value, (int, str)):
        found = scalar_value(str(value), "float")
        return value if found is None else found
    if kind == "bool" and value in (0, 1, "true", "false"):
        return value in (1, "true")
    if kind in {"char", "int"} and isinstance(value, str) and len(value) > 1:
        found = scalar_value(value, kind)
        return value if found is None else found
    if kind == "char" and isinstance(value, int):
        return _char(value)
    return value


Pointer = Callable[[str, str], "dict[str, Any] | None"]

# A weak_ptr may have expired: its raw pointer then names freed memory, so it is never followed.
_SMART = {"shared_ptr", "unique_ptr"}
_SMART_ADDRESS = re.compile(r"(?:_M_ptr|_M_head_impl)['\"]?\s*[:=]\s*['\"]?(0x[0-9a-fA-F]+)")


def smart_pointee(value: Any, type_text: str) -> tuple[str, str] | None:
    """(element class, address) of a smart pointer element, read from its printed layout."""
    head, args = template_parts(type_text)
    if head not in _SMART or not args:
        return None
    found = _SMART_ADDRESS.search(value if isinstance(value, str) else repr(value))
    return (args[0].removeprefix("struct ").removeprefix("class "), found[1]) if found else None


def typed_value(value: Any, type_text: str, book: TypeBook, pointer: Pointer | None = None) -> Any:
    """A decoded element, key or value given the type the program declared for it.

    ``pointer(class, address)`` turns a pointer to a program object into a reference.
    """
    declared = bare_type(type_text)
    if pointer and declared.endswith("*") and isinstance(value, str) and value.startswith("0x"):
        found = pointer(declared[:-1].strip().removeprefix("struct "), value)
        return value if found is None else found
    held = smart_pointee(value, type_text)
    if held is not None and pointer:
        made = pointer(held[0], held[1])
        if made is not None:
            return made
    kind = book.kind(type_text)
    if kind:
        return _as_kind(value, kind)
    head, args = template_parts(type_text)
    if head == "pair" and isinstance(value, tuple) and len(value) == len(args) == 2:
        return tuple(typed_value(v, t, book, pointer) for v, t in zip(value, args))
    if isinstance(value, list):
        return typed_items(value, type_text, book, pointer)
    return value


def typed_items(items: list[Any], type_text: str, book: TypeBook, pointer: Pointer | None = None) -> list[Any]:
    """The contents of a library container, typed by its template arguments."""
    head, args = template_parts(type_text)
    if not args:
        return items
    if head in _MAPS and len(args) >= 2:
        return [(typed_value(k, args[0], book, pointer), typed_value(v, args[1], book, pointer)) for k, v in items]
    return [typed_value(v, args[0], book, pointer) for v in items]


def pair_type(key: str, value: str) -> str:
    """``std::pair<K, V>`` as GDB reads it: ``>>`` would parse as a shift."""
    return f"std::pair<{key}, {value}{' ' if value.endswith('>') else ''}>"


def map_entries(evaluate: Callable[[str], "str | None"], expr: str, type_text: str, limit: int) -> list[str] | None:
    """Lvalues of a libstdc++ map's pairs. Tree maps walk the red-black tree;
    unordered maps walk the ``_M_before_begin`` chain. No inferior call."""
    head, args = template_parts(type_text)
    if len(args) < 2:
        return None

    def number(text: str) -> int | None:
        hit = re.search(r"0x[0-9a-fA-F]+|^-?\d+", (evaluate(text) or "").strip())
        return None if hit is None else int(hit[0], 0)

    key = args[0] if "const" in args[0] else f"{args[0]} const"
    pair = pair_type(key, args[1])

    if head in {"unordered_map", "unordered_multimap"}:
        count = number(f"({expr})._M_h._M_element_count")
        node = number(f"({expr})._M_h._M_before_begin._M_nxt")
        if count is None or not 0 <= count <= limit or (count and not node):
            return None
        found: list[str] = []
        seen: set[int] = set()
        # GDB often cannot resolve ``_Hash_node<pair<K, vector<…>>>`` in DWARF
        # (the cast then evaluates as garbage). The value sits immediately after
        # ``_Hash_node_base::_M_nxt``; use that fixed offset instead.
        while node and len(found) < count:
            if node in seen:
                return None
            seen.add(node)
            cell = f"(*({pair}*)({node:#x} + sizeof(std::__detail::_Hash_node_base)))"
            if evaluate(f"({cell}).first") is None:
                return None
            found.append(cell)
            node = number(f"((std::__detail::_Hash_node_base*){node:#x})->_M_nxt") or 0
        return found if len(found) == count else None

    base = f"({expr})._M_t._M_impl"
    count = number(f"{base}._M_node_count")
    header, node = number(f"&({base}._M_header)"), number(f"{base}._M_header._M_left")
    if count is None or not 0 <= count <= limit or not header or (count and not node):
        return None

    def link(at: int, side: str) -> int | None:
        return number(f"((std::_Rb_tree_node_base*){at:#x})->_M_{side}")

    found = []
    while node and node != header and len(found) < count:
        found.append(f"(*({pair}*)((std::_Rb_tree_node<{pair} >*){node:#x})->_M_storage._M_storage)")
        if (right := link(node, "right")) and right != header:
            node = right
            while (left := link(node, "left")) and left != header:
                node = left
            continue
        parent = link(node, "parent")
        while parent and parent != header and link(parent, "right") == node:
            node, parent = parent, link(parent, "parent")
        node = parent
    return found if len(found) == count else None
