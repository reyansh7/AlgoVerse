"""Pointer-linked user structs (lists, trees, tries, ``this``) read from the debuggee.

Only memory reads: no inferior calls. Objects are reported in the same IR shape
as the Python and Java tracers (``obj.new`` then ``attr.set``).
"""
from __future__ import annotations

import re
from collections.abc import Callable
from typing import Any, Sequence

from .cxx_values import (NOT_TEXT, TypeBook, array_type, array_values, is_handle, literal_bytes, map_entries,
                         scalar_value, template_parts, utf8_text)

MAX_NODES = 200  # objects expanded at one stop
MAX_ELEMENTS = 64  # elements of a pointer array field

_MEMBER = re.compile(
    r"^\s*(?P<type>[A-Za-z_][\w:, ]*?(?:<.*>)?[\w:, ]*?)\s*(?P<stars>\*{0,2}|&)\s*(?P<name>[A-Za-z_]\w*)\s*"
    r"(?P<array>(?:\[\d+\])*)(?:\s*:\s*\d+)?;\s*$"
)
_METHOD = re.compile(r"\)\s*(?:(?:const|noexcept|override|final|&&?|=\s*(?:0|default|delete))\s*)*;\s*$")
_FUNCTION_POINTER = re.compile(r"\(\*+\s*([A-Za-z_]\w*)\s*(?:\[\d*\])*\)\s*\(")
_SMART_POINTER = re.compile(r"std::(__cxx11::)?(unique_ptr|shared_ptr)<")
# What a smart pointer may own and still be recorded: a library container, which is read whole.
_HELD_CONTAINER = re.compile(r"(?:const )?std::(__cxx11::)?(vector|deque|list|map|set|unordered_map|unordered_set|multimap|multiset|basic_string|string)\b")
_BASES = re.compile(r"type = (?:struct|class) [^{\n]*?\s:\s+([^{\n]*)\{")
_HEAD = re.compile(r"type = (?:struct|class) [^\n{]*\{")
_ADDRESS = re.compile(r"0x[0-9a-fA-F]+")
# Types of the C library and the compiler, by their reserved names.
_LIBRARY_STRUCT = re.compile(
    r"(?:struct )?(?:FILE|DIR|_iobuf|_IO_\w+|_G_\w+|__pthread\w*|__jmp_buf\w*|__dirstream|__locale\w*|__mbstate\w*)")
_ARRAY = re.compile(r"^(.*?)\s*\[(\d+)\]$")


def pointee(type_text: str) -> str | None:
    """``Node`` for ``Node *`` or ``Node * const``; None for anything else."""
    text = re.sub(r"\s*\bconst\b\s*", " ", type_text).strip()
    if not text.endswith("*") or text.endswith("**"):
        return None
    base = text[:-1].strip().removeprefix("struct ").removeprefix("class ")
    return None if not base or base.startswith(("std::", "__")) or "(" in base else base


def parse_members(ptype_text: str) -> list[tuple[str, str, int, tuple[int, ...]]] | None:
    """(name, type, pointer depth, array dimensions) for each data member of a class.

    A depth of -1 marks a data member this module cannot read: it is listed so
    that the recording can say it is missing.
    """
    if not _HEAD.search(ptype_text):
        return None
    members: list[tuple[str, str, int, tuple[int, ...]]] = []
    depth = 0
    for line in ptype_text.splitlines():
        text = line.strip()
        if depth == 1 and text.endswith(";") and not text.startswith(
            ("static ", "typedef ", "using ", "friend ", "}")
        ) and not re.fullmatch(r"(struct|class|union|enum)\s+[\w:<>]+;", text):
            pointer = _FUNCTION_POINTER.search(text)
            hit = None if "(" in text else _MEMBER.match(line)
            if hit:
                dims = tuple(int(n) for n in re.findall(r"\d+", hit["array"]))
                kind, stars = hit["type"].strip(), hit["stars"]
                if stars == "&":  # a reference is spelled in the type, not counted as a pointer
                    kind, stars = f"{kind} &", ""
                members.append((hit["name"], kind, len(stars), dims))
            elif pointer:
                members.append((pointer[1], "function pointer", -1, ()))
            elif not _METHOD.search(text) or re.search(r">\s*(?!const\b|noexcept\b)[A-Za-z_]\w*;$", text):
                name = re.search(r"([A-Za-z_]\w*)\s*(?:\[\d+\])*(?:\s*:\s*\d+)?;$", text)
                members.append((name[1] if name else text, text, -1, ()))
        elif depth == 2 and text.startswith("}") and text != "};":
            members.append((text.strip("} ;"), "nested type", -1, ()))
        depth += line.count("{") - line.count("}")
    return members or None


def base_classes(ptype_text: str) -> list[str]:
    """The direct base classes named in a ``ptype`` heading."""
    head = _BASES.search(ptype_text)
    if not head:
        return []
    names, depth, current = [], 0, ""
    for ch in head[1] + ",":
        depth += (ch == "<") - (ch == ">")
        if ch == "," and not depth:
            names.append(re.sub(r"\b(public|private|protected|virtual)\b", "", current).strip())
            current = ""
        else:
            current += ch
    return [n for n in names if n]


# The only characters that can change what a printed struct's next character means.
_FIELD_MARK = re.compile(r"""[\\"'{}<>(),]""")


