#!/usr/bin/env python3
"""Generate avtrace-v1.schema.json (IR v1.0 line schema). Run from this directory:  python gen_schema.py"""
import json
D = {}
def ref(n): return {"$ref": f"#/$defs/{n}"}
D["Provenance"] = {"enum": ["observed", "reconstructed", "inferred", "annotated"]}
D["ProducerProvenance"] = {"enum": ["observed", "reconstructed", "annotated"],
    "description": "Producers never emit 'inferred' (spec section 4)."}
D["Loc"] = {"type": "object", "required": ["f", "l"], "properties": {
    "f": {"type": "integer", "minimum": 1}, "l": {"type": "integer", "minimum": 1},
    "c": {"type": "integer", "minimum": 0}, "el": {"type": "integer", "minimum": 1},
    "ec": {"type": "integer", "minimum": 0}}}
D["Value"] = {"oneOf": [
    {"type": "object", "required": ["t"], "properties": {"t": {"const": "none"}}},
    {"type": "object", "required": ["t", "v"], "properties": {"t": {"const": "bool"}, "v": {"type": "boolean"}}},
    {"type": "object", "required": ["t"], "properties": {"t": {"const": "int"}, "v": {"type": "integer"}, "s": {"type": "string", "pattern": "^-?[0-9]+$"}},
     "oneOf": [{"required": ["v"]}, {"required": ["s"]}]},
    {"type": "object", "required": ["t"], "properties": {"t": {"const": "float"}, "v": {"type": "number"}, "s": {"enum": ["nan", "inf", "-inf"]}},
     "oneOf": [{"required": ["v"]}, {"required": ["s"]}]},
    {"type": "object", "required": ["t", "v"], "properties": {"t": {"const": "str"}, "v": {"type": "string"}, "len": {"type": "integer", "minimum": 0}, "trunc": {"type": "boolean"}}},
    {"type": "object", "required": ["t", "b64"], "properties": {"t": {"const": "bytes"}, "b64": {"type": "string"}, "len": {"type": "integer", "minimum": 0}, "trunc": {"type": "boolean"}}},
    {"type": "object", "required": ["t", "oid"], "properties": {"t": {"const": "ref"}, "oid": {"type": "integer", "minimum": 1}}},
    {"type": "object", "required": ["t", "type"], "properties": {"t": {"const": "opaque"}, "type": {"type": "string"}, "oid": {"type": "integer", "minimum": 1}}},
    {"type": "object", "required": ["t"], "properties": {"t": {"const": "redacted"}}}]}
D["TypeRef"] = {"type": "object", "required": ["name", "kind"], "properties": {
    "name": {"type": "string"}, "module": {"type": "string"},
    "kind": {"enum": ["list", "tuple", "dict", "set", "frozenset", "str", "bytes", "object", "opaque"]}}}
D["Snapshot"] = {"type": "object", "required": ["kind", "len"], "properties": {
    "kind": {"enum": ["list", "tuple", "dict", "set", "frozenset", "object", "opaque"]},
    "items": {"type": "array", "items": ref("Value")},
    "entries": {"type": "array", "items": {"type": "array", "prefixItems": [ref("Value"), ref("Value")], "minItems": 2, "maxItems": 2}},
    "attrs": {"type": "object", "additionalProperties": ref("Value")},
    "len": {"type": "integer", "minimum": 0}, "trunc": {"type": "boolean"}, "unordered": {"type": "boolean"}}}
D["FnRef"] = {"type": "object", "required": ["name"], "properties": {
    "name": {"type": "string"}, "qualname": {"type": "string"},
    "fid": {"type": "integer", "minimum": 1}, "line": {"type": "integer", "minimum": 1},
    "implicit": {"type": "boolean", "description": "compiler-made scope (comprehension, generator expression, module body); optional, additive in IR v1"}}}
D["NamedValue"] = {"type": "object", "required": ["name", "v"], "properties": {
    "name": {"type": "string"}, "v": ref("Value"),
    "receiver": {"type": "boolean", "description": "instance receiver (bound method). Optional, additive in IR v1. Consumers use this flag, not the parameter name."}}}
D["ExcRef"] = {"type": "object", "required": ["type"], "properties": {
    "type": {"type": "string"}, "module": {"type": "string"}, "oid": {"type": "integer", "minimum": 1},
    "args": {"type": "array", "items": ref("Value")}}}
D["Path"] = {"type": "array", "items": {"oneOf": [{"type": "integer"}, ref("Value")]}}

