"""Pointer-linked user structs (lists, trees, tries, ``this``) read from the debuggee.

Only memory reads: no inferior calls. Objects are reported in the same IR shape
as the Python and Java tracers (``obj.new`` then ``attr.set``).
"""
from __future__ import annotations

import re
from collections.abc import Callable
from typing import Any

MAX_NODES = 200  # objects expanded at one stop
MAX_ELEMENTS = 64  # elements of a pointer array field

_MEMBER = re.compile(r"^\s*(?P<type>[A-Za-z_][\w:<>, ]*?)\s*(?P<stars>\*{0,2})\s*(?P<name>[A-Za-z_]\w*)\s*(?P<array>\[\d+\])?;\s*$")
_HEAD = re.compile(r"type = (?:struct|class) [^\n{]*\{")
_ADDRESS = re.compile(r"0x[0-9a-fA-F]+")


def pointee(type_text: str) -> str | None:
    """``Node`` for ``Node *`` or ``Node * const``; None for anything else."""
    text = re.sub(r"\s*\bconst\b\s*", " ", type_text).strip()
    if not text.endswith("*") or text.endswith("**"):
        return None
    base = text[:-1].strip().removeprefix("struct ").removeprefix("class ")
    return None if not base or base.startswith(("std::", "__")) or "(" in base else base


def parse_members(ptype_text: str) -> list[tuple[str, str, int, bool]] | None:
    """(name, type, pointer depth, is array) for each data member of a class."""
    if not _HEAD.search(ptype_text):
        return None
    members: list[tuple[str, str, int, bool]] = []
    depth = 0
    for line in ptype_text.splitlines():
        if depth == 1 and "(" not in line and not line.strip().startswith(("static ", "typedef ", "using ")):
            hit = _MEMBER.match(line)
            if hit:
                members.append((hit["name"], hit["type"].strip(), len(hit["stars"]), bool(hit["array"])))
        depth += line.count("{") - line.count("}")
    return members or None


def split_fields(printed: str) -> dict[str, str]:
    """Top-level ``name = value`` pairs of a printed struct."""
    text = printed.strip()
    if not (text.startswith("{") and text.endswith("}")):
        return {}
    fields: dict[str, str] = {}
    depth, quoted, start, body = 0, "", 0, text[1:-1] + ","
    i = 0
    while i < len(body):
        ch = body[i]
        if quoted:
            if ch == "\\":
                i += 1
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
        i += 1
    return fields


def scalar(raw: str, type_name: str) -> dict[str, Any] | None:
    """An encoded scalar field, or None when the text is not a plain scalar."""
    if type_name == "bool" and raw in {"true", "false"}:
        return {"t": "bool", "v": raw == "true"}
    if type_name in {"char", "signed char", "unsigned char"}:
        hit = re.match(r"-?\d+ '(.*)'$", raw)
        return {"t": "str", "v": hit[1]} if hit else None
    if re.fullmatch(r"-?\d+", raw):
        return {"t": "int", "v": int(raw)}
    if re.fullmatch(r"-?\d+(\.\d+)?(e[+-]?\d+)?", raw):
        return {"t": "float", "v": float(raw)}
    return None