def split_fields(printed: str) -> dict[str, str]:
    """Top-level ``name = value`` pairs of a printed struct."""
    text = printed.strip()
    if not (text.startswith("{") and text.endswith("}")):
        return {}
    fields: dict[str, str] = {}
    depth, quoted, start, body = 0, "", 0, text[1:-1] + ","
    escaped = -1
    for mark in _FIELD_MARK.finditer(body):  # every stop parses many of these: skip the rest of the text
        i, ch = mark.start(), mark[0]
        if i == escaped:
            continue
        if quoted:
            if ch == "\\":
                escaped = i + 1
            elif ch == quoted:
                quoted = ""
        elif ch in "\"'":
            quoted = ch
        elif ch in "{<(":
            depth += 1
        elif ch in "}>)":
            depth -= 1
        elif ch == "," and depth <= 0:
            name, sep, value = body[start:i].partition("=")
            if sep:
                fields[name.strip()] = value.strip()
            start = i + 1
    return fields


_ALIASABLE = re.compile(r"std::(pair|tuple|(__cxx11::)?(unique_ptr|shared_ptr))<")


def library_name(described: str) -> str | None:
    """The ``std::`` class a ``ptype`` heading names, with its template arguments, or None.

    ``type = struct std::pair<int, int> [with ...] : public ...`` gives ``std::pair<int, int>``.
    """
    head = re.search(r"type = (?:const )?(?:struct |class )?(std::\w+(?:::\w+)*<)", described)
    if head is None:
        return None
    depth, at = 1, head.end()
    while at < len(described) and depth:
        depth += {"<": 1, ">": -1}.get(described[at], 0)
        at += 1
    name = described[head.start(1):at] if depth == 0 else None
    return name if name and _ALIASABLE.match(name) else None


def held_by_value(type_text: str) -> tuple[str, int | None] | None:
    """(class name, array length) when a variable holds its object itself, not a pointer to it.

    A reference counts: it names the caller's object. Library types are read as containers
    elsewhere, and closure types are not the program's data.
    """
    text = type_text.strip().rstrip("&").strip().removeprefix("const ").removesuffix(" const")
    array = _ARRAY.match(text)
    if array:
        text = array[1].strip()
    base = text.removeprefix("struct ").removeprefix("class ")
    if not base or base.endswith(("*", "]", ")")) or base.startswith(("std::", "__")) or "lambda" in base:
        return None
    return base, int(array[2]) if array else None


def c_string(raw: str) -> str | dict[str, str] | None:
    """The text of a printed ``char[n]``, up to its terminator; an opaque value
    when its bytes are not UTF-8."""
    hit = re.match(r'^"((?:\\.|[^"\\])*)"(\.\.\.)?', raw.strip())
    if hit is None:
        return None
    data = literal_bytes(hit[1])
    if data is None:
        return None
    text, ended, _ = data.partition(b"\0")
    found = utf8_text(text, cut=bool(hit[2]) and not ended)
    return dict(NOT_TEXT) if found is None else found


class Places:
    """Where each recorded container lives, so every route to it finds the same one.

    Keyed by address and type together: an object and its first member share an
    address. A key is whatever the owner uses to update the container.
    """

    def __init__(self) -> None:
        self._at: dict[tuple[int, str], Any] = {}
        self._rows: dict[Any, tuple[int, int, int, str]] = {}  # key -> (start, stride, count, type)

    def add(self, address: int, type_name: str, key: Any) -> None:
        self._at.setdefault((address, type_name), key)

    def rows(self, key: Any, start: int, stride: int, count: int, type_name: str) -> None:
        """The buffer of a container of containers: its rows are reached by address.

        Said again every time the container is read, so that rows it no longer
        has are forgotten, and live buffers cannot overlap.
        """
        self._rows.pop(key, None)
        if not (start and stride and count):
            return
        end = start + stride * count
        self._rows = {
            other: held for other, held in self._rows.items()
            if held[0] >= end or held[0] + held[1] * held[2] <= start
        }
        self._rows[key] = (start, stride, count, type_name)

    def find(self, address: int, type_name: str) -> Any:
        key = self._at.get((address, type_name))
        if key is not None:
            return key
        for (at, held), owner in self._at.items():
            if at == address and "[" not in type_name and held.startswith(f"{type_name}["):
                return owner  # a pointer to the first element of a C array
        for owner, (start, stride, count, held) in self._rows.items():
            index, rest = divmod(address - start, stride)
            if held == type_name and not rest and 0 <= index < count:
                return f"{owner}[{index}]" if isinstance(owner, str) else (*owner, index)
        return None

    def forget_range(self, low: int, high: int) -> set:
        """Forget what lived in ``[low, high)``, and say which keys those were."""
        gone = {key for (address, _), key in self._at.items() if low <= address < high}
        gone |= {key for key, held in self._rows.items() if low <= held[0] < high}
        self._at = {place: key for place, key in self._at.items() if not low <= place[0] < high}
        self._rows = {key: held for key, held in self._rows.items() if not low <= held[0] < high}
        return gone

    def forget(self, gone: Callable[[Any], bool]) -> None:
        self._at = {place: key for place, key in self._at.items() if not gone(key)}
        self._rows = {key: rows for key, rows in self._rows.items() if not gone(key)}


