"""Reading standard containers out of a stopped C++ program, one evaluation at a time."""

from __future__ import annotations

import re
from functools import lru_cache
from typing import Any
from .cxx_values import CUT_TEXT, NOT_TEXT
from .gdb_values import MAX_ITEMS, _clip, _struct_text, _tuple_part, libstd_string, parse_gdb_value


_PRINTED_SCALAR = re.compile(r"-?\d+(\.\d+)?([eE][+-]?\d+)?|-?(inf|nan\(.*\))|[A-Za-z_][\w:]*|-?\d+ '.*'|0x[0-9a-fA-F]+")


def _whole_vector(evaluate, start: str, size: int) -> bool:
    """Whether ``size`` elements from ``start`` can really belong to a vector."""
    address = _ptr_int(evaluate(start))
    if address is None or address < 0x10000:
        return False
    room = _eval_int(evaluate, f"{start.rsplit('.', 1)[0]}._M_end_of_storage-{start}") if "_M_start" in start else None
    return (room is None or room >= size) and evaluate(f"*(({start})+{size - 1})") is not None


# How GDB starts a run of any character type: one string literal, not a list.
_STRING_LITERAL = ('"', "'", 'L"', "L'", 'u"', "u'", 'U"', "U'", 'u8"', "u8'")


def _read_run(evaluate, pointer: str, count: int) -> tuple[str, list[Any]] | None:
    """(printed, values) of ``count`` elements from ``pointer``, or None when they cannot all be read.

    A string literal drops a trailing NUL and can mangle bytes above 127, so a
    run printed as one is read again as numbers. The element's declared type
    turns them back into characters.
    """
    raw = evaluate(f"*({pointer})@{count}")
    if raw and raw.lstrip().startswith(_STRING_LITERAL):
        raw = evaluate("{" + ",".join(f"(int)(({pointer})[{i}])" for i in range(count)) + "}")
    parsed = parse_gdb_value(raw) if raw else None
    if count == 1 and isinstance(parsed, (int, float)):
        parsed = [parsed]
    return (raw, parsed) if isinstance(parsed, list) and len(parsed) == count else None


def _read_rows_ahead(evaluate, ahead, start: str, count: int) -> None:
    """A vector of vectors is read row by row, a size and then the elements: ask for
    all the sizes in one write and all the elements in another."""
    rows = [f"({start})[{i}]" for i in range(1, count)]
    ahead([f"({row})._M_impl._M_finish-({row})._M_impl._M_start" for row in rows])
    runs = []
    for row in rows:
        size = _eval_int(evaluate, f"({row})._M_impl._M_finish-({row})._M_impl._M_start")
        if size is not None and 0 < size <= MAX_ITEMS:
            runs.append(f"*(({row})._M_impl._M_start)@{size}")
    ahead(runs)


def _cxx_vector(evaluate, expr: str) -> list[Any] | None:
    """Read a libstdc++ or libc++ vector's live storage. No inferior call.

    A failed expression returns None. A size outside 0..MAX_ITEMS is refused
    so an uninitialized pointer difference is not treated as a container.
    """
    direct = getattr(evaluate, "direct", None)
    if direct:
        direct(expr)
    for start, finish in (
        (f"({expr})._M_impl._M_start", f"({expr})._M_impl._M_finish"),
        (f"({expr}).__begin_", f"({expr}).__end_"),
    ):
        size = _eval_int(evaluate, f"{finish}-{start}")
        if size is None or size < 0 or size > 1 << 24:  # not a constructed vector
            continue
        if size == 0:
            if evaluate(start) is None:
                continue
            return []
        if size > MAX_ITEMS and not _whole_vector(evaluate, start, size):
            continue  # a half-built or destroyed object, not a long vector
        count = _clip(size)
        run = _read_run(evaluate, start, count)
        if run is None:
            continue
        raw, parsed = run
        items: list[Any] = []
        # Strings are real elements; other text may be uninitialised memory.
        usable = raw.startswith('{"') or all(
            isinstance(p, str) and _PRINTED_SCALAR.fullmatch(p) for p in parsed
        )
        nested = True  # until the first element proves not to be a container
        ahead = getattr(evaluate, "ahead", None)
        for i, item in enumerate(parsed):
            if i == 1 and nested and ahead and isinstance(items[0], list):
                _read_rows_ahead(evaluate, ahead, start, len(parsed))
            if isinstance(item, (int, float)):
                items.append(item)
                usable = True
                continue
            # A pair or a user struct prints its own fields: probing it as a vector only fails.
            layout = not isinstance(item, dict) or any(mark in repr(item) for mark in ("_M_", "__begin_"))
            child = _cxx_vector(evaluate, f"({start})[{i}]") if nested and layout else None
            # A vector is homogeneous: do not probe the siblings of a pair or struct.
            nested = nested and (child is not None or i > 0)
            if child is not None:
                items.append(child)
                usable = True
                continue
            cell = _cxx_cell(item)
            if isinstance(cell, (list, int, float, tuple)) or (isinstance(item, dict) and isinstance(cell, str)):
                usable = True
            items.append(cell)
        if usable:
            return items
    return _cxx_vector_bool(evaluate, expr)