class ObjectGraph:
    def __init__(
        self,
        log: Any,
        evaluate: Callable[[str], str | None],
        describe: Callable[[str], str],
        container: Callable[[str, str], list[Any] | None],
        encode: Callable[[Any], dict[str, Any]],
        new_oid: Callable[[], int],
    ) -> None:
        self._log, self._evaluate, self._describe = log, evaluate, describe
        self._container, self._encode, self._new_oid = container, encode, new_oid
        self._members: dict[str, list[tuple[str, str, int, bool]] | None] = {}
        self._objects: dict[tuple[str, int], tuple[int, dict[str, Any]]] = {}
        self._bound: dict[tuple[int, str], dict[str, Any]] = {}
        self._capped = False
        self._containers: dict[tuple, tuple[int, dict[str, Any]]] = {}

    def members(self, type_name: str) -> list[tuple[str, str, int, bool]] | None:
        if type_name not in self._members:
            self._members[type_name] = parse_members(self._describe(type_name))
        return self._members[type_name]

    def _materialize(self, key: tuple, value: dict[str, Any], where: dict[str, Any]) -> dict[str, Any]:
        """Give a container member an id; ``encode`` returns it without one."""
        snap = value.get("snap")
        if snap is None:
            return value
        snap = {**snap, "items": [self._materialize((*key, i), v, where) for i, v in enumerate(snap["items"])]}
        known = self._containers.get(key)
        if known is None:
            oid = self._new_oid()
            self._log.add("obj.new", "reconstructed", {
                **where, "oid": oid, "gen": 1, "type": {"name": "list", "kind": "list"}, "snap": snap,
            })
        else:
            oid = known[0]
            if known[1] != snap:
                self._log.add("obj.mut", "reconstructed", {**where, "oid": oid, "op": "replace", "snap": snap})
        self._containers[key] = (oid, snap)
        return {"t": "ref", "oid": oid}

    def snapshot(self, fr: int, roots: list[tuple[str, str, str]], loc: dict[str, int]) -> None:
        """Report the objects reachable from ``roots`` (name, type, address)."""
        queue: list[tuple[str, int]] = []
        seen: set[tuple[str, int]] = set()
        where = {"lane": 0, "fr": fr, "loc": loc}

        def ref(type_name: str, raw: str) -> dict[str, Any]:
            hit = _ADDRESS.match(raw.strip().removeprefix("(" + type_name + " *) "))
            address = int(hit[0], 16) if hit else 0
            if not address:
                return {"t": "none"}
            key = (type_name, address)
            if key not in self._objects:
                if len(self._objects) >= MAX_NODES * 10 or len(queue) >= MAX_NODES:
                    return self._opaque(type_name, where)
                if self._evaluate(f"*(({type_name} *) {address:#x})") is None:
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
            if key not in seen:
                seen.add(key)
                queue.append(key)
            return {"t": "ref", "oid": self._objects[key][0]}

        for name, type_text, raw in roots:
            base = pointee(type_text)
            if base is None or self.members(base) is None:
                continue
            value = ref(base, raw)
            if self._bound.get((fr, name)) != value:
                self._bound[(fr, name)] = value
                self._log.add("var.set", "observed", {**where, "scope": "local", "name": name, "v": value})

        index = 0
        while index < len(queue) and index < MAX_NODES:
            type_name, address = queue[index]
            index += 1
            expr = f"(({type_name} *) {address:#x})"
            printed = split_fields(self._evaluate(f"*{expr}") or "")
            oid, known = self._objects[(type_name, address)]
            for name, member_type, stars, is_array in self.members(type_name) or []:
                raw = printed.get(name)
                if raw is None:
                    continue
                base = member_type.removeprefix("struct ").removeprefix("class ")
                if stars == 1 and not base.startswith("std::") and self.members(base) is not None:
                    if is_array:
                        parts = _ADDRESS.findall(raw)[:MAX_ELEMENTS]
                        value = {"t": "list", "items": [ref(base, p) for p in parts], "len": len(parts)}
                    else:
                        value = ref(base, raw)
                elif stars == 0 and base.startswith("std::"):
                    items = self._container(f"{expr}->{name}", f"type = {base}")
                    if items is None:
                        continue
                    value = self._materialize((oid, name), self._encode(items), where)
                elif stars == 0:
                    value = scalar(raw, base)
                    if value is None:
                        continue
                else:
                    continue
                old = known.get(name)
                if old == value:
                    continue
                known[name] = value
                self._log.add("obj.mut", "reconstructed", {
                    **where, "oid": oid, "op": "attr.set", "path": [{"t": "str", "v": name}], "v": value,
                    **({"old": old} if old is not None else {}),
                })

    def _opaque(self, type_name: str, where: dict[str, Any]) -> dict[str, Any]:
        if not self._capped:
            self._capped = True
            self._log.add("gap", "observed", {
                "lane": 0, "reason": "unsupported", "scope": "objects",
                "detail": "some objects were not expanded (limit reached)",
            })
        return {"t": "opaque", "type": type_name}