env_common = {"seq": {"type": "integer", "minimum": 0}, "t": {"type": "integer", "minimum": 0},
              "p": ref("Provenance"), "lane": {"type": "integer", "minimum": 0},
              "fr": {"type": "integer", "minimum": 1}, "loc": ref("Loc"), "x": {"type": "object"}}

def kind(name, required=(), props=None, p=None, needs_t=True):
    props = dict(props or {})
    r = ["seq", "k"] + (["t", "p"] if needs_t else []) + list(required)
    s = {"type": "object", "required": r, "properties": {"k": {"const": name}, **props}}
    s["properties"]["p"] = p if p is not None else ref("ProducerProvenance")
    return s

K = {}
K["Session"] = kind("session", ["schema", "version", "session", "created", "producer", "clock"], {
    "seq": {"const": 0}, "schema": {"const": "algoverse.ir"},
    "version": {"type": "string", "pattern": "^1\\.[0-9]+$"},
    "session": {"type": "string", "format": "uuid"},
    "created": {"type": "string", "format": "date-time"},
    "producer": {"type": "object", "required": ["lang", "runtime", "adapter", "adapter_version", "backend"], "properties": {
        "lang": {"type": "string"}, "runtime": {"type": "string"}, "adapter": {"type": "string"},
        "adapter_version": {"type": "string"}, "backend": {"type": "string"},
        "capabilities": {"type": "array", "items": {"type": "string"}}}},
    "clock": {"type": "object", "required": ["unit", "kind"], "properties": {"unit": {"const": "ns"}, "kind": {"const": "monotonic"}}},
    "requires": {"type": "array", "items": {"type": "string"}},
    "options": {"type": "object"}, "limits": {"type": "object"}, "entry": {"type": "string"}}, needs_t=False)
K["Source"] = kind("source", ["fid", "path", "sha256", "lang"], {
    "fid": {"type": "integer", "minimum": 1}, "path": {"type": "string"},
    "sha256": {"type": "string", "pattern": "^[0-9a-f]{64}$"}, "lang": {"type": "string"}, "text": {"type": "string"}},
    p=ref("ProducerProvenance"))
K["SessionEnd"] = kind("session.end", ["outcome", "complete", "events", "dropped"], {
    "outcome": {"enum": ["return", "exception", "timeout", "cancelled", "tracer_error", "detached"]},
    "complete": {"type": "boolean"}, "events": {"type": "integer", "minimum": 0}, "dropped": {"type": "integer", "minimum": 0}},
    p=ref("ProducerProvenance"))
K["LaneStart"] = kind("lane.start", ["lane", "kind", "name"], {"kind": {"enum": ["main", "thread", "task"]}, "name": {"type": "string"}, "native": {}})
K["LaneEnd"] = kind("lane.end", ["lane"])
K["FrameEnter"] = kind("frame.enter", ["fr", "fn", "lane"], {"parent": {"type": "integer", "minimum": 1}, "fn": ref("FnRef"), "args": {"type": "array", "items": ref("NamedValue")}})
K["FrameExit"] = kind("frame.exit", ["fr", "how"], {"how": {"enum": ["return", "unwind", "yield"]}, "v": ref("Value")})
K["FrameResume"] = kind("frame.resume", ["fr", "how"], {"how": {"enum": ["next", "send", "throw"]}})
K["Line"] = kind("line", ["fr", "loc"])
K["Branch"] = kind("branch", ["fr", "loc", "dir"], {"dir": {"enum": ["taken", "not_taken", "left", "right"]}})
K["VarSet"] = kind("var.set", ["scope", "name", "v"], {"scope": {"enum": ["local", "global", "nonlocal", "cell"]}, "name": {"type": "string"}, "v": ref("Value")})
K["VarDel"] = kind("var.del", ["scope", "name"], {"scope": {"enum": ["local", "global", "nonlocal", "cell"]}, "name": {"type": "string"}})
K["ObjNew"] = kind("obj.new", ["oid", "gen", "type", "snap"], {"oid": {"type": "integer", "minimum": 1}, "gen": {"type": "integer", "minimum": 1}, "type": ref("TypeRef"), "snap": ref("Snapshot")})
K["ObjMut"] = kind("obj.mut", ["oid", "op"], {"oid": {"type": "integer", "minimum": 1},
    "op": {"enum": ["set", "insert", "delete", "append", "extend", "pop", "clear", "reorder", "swap", "attr.set", "attr.del", "replace"]},
    "path": ref("Path"), "v": ref("Value"), "old": ref("Value"), "n": {"type": "integer", "minimum": 0},
    "perm": {"type": "array", "items": {"type": "integer", "minimum": 0}}, "snap": ref("Snapshot")})
