"""Test helpers for IR v1 recordings: decode values and replay object state.

Used to check that the *reconstructed* state in a recording equals the real
final state of the program's objects (no fabricated or missing mutations).
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

SCHEMA = Path(__file__).resolve().parents[3] / "docs" / "architecture" / "ir-v1" / "avtrace-v1.schema.json"


def decode(v: dict, objs: dict[int, Any]) -> Any:
    t = v["t"]
    if t == "none":
        return None
    if t in ("bool", "str"):
        return v["v"]
    if t == "int":
        return v["v"] if "v" in v else int(v["s"])
    if t == "float":
        return v["v"] if "v" in v else float(v["s"])
    if t == "ref":
        return ("ref", v["oid"])
    return ("opaque", v.get("type"))


class Obj(dict):
    """A replayed user object: attribute name -> value, plus its type name."""

    def __init__(self, type_name: str, attrs: dict) -> None:
        super().__init__(attrs)
        self.type_name = type_name


def replay(events: list[dict]) -> dict[int, Any]:
    """oid -> python value (list/dict/set/Obj) with refs left as ('ref', oid)."""
    objs: dict[int, Any] = {}
    for e in events:
        k = e["k"]
        if k == "obj.new":
            s = e["snap"]
            if s["kind"] in ("list", "tuple"):
                objs[e["oid"]] = [decode(x, objs) for x in s["items"]]
            elif s["kind"] == "dict":
                objs[e["oid"]] = {_hk(decode(a, objs)): decode(b, objs) for a, b in s["entries"]}
            elif s["kind"] in ("set", "frozenset"):
                objs[e["oid"]] = {_hk(decode(x, objs)) for x in s["items"]}
            elif s["kind"] == "object":
                objs[e["oid"]] = Obj(e["type"]["name"], {a: decode(b, objs) for a, b in s["attrs"].items()})
        elif k == "checkpoint":
            for o in e["objects"]:
                s = o["snap"]
                if s["kind"] == "object":
                    objs[o["oid"]] = Obj(o["type"]["name"], {a: decode(b, objs) for a, b in s["attrs"].items()})
        elif k == "obj.mut":
            o = objs[e["oid"]]
            op = e["op"]
            if isinstance(o, Obj):
                name = e["path"][0]["v"]
                if op == "attr.set":
                    o[name] = decode(e["v"], objs)
                elif op == "attr.del":
                    del o[name]
            elif isinstance(o, list):
                i = e.get("path", [None])[0]
                if op == "set":
                    o[i] = decode(e["v"], objs)
                elif op in ("insert", "append"):
                    o.insert(i, decode(e["v"], objs))
                elif op in ("delete", "pop"):
                    del o[i]
                elif op == "swap":
                    i, j = e["path"][0], e["path"][1]
                    o[i], o[j] = o[j], o[i]
                elif op == "reorder":
                    o[:] = [o[j] for j in e["perm"]]
                elif op == "replace":
                    o[:] = [decode(x, objs) for x in e["snap"]["items"]]
            elif isinstance(o, dict):
                key = _hk(decode(e["path"][0], objs))
                if op == "set":
                    o[key] = decode(e["v"], objs)
                elif op == "delete":
                    del o[key]
            elif isinstance(o, set):
                if op == "insert":
                    o.add(_hk(decode(e["v"], objs)))
                elif op == "delete":
                    o.discard(_hk(decode(e["old"], objs)))
    return objs


def _hk(x):
    return x


def materialise(objs: dict[int, Any], oid: int, depth: int = 4) -> Any:
    o = objs[oid]

    def m(x, d):
        if isinstance(x, tuple) and len(x) == 2 and x[0] == "ref":
            return materialise(objs, x[1], d - 1) if d > 0 else x
        return x

    if isinstance(o, Obj):
        return ("obj", o.type_name, {k: m(v, depth) for k, v in o.items()})
    if isinstance(o, list):
        return [m(x, depth) for x in o]
    if isinstance(o, dict):
        return {k: m(v, depth) for k, v in o.items()}
    return set(o)


def validate_lines(events: list[dict]) -> list[str]:
    """Validate each event against the IR v1 line schema. Returns error strings."""
    import jsonschema  # type: ignore[import-untyped]  # dev/test dependency only; types-jsonschema is not one

    schema = json.loads(SCHEMA.read_text(encoding="utf-8"))
    validator = jsonschema.Draft202012Validator(schema)
    errs = []
    for e in events:
        line = json.loads(json.dumps(e))
        for err in validator.iter_errors(line):
            errs.append(f"seq {e.get('seq')} {e.get('k')}: {err.message[:200]}")
            break
    return errs