def _ptr_int(raw: str | None) -> int | None:
    if not raw:
        return None
    for tok in str(raw).replace(",", " ").split():
        if tok.startswith("0x"):
            try:
                return int(tok, 16)
            except ValueError:
                continue
    return None


def _bits_from_words(words: list[int], start_offset: int, size: int, bits: int) -> list[int]:
    """Unpack a bit vector. Bit 0 of the vector is ``start_offset`` in the first word."""
    out: list[int] = []
    for i in range(size):
        bit = start_offset + i
        word, off = divmod(bit, bits)
        if word >= len(words):
            break
        out.append(1 if (int(words[word]) >> off) & 1 else 0)
    return out


def _cxx_vector_bool(evaluate, expr: str) -> list[int] | None:
    """libstdc++ ``vector<bool>`` from its bit iterator. No inferior call.

    The ordinary vector path does not apply: the storage is packed words, not
    ``bool`` elements. Missing fields return None rather than a guessed list.
    """
    start_off = _eval_int(evaluate, f"({expr})._M_impl._M_start._M_offset")
    fin_off = _eval_int(evaluate, f"({expr})._M_impl._M_finish._M_offset")
    if start_off is None or fin_off is None or start_off < 0 or fin_off < 0:
        return None
    start_p = _ptr_int(evaluate(f"({expr})._M_impl._M_start._M_p"))
    finish_p = _ptr_int(evaluate(f"({expr})._M_impl._M_finish._M_p"))
    bits = _eval_int(evaluate, f"sizeof(*({expr})._M_impl._M_start._M_p)*8")
    if start_p is None or finish_p is None or bits not in (32, 64):
        return None
    word_bytes = bits // 8
    span = finish_p - start_p
    if span < 0 or span % word_bytes != 0:
        return None
    size = (span // word_bytes) * bits + fin_off - start_off
    if size < 0 or size > 4096:
        return None
    if size == 0:
        return []
    count = _clip(size)
    nwords = (start_off + count + bits - 1) // bits
    if nwords <= 0 or nwords > 128:
        return None
    raw = evaluate(f"*({expr})._M_impl._M_start._M_p@{nwords}")
    parsed = parse_gdb_value(raw) if raw else None
    if nwords == 1 and isinstance(parsed, int):
        parsed = [parsed]
    if not isinstance(parsed, list) or len(parsed) != nwords:
        return None
    words: list[int] = []
    for word in parsed:
        if not isinstance(word, int):
            return None
        words.append(word)
    return _bits_from_words(words, start_off, count, bits)


def _plain_items(items: list[Any]) -> list[Any]:
    """Pairs and tuples stay whole. Nested vectors stay lists so they get their own objects."""
    out: list[Any] = []
    for item in items:
        if isinstance(item, tuple) and len(item) >= 2:
            # One holding what a tuple cannot (a container) is recorded as a list of its parts.
            out.append(item if _tuple_part(item) else list(item))
        elif isinstance(item, list):
            out.append(_plain_items(item))
        else:
            out.append(item)
    return out


def _closing_brace(text: str, start: int) -> int:
    """The index of the brace closing ``text[start]``, skipping quoted text."""
    depth, quote, i = 0, "", start
    while i < len(text):
        ch = text[i]
        if quote:
            if ch == "\\":
                i += 1
            elif ch == quote:
                quote = ""
        elif ch in "\"'":
            quote = ch
        elif ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if not depth:
                return i
        i += 1
    return -1


def _as_literal(text: str | None) -> str:
    """``text`` quoted so that ``parse_gdb_value`` reads it back; for no text, one that says so."""
    if text is None:
        return '"\\377"'  # not UTF-8 either
    return '"' + text.replace("\\", "\\\\").replace('"', '\\"') + '"'


def fold_strings(raw: str) -> str:
    """Every ``std::string`` dump in a printed value, replaced by its text.

    Without pretty printers GDB prints the object's fields, which would be
    recorded as the contents of whatever holds the string.
    """
    at = 0
    while True:
        start = raw.find("{_M_dataplus = ", at)
        if start < 0:
            return raw
        end = _closing_brace(raw, start)
        text = libstd_string(raw[start:end + 1]) if end > 0 else None
        if text is None:
            at = start + 1
            continue
        quoted = _as_literal(text if isinstance(text, str) else None)
        raw = raw[:start] + quoted + raw[end + 1:]
        at = start + len(quoted)


_TUPLE_HEAD = re.compile(r"<std::_Head_base<(\d+),[^<>]*(?:<[^<>]*>[^<>]*)*,\s*(?:true|false)>>\s*=\s*\{_M_head_impl\s*=\s*([^{}]*?)\}")


def _tuple_cell(item: Any) -> tuple[Any, ...] | None:
    """A libstdc++ ``std::tuple`` as its elements, read from the printed layout.

    GDB prints it as nested ``_Tuple_impl`` base classes, each holding one
    ``_Head_base<index, ...> = {_M_head_impl = value}``. Only a tuple whose every element
    is a plain scalar is decoded; any other shape is left as printed, never guessed.
    """
    text = item[0] if isinstance(item, list) and item and isinstance(item[0], str) else item
    if not isinstance(text, str) or not text.startswith("<std::_Tuple_impl<"):
        return None
    heads = _TUPLE_HEAD.findall(text)
    declared = _tmpl_args(text[: text.index(">>") + 2], "_Tuple_impl")  # <0, int, int, int>: index, then each element's type
    if not heads or not declared or len(heads) != len(declared) - 1 or len(heads) != text.count("<std::_Head_base<"):
        return None
    by_index: dict[int, Any] = {}
    for index, shown in heads:
        value = parse_gdb_value(shown.strip())
        if not isinstance(value, (int, float, str)) or int(index) in by_index:
            return None
        by_index[int(index)] = value
    if sorted(by_index) != list(range(len(by_index))):
        return None
    return tuple(by_index[i] for i in range(len(by_index)))


def _cxx_cell(item: Any) -> Any:
    """A std::pair as its two observed fields, a plain struct as its fields' text.
    Anything else is left as printed."""
    if item == NOT_TEXT or item == CUT_TEXT:
        return item
    as_tuple = _tuple_cell(item)
    if as_tuple is not None:
        return as_tuple
    if isinstance(item, dict):
        # A std::array of numbers prints as the struct holding its C array.
        held = item.get("_M_elems") if set(item) == {"_M_elems"} else None
        if isinstance(held, list) and all(isinstance(v, (int, float)) for v in held):
            return held
        # A pair prints its empty base class as a "<...>" entry beside its fields.
        if {k for k in item if not str(k).startswith("<")} == {"first", "second"}:
            return (_cxx_cell(item["first"]), _cxx_cell(item["second"]))
        text = _struct_text(item)
        return item if text is None else text
    return item


def _tmpl_args(text: str, head: str) -> list[str] | None:
    """Top-level template arguments of ``head<...>`` inside a gdb type string."""
    match = re.search(rf"\b{re.escape(head)}\s*<", text)
    if not match:
        return None
    start = match.end()
    depth = 1
    args: list[str] = []
    buf = ""
    for ch in text[start:]:
        if ch == "<":
            depth += 1
            buf += ch
        elif ch == ">":
            depth -= 1
            if depth == 0:
                if buf.strip():
                    args.append(buf.strip())
                return args
            buf += ch
        elif ch == "," and depth == 1:
            args.append(buf.strip())
            buf = ""
        else:
            buf += ch
    return None


def _cxx_deque(evaluate, expr: str) -> list[Any] | None:
    """libstdc++ deque from its block map. No inferior call.

    The live range is ``_M_start`` to ``_M_finish``. Reading the container as a
    vector takes words past that range.
    """
    start = f"({expr})._M_impl._M_start"
    finish = f"({expr})._M_impl._M_finish"
    if _ptr_int(evaluate(f"{start}._M_node")) is None:
        return None
    if _ptr_int(evaluate(f"{finish}._M_node")) is None:
        return None
    same = _ptr_int(evaluate(f"{start}._M_node")) == _ptr_int(evaluate(f"{finish}._M_node"))
    if same:
        count = _eval_int(evaluate, f"({finish}._M_cur)-({start}._M_cur)")
        if count is None or count < 0 or count > 4096:
            return None
        if count == 0:
            return []
        run = _read_run(evaluate, f"{start}._M_cur", _clip(count))
        if run is None:
            return None
        return [_cxx_cell(item) if not isinstance(item, (int, float)) else item for item in run[1]]
    nodes = _eval_int(evaluate, f"({finish}._M_node)-({start}._M_node)")
    buf = _eval_int(evaluate, f"({start}._M_last)-({start}._M_first)")
    head = _eval_int(evaluate, f"({start}._M_last)-({start}._M_cur)")
    tail = _eval_int(evaluate, f"({finish}._M_cur)-({finish}._M_first)")
    if None in (nodes, buf, head, tail) or nodes is None or nodes < 1 or buf is None or buf < 1:
        return None
    if head is None or tail is None or head < 0 or tail < 0:
        return None
    _clip(head + (nodes - 1) * buf + tail)  # flags a deque longer than the cap
    if nodes > 64:
        return None
    items: list[Any] = []

    def take(pointer: str, count: int) -> bool:
        run = _read_run(evaluate, pointer, count)
        if run is None:
            return False
        for item in run[1]:
            items.append(item if isinstance(item, (int, float)) else _cxx_cell(item))
        return True

    room = MAX_ITEMS
    if head and room:
        n = min(head, room)
        if not take(f"{start}._M_cur", n):
            return None
        room -= n
    for i in range(1, nodes):
        if room <= 0:
            break
        n = min(buf, room)
        if not take(f"({start}._M_node)[{i}]", n):
            return None
        room -= n
    if room and tail:
        n = min(tail, room)
        if not take(f"{finish}._M_first", n):
            return None
    return items


def _cxx_assoc(evaluate, name: str, type_text: str) -> tuple[str, list[Any]] | None:
    """(kind, items) for a libstdc++ map or set. The tree is walked by parent
    and child pointers. No lookup call."""
    count = _eval_int(evaluate, f"({name})._M_t._M_impl._M_node_count")
    if count is None or count < 0 or count > 4096:
        return None
    map_args = _tmpl_args(type_text, "map")
    set_args = _tmpl_args(type_text, "set") or _tmpl_args(type_text, "multiset")
    if map_args and len(map_args) >= 2:
        kind = "map"
        key = map_args[0] if "const" in map_args[0] else f"{map_args[0]} const"
        value_type = f"std::pair<{key}, {map_args[1]}{' ' if map_args[1].endswith('>') else ''}>"  # ``>>`` would parse as a shift
    elif set_args:
        # A multiset keeps repeats, which a set cannot show: it is the sorted sequence.
        kind = "multiset" if _tmpl_args(type_text, "multiset") else "set"
        value_type = set_args[0]
    else:
        return None
    if count == 0:
        return kind, []
    base = f"({name})._M_t._M_impl"
    header = _ptr_int(evaluate(f"&({base}._M_header)"))
    node = _ptr_int(evaluate(f"{base}._M_header._M_left"))
    if not header or not node:
        return None
    out: list[Any] = []
    seen: set[int] = set()
    while node and node != header and len(out) < _clip(count):
        if node in seen:
            return None
        seen.add(node)
        addr = hex(node)
        raw = evaluate(f"*({value_type}*)((std::_Rb_tree_node<{value_type} >*){addr})->_M_storage._M_storage")
        parsed = parse_gdb_value(raw) if raw else None
        if kind == "map":
            cell = _cxx_cell(parsed)
            if not isinstance(cell, tuple):
                return None
            out.append(cell)
        else:
            parsed = _cxx_cell(parsed)
            if not isinstance(parsed, (int, float, str, tuple)):
                return None
            out.append(parsed)
        right = _ptr_int(evaluate(f"((std::_Rb_tree_node_base*){addr})->_M_right"))
        if right and right != header:
            node = right
            while True:
                left = _ptr_int(evaluate(f"((std::_Rb_tree_node_base*){hex(node)})->_M_left"))
                if not left or left == header:
                    break
                node = left
            continue
        parent = _ptr_int(evaluate(f"((std::_Rb_tree_node_base*){addr})->_M_parent"))
        while parent and parent != header:
            right_of = _ptr_int(evaluate(f"((std::_Rb_tree_node_base*){hex(parent)})->_M_right"))
            if right_of != node:
                break
            node = parent
            parent = _ptr_int(evaluate(f"((std::_Rb_tree_node_base*){hex(node)})->_M_parent"))
        node = parent or 0
    return kind, out


def _cxx_list(evaluate, name: str, type_text: str) -> list[Any] | None:
    """libstdc++ list from the sentinel's circular links. No inferior call.

    The header stores the size. Each node holds the element in ``_M_storage``,
    the same aligned buffer a red-black node uses.
    """
    args = _tmpl_args(type_text, "list")
    if not args:
        return None
    value_type = args[0]
    count = _eval_int(evaluate, f"({name})._M_impl._M_node._M_size")
    if count is None or count < 0 or count > 4096:
        return None
    if count == 0:
        return []
    sentinel = _ptr_int(evaluate(f"&({name})._M_impl._M_node"))
    node = _ptr_int(evaluate(f"({name})._M_impl._M_node._M_next"))
    if not sentinel or not node:
        return None
    out: list[Any] = []
    seen: set[int] = set()
    while node and node != sentinel and len(out) < _clip(count):
        if node in seen:
            return None
        seen.add(node)
        addr = hex(node)
        raw = evaluate(f"*({value_type}*)((std::_List_node<{value_type} >*){addr})->_M_storage._M_storage")
        parsed = parse_gdb_value(raw) if raw else None
        if not isinstance(parsed, (int, float, str)):
            return None
        out.append(parsed)
        node = _ptr_int(evaluate(f"((std::__detail::_List_node_base*){addr})->_M_next")) or 0
    if len(out) != _clip(count):
        return None
    return out


def _cxx_hash(evaluate, name: str, type_text: str) -> tuple[str, list[Any]] | None:
    """(kind, items) for a libstdc++ unordered_map or unordered_set.

    Elements are the chain that starts at ``_M_before_begin``, not a walk of
    the buckets. No hash or lookup call.
    """
    map_args = _tmpl_args(type_text, "unordered_map")
    set_args = _tmpl_args(type_text, "unordered_set")
    if map_args and len(map_args) >= 2:
        kind = "map"
        key = map_args[0] if "const" in map_args[0] else f"{map_args[0]} const"
        value_type = f"std::pair<{key}, {map_args[1]}{' ' if map_args[1].endswith('>') else ''}>"  # ``>>`` would parse as a shift
    elif set_args:
        kind = "set"
        value_type = set_args[0]
    else:
        return None
    count = _eval_int(evaluate, f"({name})._M_h._M_element_count")
    if count is None or count < 0 or count > 4096:
        return None
    if count == 0:
        return kind, []
    node = _ptr_int(evaluate(f"({name})._M_h._M_before_begin._M_nxt"))
    if not node:
        return None
    out: list[Any] = []
    seen: set[int] = set()
    while node and len(out) < _clip(count):
        if node in seen:
            return None
        seen.add(node)
        addr = hex(node)
        raw = None
        for cached in ("false", "true"):  # string keys keep their hash in the node
            raw = raw or evaluate(
                f"*({value_type}*)((std::__detail::_Hash_node<{value_type}, {cached}>*){addr})->_M_storage._M_storage"
            )
        parsed = parse_gdb_value(raw) if raw else None
        if kind == "map":
            cell = _cxx_cell(parsed)
            if not isinstance(cell, tuple):
                return None
            out.append(cell)
        else:
            parsed = _cxx_cell(parsed)
            if not isinstance(parsed, (int, float, str, tuple)):
                return None
            out.append(parsed)
        node = _ptr_int(evaluate(f"((std::__detail::_Hash_node_base*){addr})->_M_nxt")) or 0
    if len(out) != _clip(count):
        return None
    return kind, out


_STD_CONTAINER = re.compile(
    r"\s*type = (?:const )?std::(?:__cxx11::)?(?:vector|deque|list|map|set|multiset|unordered_map|unordered_set|"
    r"queue|stack|priority_queue|array|tuple|optional|bitset)<")


_STRING_TYPE = re.compile(r"(?:const )?std::(?:__cxx11::)?(?:basic_)?string\b[^*]*?(?:&|&&)?\s*$")


_PLAIN_VECTOR = re.compile(r"\s*type = (?:const )?std::vector<")


_ARRAY_OR_TUPLE = re.compile(r"\s*type = (?:const )?std::(?:array|tuple|optional|bitset)<")


_HEX_IN = re.compile(r"0x[0-9a-fA-F]+")


def _std_array(evaluate, expr: str, args: list[str]) -> tuple[list[Any], str] | None:
    """A std::array is the C array it holds."""
    size = re.match(r"\s*(\d+)", args[-1])
    if not size:
        return None
    if not int(size[1]):
        return [], "array"
    raw = evaluate(f"({expr})._M_elems") or ""
    wanted = _clip(int(size[1]))  # a longer array is cut, and the recording says so
    if raw.lstrip().startswith(_STRING_LITERAL):
        run = _read_run(evaluate, f"({expr})._M_elems", wanted)
        parsed = None if run is None else run[1]
    else:
        parsed = parse_gdb_value(raw)
    if not isinstance(parsed, list):
        return None
    items = [_cxx_cell(item) for item in parsed[:wanted]]
    if len(items) != wanted:
        return None
    if args[0].strip() == "bool":
        items = [{"true": True, "false": False}.get(item, item) if isinstance(item, str) else item for item in items]
    if any(not isinstance(item, (int, float, str)) for item in items):
        return None
    return items, "array"


def _std_tuple(evaluate, expr: str, args: list[str]) -> tuple[list[Any], str] | None:
    """A libstdc++ tuple stores element ``i`` in its ``_Head_base<i, ...>`` base."""
    items: list[Any] = []
    for i, declared in enumerate(args):
        element = declared.strip()
        printed = None
        for empty_base in ("false", "true"):
            base = f"std::_Head_base<{i}, {element}, {empty_base}>"
            # The cast moves to the right base; MI answers it with the address only.
            found = _HEX_IN.search(evaluate(f"({base} &) ({expr})") or "")
            if found:
                printed = evaluate(f"(({base} *) {found[0]})->_M_head_impl")
                break
        item = _cxx_cell(parse_gdb_value(printed)) if printed else None
        if element == "bool" and printed in {"true", "false"}:
            item = printed == "true"
        if not isinstance(item, (int, float, str)):
            return None
        items.append(item)
    return items, "tuple"


def _std_optional(evaluate, expr: str, element: str) -> tuple[list[Any], str] | None:
    """A libstdc++ optional: nothing, or one value."""
    engaged = evaluate(f"({expr})._M_payload._M_engaged")
    if engaged == "false":
        return [], "optional"
    if engaged != "true":
        return None
    printed = evaluate(f"({expr})._M_payload._M_payload._M_value") or ""
    item = printed == "true" if element.strip() == "bool" else _cxx_cell(parse_gdb_value(printed))
    return ([item], "optional") if isinstance(item, (int, float, str)) else None


def _std_bitset(evaluate, expr: str, size: str) -> tuple[list[Any], str] | None:
    """The bits of a libstdc++ bitset, index 0 first."""
    found = re.match(r"\s*(\d+)", size)
    if not found:
        return None
    count = int(found[1])
    if not count:
        return [], "bitset"
    words: list[int] = []
    width = _eval_int(evaluate, f"sizeof(({expr})._M_w)")
    if width is None:
        return None
    for i in range((_clip(count) + 31) // 32):
        word = _eval_int(evaluate, f"((unsigned int *) &({expr}))[{i}]") if i * 4 < max(width, 4) else None
        if word is None:
            return None
        words.append(word)
    return [(words[i // 32] >> (i % 32)) & 1 for i in range(_clip(count))], "bitset"


def _cxx_container(evaluate, name: str, type_text: str = "") -> tuple[list[Any], str] | None:
    """(items, storage) for a vector, deque, map, set, or an adapter's vector.

    ``adapter`` means the elements came from the wrapped container (``.c``).
    The caller decides queue, stack or priority_queue from the real type.
    """
    if _ARRAY_OR_TUPLE.match(type_text):
        args = _tmpl_args(type_text, "array")
        if args:
            return _std_array(evaluate, name, args)
        args = _tmpl_args(type_text, "optional")
        if args:
            return _std_optional(evaluate, name, args[0])
        args = _tmpl_args(type_text, "bitset")
        if args:
            return _std_bitset(evaluate, name, args[0])
        return _std_tuple(evaluate, name, _tmpl_args(type_text, "tuple") or [])
    if type_text.strip().rstrip("& ").endswith("]"):
        return None  # an array of containers is not one: ``list<int> [3]``
    if _PLAIN_VECTOR.match(type_text):
        # The debugger already named the layout; skip probing the others.
        seq = _cxx_vector(evaluate, name)
        return (seq, "vector") if seq is not None else None
    assoc = _cxx_assoc(evaluate, name, type_text)
    if assoc is not None:
        return assoc[1], assoc[0]
    hashed = _cxx_hash(evaluate, name, type_text)
    if hashed is not None:
        return hashed[1], hashed[0]
    if _tmpl_args(type_text, "unordered_map") or _tmpl_args(type_text, "unordered_set"):
        return None
    listed = _cxx_list(evaluate, name, type_text)
    if listed is not None:
        return listed, "list"
    if _tmpl_args(type_text, "list"):
        return None
    is_deque = _ptr_int(evaluate(f"({name})._M_impl._M_start._M_node")) is not None
    deq = _cxx_deque(evaluate, name) if is_deque else None
    if is_deque:
        return (deq, "deque") if deq is not None else None
    seq = _cxx_vector(evaluate, name)
    if seq is not None:
        return seq, "vector"
    for inner in (f"({name}).c", f"({name}).__c_"):
        if _ptr_int(evaluate(f"({inner})._M_impl._M_start._M_node")) is not None:  # a queue or stack
            seq = _cxx_deque(evaluate, inner)
            return (seq, "adapter") if seq is not None else None
        seq = _cxx_vector(evaluate, inner)
        if seq is not None:
            return seq, "adapter"
    return None


def _calls_refused(records: list[dict[str, Any]]) -> bool:
    """Whether the answer to ``-gdb-show may-call-functions`` says the setting is off."""
    for rec in records:
        if rec.get("kind") == "^" and rec.get("cls") == "done":
            return str((rec.get("results") or {}).get("value") or "").strip().lower() == "off"
    return False


# ``std::vector<int, std::allocator<int> >``: the commas of a library type's arguments are not the comma operator.
_TEMPLATE_ARGS = re.compile(r"(::[A-Za-z_]\w*)<[^<>()=+\-]*>")


_SIDE_EFFECT = re.compile(r"\+\+|--|(?<![=!<>])=(?!=)|\b(?!sizeof\b)[A-Za-z_]\w*\s*\(|,")


# What the debugger would store into the program: ``++``, ``--``, ``=`` and the
# compound assignments (but not ``==``, ``!=``, ``<=``, ``>=``).
_STORES = re.compile(r"\+\+|--|<<=|>>=|(?<![=!<>])=(?!=)")


# GDB convenience functions (``$_shell(...)``, ``$_strlen(...)``) run in the debugger, not in a read of memory.
_CONVENIENCE_CALL = re.compile(r"\$\w*\s*\(")


@lru_cache(maxsize=4096)  # asked about the same expressions at every stop
def stores_into_program(expr: str) -> bool:
    """Whether evaluating ``expr`` in the debugger would change the program's memory.

    Function calls are refused by ``may-call-functions off``; this is the other half:
    ``-data-evaluate-expression "i++"`` or ``"$x = 1"`` runs in the debugger itself.
    """
    return bool(_STORES.search(expr) or _CONVENIENCE_CALL.search(expr))


def reads_only(expr: str) -> bool:
    """Whether ``expr`` can only read: no increment, assignment, call or comma operator.

    Text taken from the program's own source goes to the debugger, which would run it
    inside the program, and again at every later stop.
    """
    while (plain := _TEMPLATE_ARGS.sub(r"\1", expr)) != expr:  # innermost arguments first
        expr = plain
    return not _SIDE_EFFECT.search(expr)


def _eval_int(evaluate, expr: str) -> int | None:
    if not reads_only(expr):
        return None
    raw = evaluate(expr)
    if raw is None:
        return None
    text = str(raw).strip().replace(",", " ")
    for tok in text.split():
        try:
            if tok.startswith("0x"):
                return int(tok, 16)
            return int(tok)
        except ValueError:
            continue
    return None