K["ObjFree"] = kind("obj.free", ["oid", "gen"], {"oid": {"type": "integer", "minimum": 1}, "gen": {"type": "integer", "minimum": 1}})
K["CallNative"] = kind("call.native", ["fr", "fn", "args"], {"fn": {"type": "string"}, "self": ref("Value"), "args": {"type": "array", "items": ref("Value")}, "v": ref("Value")})
K["Compare"] = kind("compare", ["fr", "loc", "op", "l", "r", "result"], {
    "op": {"enum": ["<", "<=", ">", ">=", "==", "!=", "is", "is not", "in", "not in"]},
    "l": ref("Value"), "r": ref("Value"), "result": {"type": "boolean"}}, p={"const": "observed"})
for nm, k in (("ExcRaise", "exc.raise"), ("ExcHandled", "exc.handled"), ("ExcReraise", "exc.reraise")):
    K[nm] = kind(k, ["fr", "exc"], {"exc": ref("ExcRef")})
K["Annotate"] = kind("annotate", ["label"], {"label": {"type": "string"}, "targets": {"type": "array"}, "data": {}}, p={"const": "annotated"})
K["Checkpoint"] = kind("checkpoint", ["objects", "lanes"], {
    "objects": {"type": "array", "items": {"type": "object", "required": ["oid", "gen", "type", "snap"], "properties": {
        "oid": {"type": "integer", "minimum": 1}, "gen": {"type": "integer", "minimum": 1}, "type": ref("TypeRef"), "snap": ref("Snapshot")}}},
    "lanes": {"type": "array", "items": {"type": "object", "required": ["lane", "frames"], "properties": {
        "lane": {"type": "integer", "minimum": 0},
        "frames": {"type": "array", "items": {"type": "object", "required": ["fr", "fn", "locals"], "properties": {
            "fr": {"type": "integer", "minimum": 1}, "fn": ref("FnRef"), "locals": {"type": "array", "items": ref("NamedValue")}}}}}}},
    "globals": {"type": "array", "items": ref("NamedValue")}}, p=ref("ProducerProvenance"))
K["Gap"] = kind("gap", ["reason", "scope"], {
    "reason": {"enum": ["max_events", "max_bytes", "backpressure", "tracer_error", "unsupported", "timeout", "redacted", "detached"]},
    "scope": {"enum": ["events", "values", "objects", "lanes"]},
    "from_seq": {"type": "integer", "minimum": 0}, "dropped_events": {"type": "integer", "minimum": 0}, "detail": {"type": "string"}},
    p=ref("ProducerProvenance"))
K["Diag"] = kind("diag", ["level", "code", "message"], {
    "level": {"enum": ["info", "warning", "error"]},
    "code": {"type": "string", "description": "stable machine code, snake_case, e.g. limit_max_events"},
    "message": {"type": "string", "description": "one human sentence, no stack traces"},
    "component": {"enum": ["trace", "adapter", "hub", "semantics", "motion", "studio", "cli", "core"],
                  "description": "product module that raised it (ADR-0015)"},
    "hint": {"type": "string", "description": "actionable next step for the user"},
    "loc": ref("Loc"), "fr": {"type": "integer", "minimum": 1},
    "exc": ref("ExcRef"),
    "data": {"type": "object", "description": "structured, language-agnostic details"}})
K["Extension"] = {"type": "object", "required": ["seq", "k", "t", "p"], "properties": {"k": {"type": "string", "pattern": "^x-"}}}
D.update(K)
schema = {
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://algoverse.dev/schemas/avtrace-v1.0.json",
  "title": "Algoverse Execution IR v1.0 - one NDJSON line",
  "description": "Validates ONE line of an .avtrace stream as written by a v1.0 producer. Readers must be more lenient (spec section 11: ignore unknown kinds/fields). DRAFT - not implemented yet.",
  "type": "object",
  "required": ["seq", "k"],
  "properties": env_common | {"k": {"type": "string", "minLength": 1}},
  "oneOf": [ref(n) for n in K],
  "$defs": D,
}
json.dump(schema, open("avtrace-v1.schema.json", "w"), indent=2)
print(len(K), "kinds")