class ObjectGraph:
    def __init__(
        self,
        log: Any,
        evaluate: Callable[[str], str | None],
        describe: Callable[[str], str],
        container: Callable[..., "tuple[list[Any], str] | None"],
        encode: Callable[[Any], dict[str, Any]],
        new_oid: Callable[[], int],
        book: TypeBook,
        string_of: Callable[[str], str | dict[str, Any] | None],
        located: Callable[[Any, str], None],
        alias: Callable[..., "dict[str, Any] | None"],
        forget_places: Callable[[int], None],
        forget_range: Callable[[int, int], None],
    ) -> None:
        self._log, self._evaluate, self._describe = log, evaluate, describe
        self._container, self._encode, self._new_oid = container, encode, new_oid
        self._book, self._string_of = book, string_of
        self._located, self._alias = located, alias
        self._forget_places, self._forget_range = forget_places, forget_range
        # Objects a frame holds by value: (type, address) -> size. They end with it.
        self._held: dict[int, dict[tuple[str, int], int]] = {}
        self._members: dict[str, list[tuple[str, str, int, tuple[int, ...]]] | None] = {}
        self._objects: dict[tuple[str, int], tuple[int, dict[str, Any]]] = {}
        self._bound: dict[tuple[int, str], dict[str, Any]] = {}
        # Where each pointer variable pointed when it was last bound: an unchanged
        # address that now names another object is a dangling pointer over reused memory.
        self._pointed: dict[tuple[int, str], int] = {}
        self._reported: set[str] = set()
        # Members whose latest read failed. An object read while its constructor
        # runs is not lost, so these become gaps only if they are never read.
        self._unread: dict[tuple[Any, ...], str] = {}  # (object, member) or (scope, frame, name)
        #: whether ``name`` is being declared on ``line``, so it holds nothing yet
        self.declaring: Callable[[str, int], bool] = lambda name, line: False
        self.handles_skipped = False
        self._tags: set[str] = set()  # C structs without a typedef: ``struct X``
        self._freed: set[int] = set()  # released addresses: their memory is no longer the object
        self._blocks: dict[int, int] = {}  # allocated address -> size, where the program said
        self._queue: list[tuple[str, int]] = []  # objects to expand at this stop
        self._seen: set[tuple[str, int]] = set()
        self._containers: dict[tuple, tuple[int, dict[str, Any]]] = {}
        self._lost: set[tuple] = set()  # containers reached by pointer whose latest read failed
        self._aliases: dict[str, str | None] = {}
        self._parts: dict[tuple[str, str], str] = {}  # (pair type, member) -> the member's type
        # Objects whose constructor is running: frame -> (address, members a finished line assigned),
        # and what each member held when the object was first seen there.
        self._building: dict[int, tuple[int, set[str]]] = {}
        self.births = 0  # constructors seen starting, in order
        self._born: dict[int, int] = {}  # address -> which birth was the last one there
        self._first: dict[tuple[str, int], dict[str, str]] = {}

    def members(self, type_name: str) -> list[tuple[str, str, int, tuple[int, ...]]] | None:
        """Data members, inherited ones included. None for the C library's own types:
        what a ``FILE`` holds is no part of the program."""
        if _LIBRARY_STRUCT.fullmatch(type_name):
            return None
        if type_name not in self._members:
            self._members[type_name] = None  # a class cannot be its own base
            text = self._describe(type_name)
            found = list(parse_members(text) or [])
            if not found and re.fullmatch(r"\w+", type_name):
                text = self._describe(f"struct {type_name}")
                found = list(parse_members(text) or [])
                if found:
                    self._tags.add(type_name)
            for base in base_classes(text):
                if base.startswith("std::"):
                    found.append((base, base, -1, ()))
                else:
                    found = list(self.members(base) or []) + found
            self._members[type_name] = found or None
        return self._members[type_name]

    def unalias(self, type_text: str) -> str:
        """``PII`` for ``typedef std::pair<int, int> PII``: the library type a program's own name stands for.

        Pairs, tuples and smart pointers are read by their library type; under the program's
        name they were taken for a class of its own with no members, and the value was lost.
        """
        text = type_text.strip()
        suffix = "&" if text.endswith("&") else ""
        base = text.rstrip("&").strip().removeprefix("const ").removesuffix(" const").strip()
        if not re.fullmatch(r"[A-Za-z_]\w*", base):
            return type_text
        if base not in self._aliases:
            self._aliases[base] = library_name(self._describe(base))
        found = self._aliases[base]
        return (found + suffix) if found else type_text

    def nested(self, type_text: str) -> bool:
        """A container whose elements do not print as values: read element by element."""
        text = type_text.strip().removeprefix("type = ").rstrip("&").strip().removeprefix("const ").removesuffix(" const")
        if not text.startswith("std::") or text.endswith(("*", "]")):
            return False
        head, args = template_parts(text)
        if head == "vector" and args:
            element = args[0].removeprefix("struct ").removeprefix("class ")
            if element.startswith("std::") or element.endswith("*"):
                return False
            # A struct of numbers and strings prints whole, and is recorded as
            # that text; anything deeper is recorded as an object.
            return any(
                stars or dims or not (self._book.kind(kind) or template_parts(kind)[0] in {"basic_string", "string"})
                for _, kind, stars, dims in self.members(element) or []
            )
        return head in {"map", "unordered_map"} and len(args) >= 2 and template_parts(args[1])[0] == "vector"

    def _spelled(self, type_name: str) -> str:
        return f"struct {type_name}" if type_name in self._tags else type_name

    def block(self, address: int, size: int, since: int | None = None) -> None:
        """A block was allocated here: what was seen inside it before is gone.

        ``since`` is :attr:`births` as it was before the allocating line ran. An object whose
        constructor started here after that is the one this block was made for.
        """
        end = address + size
        for start in [s for s, n in self._blocks.items() if s < end and s + n > address]:
            del self._blocks[start]
        self._blocks[address] = size
        self._freed = {a for a in self._freed if not address <= a < end}
        if since is None or self._born.get(address, 0) <= since:
            self._clear(address, end)

    def _clear(self, address: int, end: int) -> None:
        """Forget what was recorded between these addresses: something else lives there now."""
        for key in [k for k in self._objects if address <= k[1] < end]:
            self._drop(key)
        self._drop_heap(lambda at: address <= at < end)
        self._forget_range(address, end)

    def alive(self, address: int) -> bool:
        """Whether something recorded here starts at ``address`` and has not been released."""
        if address in self._freed:
            return False
        return any(k[1] == address for k in self._objects) or ("heap", address) in [k[:2] for k in self._containers]

    def holds_objects(self) -> bool:
        return bool(self._objects)

    def release(self, address: int) -> bool:
        """The program is about to free the block at ``address``, and all inside it.

        Says whether it is known how far the block reaches.
        """
        self._freed.add(address)
        size_seen = self._blocks.pop(address, 0)
        end = address + max(size_seen, 1)
        for type_name, at in list(self._objects):
            if at == address:
                size = self._evaluate(f"sizeof({self._spelled(type_name)})")
                if size and size.isdigit():
                    end = max(end, address + int(size))
        for key in [k for k in self._objects if address <= k[1] < end]:
            self._freed.add(key[1])
            self._forget_places(self._objects[key][0])
        self._freed.update(k[1] for k in self._containers if k[0] == "heap" and address <= k[1] < end)
        self._forget_range(address, end)
        return bool(size_seen)

    def allocating(self) -> None:
        """A new allocation may reuse any released address, for a different object."""
        for key in [k for k in self._objects if k[1] in self._freed]:
            self._drop(key)
        self._drop_heap(lambda at: at in self._freed)
        self._freed.clear()

    def _drop_heap(self, gone: Callable[[int], bool]) -> None:
        """Forget the containers reached by pointer whose memory holds something else now."""
        for key in [k for k in self._containers if k[0] == "heap" and gone(k[1])]:
            del self._containers[key]
            self._lost.discard(key)

    def _materialize(self, key: tuple, value: dict[str, Any], where: dict[str, Any]) -> dict[str, Any]:
        """Give a container member an id; ``encode`` returns it without one."""
        snap = value.get("snap")
        if snap is None:
            return value
        if "items" in snap:
            snap = {**snap, "items": [self._materialize((*key, i), v, where) for i, v in enumerate(snap["items"])]}
        if "entries" in snap:
            snap = {**snap, "entries": [[k, self._materialize((*key, "entry", i), v, where)] for i, (k, v) in enumerate(snap["entries"])]}
        kind = snap["kind"]
        # Members past the new length are gone: the next one there is another.
        count, depth = len(snap.get("items", snap.get("entries", []))), len(key)
        for held in [k for k in self._containers if len(k) > depth and k[:depth] == key]:
            place = held[depth + 1] if held[depth] == "entry" and len(held) > depth + 1 else held[depth]
            if isinstance(place, int) and place >= count:
                del self._containers[held]
        known = self._containers.get(key)
        if known is None:
            oid = self._new_oid()
            self._log.add("obj.new", "reconstructed", {
                **where, "oid": oid, "gen": 1, "type": {"name": {"tuple": "pair" if count == 2 else "tuple", "dict": "map"}.get(kind, kind), "kind": kind}, "snap": snap,
            })
        else:
            oid = known[0]
            if known[1] != snap:
                self._log.add("obj.mut", "reconstructed", {**where, "oid": oid, "op": "replace", "snap": snap})
        self._containers[key] = (oid, snap)
        return {"t": "ref", "oid": oid}

    def snapshot(
        self, fr: int, roots: list[tuple[str, str, str]], loc: dict[str, int],
        global_roots: Sequence[tuple[str, str, str]] = (),
        assigned: frozenset[str] = frozenset(),
    ) -> None:
        """Report the objects reachable from ``roots`` (name, type, address)."""
        where: dict[str, Any] = {"lane": 0, "fr": fr, "loc": loc}

        def ref(type_name: str, raw: str) -> dict[str, Any]:
            return self._ref(type_name, raw, where)

        def at(type_name: str, lvalue: str) -> dict[str, Any]:
            found = _ADDRESS.search(self._evaluate(f"&({lvalue})") or "")
            return ref(type_name, found[0]) if found else {"t": "opaque", "type": type_name}

        def sequence(kind: str, items: list[Any], length: int) -> dict[str, Any]:
            if length > len(items):
                self._incomplete(f"a sequence of {length} was cut at {len(items)}")
            return {"snap": {"kind": kind, "items": items, "len": length}}

        def text_value(raw: str) -> dict[str, Any] | None:
            text = self._string_of(raw)
            return None if text is None else self._encode(text)

        def read(lvalue: str, type_text: str, raw: str | None = None) -> dict[str, Any] | None:
            """The value stored at ``lvalue``, or None when it cannot be read."""
            elem, dims = array_type(type_text)
            elem = elem.removeprefix("struct ").removeprefix("class ")
            kind = self._book.kind(elem)
            if dims:
                if kind and raw is None:
                    raw = self._evaluate(lvalue)
                    if raw is None:
                        return None
                if kind == "char" and len(dims) == 1:
                    assert raw is not None  # read above when the element has a kind
                    text = c_string(raw)
                    return None if text is None else self._encode(text)
                if kind and kind != "char":
                    assert raw is not None  # read above when the element has a kind
                    values = array_values(raw, kind, len(dims))
                    if values is None:
                        return None

                    def nested(found: list[Any]) -> dict[str, Any]:
                        items = [nested(v) if isinstance(v, list) else self._encode(v) for v in found[:MAX_ELEMENTS]]
                        return sequence("list", items, len(found))

                    return nested(values)
                inner = elem + "".join(f" [{n}]" for n in dims[1:])
                items = [read(f"{lvalue}[{i}]", inner) for i in range(min(dims[0], MAX_ELEMENTS))]
                if any(item is None for item in items):
                    return None
                return sequence("list", items, dims[0])
            if elem.endswith("*"):
                target = elem.rstrip("* ").strip()
                if elem.count("*") > 1 or target.startswith("std::") or not self.members(target):
                    # A pointer to a plain value or a library type has no object to name. It is
                    # still one value of its container: kept as a typed opaque, so the pair or
                    # element around it is read, never a made-up target.
                    return {"t": "opaque", "type": elem}
                raw = self._evaluate(lvalue) if raw is None else raw
                found = _ADDRESS.search(raw or "")
                return ref(target, found[0]) if found else None
            if kind:
                raw = self._evaluate(lvalue) if raw is None else raw
                value = None if raw is None else scalar_value(raw, kind)
                return None if value is None else self._encode(value)
            if re.match(r"std::(__cxx11::)?(string\b|basic_string<char\b)", elem):
                return text_value(self._evaluate(lvalue) or "")
            if _SMART_POINTER.match(elem):
                # Both hold the pointer first: read it where it is, calling nothing.
                _, args = template_parts(elem)
                target = args[0].removeprefix("struct ").removeprefix("class ") if args else ""
                held_container = bool(target) and _HELD_CONTAINER.match(target) is not None
                if not target or (target.startswith("std::") and not held_container) or (not held_container and not self.members(target)):
                    return None
                pointer = self._evaluate(f"*(({target} **) &({lvalue}))")
                found = _ADDRESS.search(pointer or "")
                if not found:
                    return None
                if held_container:
                    return self.heap_container(target, found[0], where["fr"], where["loc"])
                return ref(target, found[0])
            head, args = template_parts(elem)
            if elem.startswith("std::") and head == "vector" and args and args[0] != "bool":
                direct = getattr(self._evaluate, "direct", None)
                if direct:
                    direct(lvalue)
                size = self._evaluate(f"({lvalue})._M_impl._M_finish-({lvalue})._M_impl._M_start")
                if size is None or not size.isdigit() or int(size) > MAX_NODES:
                    return None
                count = min(int(size), MAX_ELEMENTS)
                scalar = self._book.kind(args[0])
                if scalar and scalar != "char" and count > 1:  # numbers print as one run, in one query
                    printed = self._evaluate(f"*(({lvalue})._M_impl._M_start)@{count}")
                    values = None if printed is None else array_values(printed, scalar, 1)
                    if values is not None and len(values) == count:
                        return sequence("list", [self._encode(v) for v in values], int(size))
                items = [read(f"({lvalue})._M_impl._M_start[{i}]", args[0]) for i in range(count)]
                return None if any(item is None for item in items) else sequence("list", items, int(size))
            if elem.startswith("std::") and head in {"map", "unordered_map"}:
                pairs = map_entries(self._evaluate, lvalue, elem, MAX_ELEMENTS)
                if pairs is None:
                    return None
                entries = [[read(f"{p}.first", args[0]), read(f"{p}.second", args[1])] for p in pairs]
                if any(k is None or v is None for k, v in entries):
                    return None
                return {"snap": {"kind": "dict", "entries": entries, "len": len(entries)}}
            if elem.startswith("std::pair<"):
                items = []
                for part in ("first", "second"):
                    declared = self._parts.get((elem, part), "")
                    if not declared:  # the same for every pair of this type: asked once
                        described = re.search(r"type = (.*)", self._describe(f"(({lvalue}).{part})"))
                        declared = self._parts[elem, part] = described[1].strip() if described else ""
                    if template_parts(declared)[0] in {"basic_string", "string"}:
                        declared = "std::string"
                    item = read(f"({lvalue}).{part}", declared) if declared else None
                    if item is None:
                        return None
                    items.append(item)
                return sequence("tuple", items, 2)
            if elem.startswith(("std::", "__")) or not self.members(elem):
                return None
            return at(elem, lvalue)

        def aliased(lvalue: str, type_text: str) -> dict[str, Any] | None:
            """The container ``lvalue`` refers to, when it is one already recorded."""
            found = _ADDRESS.search(self._evaluate(f"&({lvalue})") or "")
            return self._alias(int(found[0], 16), type_text, lvalue, where["fr"], where["loc"]) if found else None

        for name, type_text, raw, scope, lvalue in [
            *((n, t, r, "local", n) for n, t, r in roots),
            *((n, t, self._evaluate(e) or "", "global", e) for n, t, e in global_roots),
        ]:
            type_text = self.unalias(type_text)
            base = pointee(type_text)
            owner = 0 if scope == "global" else fr
            key = ("fr", owner, name)
            if base is not None:
                if self.members(base) is None:
                    continue
                value: dict[str, Any] | None
                value = ref(base, raw)
                hit = _ADDRESS.match(raw.strip().removeprefix("(" + self._spelled(base) + " *) "))
                address = int(hit[0], 16) if hit else 0
                before = self._bound.get((owner, name))
                if (address and name not in assigned and self._pointed.get((owner, name)) == address and before is not None
                        and before.get("t") == "ref" and value.get("t") == "ref" and before != value):
                    # No line assigned it and it did not move; the memory under it was freed and reused.
                    # It still denotes what it was bound to, not the newer object.
                    continue
                self._pointed[owner, name] = address
            else:
                held = held_by_value(type_text)
                if held is None:
                    elem, _ = array_type(type_text.strip().rstrip("&"))
                    wanted = self.nested(type_text) or (array_type(type_text)[1] and elem.endswith("*")) or elem.startswith("std::pair<") or _SMART_POINTER.match(elem) or (
                        array_type(type_text)[1] and re.match(r"std::(__cxx11::)?(basic_string<|string\b)", elem)
                    )
                    if not wanted:
                        continue
                elif not self.members(held[0]):
                    continue
                reference = type_text.rstrip().endswith("&")
                # A reference to a container recorded elsewhere names that one.
                referred = aliased(lvalue, type_text) if reference and held is None else None
                found = referred or read(lvalue, type_text.strip().rstrip("&").strip())
                if found is None:
                    before = self._bound.get((owner, name))
                    declaring = scope == "local" and self.declaring(name, int(loc.get("l") or 0))
                    if before is not None and before.get("t") == "ref" and not declaring:  # its old contents are not its value
                        self._unread[key] = f"the contents of {name} could not be read"
                        lost = {"t": "opaque", "type": type_text.split("<")[0]}
                        self._bound[(owner, name)] = lost
                        self._log.add("var.set", "observed", {**where, "scope": scope, "name": name, "v": lost})
                        self._stale(self._unread[key], where)
                    continue  # otherwise reported at the end if the name is never bound
                self._unread.pop(key, None)
                value = referred or self._materialize(key, found, where)
                if held is None:
                    if referred is None:
                        self._located(key, lvalue)
                elif scope == "local" and not reference:
                    self._hold(fr, held[0], lvalue)
            if self._bound.get((owner, name)) != value:
                self._bound[(owner, name)] = value
                self._log.add("var.set", "observed", {**where, "scope": scope, "name": name, "v": value})

        index = fetched = 0
        ahead = getattr(self._evaluate, "ahead", None)
        while index < len(self._queue) and index < MAX_NODES:
            if ahead and index == fetched:  # all the objects found so far, asked for in one write
                fetched = min(len(self._queue), MAX_NODES)
                ahead([f"*(({self._spelled(t)} *) {a:#x})" for t, a in self._queue[index:fetched]])
            type_name, address = self._queue[index]
            index += 1
            expr = f"(({self._spelled(type_name)} *) {address:#x})"
            printed = split_fields(self._evaluate(f"*{expr}") or "")
            oid, known = self._objects[(type_name, address)]
            pending = list(printed.items())
            while pending:  # inherited members print as ``<Base> = {...}``
                label, text = pending.pop()
                if label.startswith("<"):
                    inner = split_fields(text)
                    printed.update(inner)
                    pending += inner.items()
            for name, member_type, stars, dims in self.members(type_name) or []:
                member = printed.get(name)
                if name not in known and self._not_yet_set((type_name, address), name, printed):
                    continue
                base = member_type.removeprefix("struct ").removeprefix("class ")
                missing = f"the member {name} of {type_name} is not recorded"
                if stars < 0 and (base == "function pointer" or is_handle(base)):
                    self.handles_skipped = True
                    continue
                if is_handle(base):
                    self.handles_skipped = True
                    continue
                if member is None or stars < 0:
                    self._unread[oid, name] = missing
                    continue
                lvalue = f"{expr}->{name}"
                reference = base.endswith("&")
                base = base.rstrip(" &")
                if base.startswith("std::") and not dims and (reference or stars == 1):
                    # A member pointing or referring to a container names that
                    # container; it never gets a copy of its own.
                    if reference:
                        value = aliased(lvalue, base)
                    else:
                        hit = _ADDRESS.match(member)
                        address = int(hit[0], 16) if hit else 0
                        value = {"t": "none"} if hit and not address else (
                            self._alias(address, base, f"*({lvalue})", fr, loc) if address else None)
                    if value is None:
                        self._unread[oid, name] = missing
                        continue
                elif reference and self.members(base) is not None:
                    value = at(base, lvalue)
                elif stars == 1 and not base.startswith("std::") and self.members(base) is not None:
                    if dims:  # an array of pointers is a list of its own (a trie node's children)
                        parts = _ADDRESS.findall(member)
                        if len(parts) > MAX_ELEMENTS:
                            self._incomplete(f"an array of {len(parts)} pointers was cut at {MAX_ELEMENTS}")
                        snap = {"kind": "list", "items": [ref(base, p) for p in parts[:MAX_ELEMENTS]], "len": len(parts)}
                        value = self._materialize(("obj", oid, name), {"snap": snap}, where)
                    else:
                        value = ref(base, member)
                elif stars:
                    pointed = _ADDRESS.match(member)
                    if dims or pointed is None or int(pointed[0], 16):
                        self._unread[oid, name] = missing
                        continue
                    value = {"t": "none"}
                else:
                    if reference:
                        self._unread[oid, name] = missing
                        continue
                    text = base + "".join(f" [{n}]" for n in dims)
                    found = read(lvalue, text, member if self._book.kind(base) else None)
                    if found is None and base.startswith("std::") and not dims:
                        got = self._container(lvalue, f"type = {base}", fr, loc)
                        found = None if got is None else self._container_value(*got)
                    if found is None:
                        self._unread[oid, name] = missing
                        continue
                    value = self._materialize(("obj", oid, name), found, where)
                    if base.startswith("std::"):
                        self._located(("obj", oid, name), lvalue)
                self._unread.pop((oid, name), None)
                old = known.get(name)
                if old == value:
                    continue
                known[name] = value
                self._log.add("obj.mut", "reconstructed", {
                    **where, "oid": oid, "op": "attr.set", "path": [{"t": "str", "v": name}], "v": value,
                    **({"old": old} if old is not None else {}),
                })
            # A member recorded before and unreadable now must not keep showing what it held.
            for name, member_type, _, _ in self.members(type_name) or []:
                old = known.get(name)
                if (oid, name) not in self._unread or old is None or old.get("t") != "ref":
                    continue
                known[name] = {"t": "opaque", "type": member_type.split("<")[0]}
                self._log.add("obj.mut", "reconstructed", {
                    **where, "oid": oid, "op": "attr.set", "path": [{"t": "str", "v": name}],
                    "v": known[name], "old": old,
                })
                self._stale(f"the member {name} of {type_name} could not be read", where)
        self._queue.clear()
        self._seen.clear()

    def refresh(self, key: tuple, lvalue: str, type_text: str, fr: int, loc: dict[str, int]) -> dict[str, Any] | None:
        """Update a container recorded here from another route to it, and name it."""
        known = self._containers.get(key)
        if known is None:
            return None
        got = self._container(lvalue, f"type = {type_text}", fr, loc)
        if got is None:
            return {"t": "ref", "oid": known[0]}
        where: dict[str, Any] = {"lane": 0, "fr": fr, "loc": loc}
        value = self._materialize(key, self._nest(self._container_value(*got)), where)
        self._located(key, lvalue)
        return value

    def _nest(self, value: dict[str, Any]) -> dict[str, Any]:
        """Rows that ``encode`` returned as lists become snapshots of their own."""
        snap = value.get("snap")
        if snap is None or "items" not in snap:
            return value
        return {"snap": {**snap, "items": [self._nest(v) for v in snap["items"]]}}

    def _hold(self, fr: int, type_name: str, lvalue: str) -> None:
        found = _ADDRESS.search(self._evaluate(f"&({lvalue})") or "")
        size = self._evaluate(f"sizeof({lvalue})")
        if found and size and size.isdigit():
            self._held.setdefault(fr, {})[type_name, int(found[0], 16)] = int(size)

    def unbind(self, fr: int, name: str) -> bool:
        """A local left its scope: nothing is under its name now. True when something was."""
        self._pointed.pop((fr, name), None)
        return self._bound.pop((fr, name), None) is not None

    def constructing(self, fr: int, address: int, assigned: set[str]) -> None:
        """Frame ``fr`` is the constructor of the object at ``address``."""
        if fr not in self._building and all(at != address for at, _ in self._building.values()):
            # An object begins here (a base or first member being built inside one does not):
            # anything recorded at this address before belongs to an earlier occupant.
            self.births += 1
            self._born[address] = self.births
            size = self._evaluate("sizeof(*this)")
            self._clear(address, address + (int(size) if size and size.isdigit() else 1))
        self._building[fr] = (address, self._building.get(fr, (address, set()))[1] | assigned)

    def _not_yet_set(self, key: tuple[str, int], name: str, printed: dict[str, str]) -> bool:
        """Whether ``name`` still holds what was there before its constructor ran.

        Until the constructor sets a member its memory is not a value of the program, and a
        pointer there leads to nothing. It counts as set once it changes, or a finished line
        of the constructor assigned it, or the constructor has returned.
        """
        running = [assigned for address, assigned in self._building.values() if address == key[1]]
        if not running:
            return False
        first = self._first.setdefault(key, dict(printed))
        return printed.get(name) == first.get(name) and not any(name in assigned for assigned in running)

    def retire(self, fr: int) -> None:
        """A frame has ended: what it held by value is gone, and its address is free."""
        built = self._building.pop(fr, None)
        if built is not None:
            # A base class or a first member is built at the same address: the outer constructor
            # is still running there, and keeps both what was first seen and what this one set.
            outer = [assigned for address, assigned in self._building.values() if address == built[0]]
            for assigned in outer:
                assigned.update(built[1])
            if not outer:
                for key in [k for k in self._first if k[1] == built[0]]:
                    del self._first[key]
        for (_, start), size in self._held.pop(fr, {}).items():
            for key in [k for k in self._objects if start <= k[1] < start + size]:
                self._drop(key)
        for key in [k for k in self._containers if k[:2] == ("fr", fr)]:
            del self._containers[key]
        for bound in [k for k in self._bound if k[0] == fr]:
            del self._bound[bound]

    def retire_range(self, low: int, high: int) -> None:
        """A frame's stack is gone: so is every object in it, however it was reached."""
        for key in [k for k in self._objects if low <= k[1] < high]:
            self._drop(key)

    def _drop(self, key: tuple[str, int]) -> None:
        oid, _ = self._objects.pop(key)
        self._forget_places(oid)
        for held in [k for k in self._containers if k[:2] == ("obj", oid)]:
            del self._containers[held]
        for unread in [k for k in self._unread if k[0] == oid]:
            del self._unread[unread]

    def bound(self, fr: int, name: str) -> bool:
        return (fr, name) in self._bound

    def live_keys(self) -> set:
        return set(self._containers)

    def returned_object(self, type_name: str, lvalue: str, fr: int, loc: dict[str, int]) -> dict[str, Any] | None:
        """An object returned by value, or None unless every member of it can be read."""
        members = self.members(type_name)
        if not members or lvalue == "":
            return None
        fields: list[tuple[str, dict[str, Any]]] = []
        for name, member_type, stars, dims in members:
            base = member_type.removeprefix("struct ").removeprefix("class ")
            if stars or dims:
                return None
            inner = f"({lvalue}).{name}"
            kind = self._book.kind(base)
            if kind:
                raw = self._evaluate(inner)
                found = None if raw is None else scalar_value(raw, kind)
                value = None if found is None else self._encode(found)
            elif re.match(r"std::(__cxx11::)?(string\b|basic_string<char\b)", base):
                text = self._string_of(self._evaluate(inner) or "")
                value = None if text is None else self._encode(text)
            elif base.startswith("std::"):
                value = None
            else:
                value = self.returned_object(base, inner, fr, loc)
            if value is None:
                return None
            fields.append((name, value))
        where: dict[str, Any] = {"lane": 0, "fr": fr, "loc": loc}
        oid = self._new_oid()
        self._log.add("obj.new", "reconstructed", {
            **where, "oid": oid, "gen": 1, "type": {"name": type_name, "kind": "object"},
            "snap": {"kind": "object", "attrs": {}, "len": 0},
        })
        for name, value in fields:
            self._log.add("obj.mut", "reconstructed", {
                **where, "oid": oid, "op": "attr.set", "path": [{"t": "str", "v": name}], "v": value,
            })
        return {"t": "ref", "oid": oid}

    def heap_container(self, type_name: str, raw: str, fr: int, loc: dict[str, int]) -> dict[str, Any] | None:
        """The library container a pointer leads to, as one object however many pointers lead to it.

        Keyed by the address and the type, so that every shared or unique pointer to it, and every
        element of another container that holds one, names the same object; read again each time it
        is named, so that a change made through any of them is seen.
        """
        hit = _ADDRESS.match(raw.strip().removeprefix("(" + self._spelled(type_name) + " *) "))
        address = int(hit[0], 16) if hit else 0
        if not address:
            return {"t": "none"}
        key = ("heap", address, re.sub(r"\s|__cxx11::", "", type_name))
        known = self._containers.get(key)
        if address in self._freed:
            # A dangling pointer keeps naming what was last seen there; freed memory is not read.
            return {"t": "ref", "oid": known[0]} if known else {"t": "opaque", "type": type_name.split("<")[0]}
        lvalue = f"(*(({self._spelled(type_name)} *) {address:#x}))"
        if known is None:
            named = self._alias(address, type_name, lvalue, fr, loc)  # already recorded under a name of its own
            if named is not None:
                return named
        got = self._container(lvalue, f"type = {type_name}", fr, loc)
        if got is None:
            if known is None:
                return None
            if key not in self._lost:
                self._lost.add(key)
                self._stale(f"a {type_name.split('<')[0]} reached by pointer could not be read again", {"lane": 0, "fr": fr, "loc": loc})
            return {"t": "opaque", "type": type_name.split("<")[0]}
        self._lost.discard(key)
        value = self._materialize(key, self._nest(self._container_value(*got)), {"lane": 0, "fr": fr, "loc": loc})
        self._located(key, lvalue)
        return value

    def pointer(self, type_name: str, raw: str, fr: int, loc: dict[str, int]) -> dict[str, Any] | None:
        """A reference for a pointer found in a container; None when it is not to a program object."""
        if _HELD_CONTAINER.match(type_name):
            return self.heap_container(type_name, raw, fr, loc)
        if type_name.startswith(("std::", "__")) or "*" in type_name or not self.members(type_name):
            return None
        return self._ref(type_name, raw, {"lane": 0, "fr": fr, "loc": loc})

    def _ref(self, type_name: str, raw: str, where: dict[str, Any]) -> dict[str, Any]:
        hit = _ADDRESS.match(raw.strip().removeprefix("(" + self._spelled(type_name) + " *) "))
        address = int(hit[0], 16) if hit else 0
        if not address:
            return {"t": "none"}
        key = (type_name, address)
        if address in self._freed:
            # A dangling pointer keeps pointing at what was last seen there.
            known = self._objects.get(key)
            return {"t": "ref", "oid": known[0]} if known else {"t": "opaque", "type": type_name}
        if key not in self._objects:
            if len(self._objects) >= MAX_NODES * 10 or len(self._queue) >= MAX_NODES:
                return self._opaque(type_name, where)
            if self._evaluate(f"*(({self._spelled(type_name)} *) {address:#x})") is None:
                # Dangling or not yet initialised: the program's pointer
                # leads nowhere, so nothing was left out of the recording.
                return {"t": "opaque", "type": type_name}
            oid = self._new_oid()
            self._objects[key] = (oid, {})
            self._log.add("obj.new", "reconstructed", {
                **where, "oid": oid, "gen": 1,
                "type": {"name": type_name, "kind": "object"},
                "snap": {"kind": "object", "attrs": {}, "len": 0},
            })
        if key not in self._seen:
            self._seen.add(key)
            self._queue.append(key)
        return {"t": "ref", "oid": self._objects[key][0]}

    def _container_value(self, items: list[Any], storage: str) -> dict[str, Any]:
        def one(item: Any) -> dict[str, Any]:
            return self._encode(item)

        if storage == "map":
            entries = [[one(k), one(v)] for k, v in items[:MAX_ELEMENTS]]
            snap = {"kind": "dict", "entries": entries, "len": len(items)}
        elif storage == "set":
            snap = {"kind": "set", "items": [one(v) for v in items[:MAX_ELEMENTS]], "len": len(items)}
        elif storage == "tuple":
            snap = {"kind": "tuple", "items": [one(v) for v in items[:MAX_ELEMENTS]], "len": len(items)}
        else:
            return self._encode(items)
        if len(items) > MAX_ELEMENTS:
            self._incomplete(f"a {storage} of {len(items)} was cut at {MAX_ELEMENTS}")
        return {"snap": snap}

    def finish(self) -> None:
        """Report what was still unreadable when the recording ended."""
        for detail in sorted(set(self._unread.values())):
            self._incomplete(detail)

    def _incomplete(self, detail: str) -> None:
        """Say once per cause that something the program holds is not in the recording."""
        if detail not in self._reported:
            self._reported.add(detail)
            self._log.add("gap", "observed", {
                "lane": 0, "reason": "unsupported", "scope": "objects", "detail": detail,
            })

    def _stale(self, detail: str, where: dict[str, Any]) -> None:
        """A value recorded earlier cannot be read now: say so where it happened."""
        self._log.add("gap", "observed", {
            **where, "reason": "unsupported", "scope": "values",
            "detail": f"{detail} on line {where['loc'].get('l')}; it is shown as unknown until it can be read again",
        })

    def _opaque(self, type_name: str, where: dict[str, Any]) -> dict[str, Any]:
        self._incomplete("some objects were not expanded (limit reached)")
        return {"t": "opaque", "type": type_name}
