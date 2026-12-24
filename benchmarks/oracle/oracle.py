"""Check recordings against ground truth the program prints while it runs.

    python benchmarks/oracle/oracle.py [py cpp java] [--only NAME] [--keep DIR]
        [--results FILE] [--matrix FILE]

``--results`` merges this run's verdicts into FILE, so the languages can run one
at a time; ``--matrix`` then writes the category x language table from them.

``benchmarks/unseen`` compares end results. This compares the history: a trace
with the right answer and a wrong intermediate value fails here. Programs write
to stderr, one fact per line:

    #c fn a,b     entry of fn with these integer arguments
    #r fn v       return of fn
    #s name 1,2   contents of the container ``name`` after a write
    #alias a b    the two names are bound to one object
    #walk name 3,2,1   following ``next`` from ``name``, at the end
    #t name 5,3,#,#,8,#,#   preorder of ``left``/``right`` from ``name``, at the end
    #m name a=1,b=2   entries of the map ``name`` after a write, sorted by key
    #q name 1,4   contents of ``name`` as a bag (a priority queue's order is its own)
    #v name abc   the string ``name`` after a write
    #f name.field 3   integer field of the object ``name`` after a write

``#c``/``#r`` must match the trace's frames in order. The trace's successive
contents of ``name`` must equal the logged ones (repeats collapsed). Programs
write at most one element per source line, so a per-line recording can match.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import sys
import tempfile
from pathlib import Path
from typing import Any, Callable

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "unseen"))
import run as bench  # noqa: E402

FILES = {"py": ("programs.py.txt", "main.py"), "cpp": ("programs.cpp.txt", "main.cpp"), "java": ("programs.java.txt", "Main.java")}

# The categories of studio/e2e/categories.spec.ts, and the programs that give each its truth.
CATEGORIES = {
    "arrays": ["prefix"], "sorting": ["insertion"], "two_pointers": ["flip"], "sliding_window": ["window"],
    "recursion": ["calls", "segtree"], "backtracking": ["permute"], "linked_list": ["reverse"], "trees": ["bst"],
    "heaps": ["heap"], "graphs": ["dsu", "dijkstra"], "dp": ["coins", "tsp"], "hashmap": ["frequency"],
    "strings": ["rle", "kmp"], "classes": ["account"], "multi": ["inventory"], "stdin": ["dsu", "kmp", "coins"],
}
# Not a category: a structure with no shape the engine knows, which must still be traced truthfully.
UNRECOGNISED = "gears"


def programs(lang: str):
    text = (HERE / FILES[lang][0]).read_text(encoding="utf-8")
    prelude, *blocks = re.split(r"^=== ", text, flags=re.M)
    for block in blocks:
        head, _, body = block.partition("\n")
        source, _, stdin = body.partition("--- input\n")
        yield head.strip(), prelude + source, stdin


def uncovered() -> list[str]:
    """Category/language cells, and unrecognised-structure programs, with no oracle program."""
    missing = []
    for lang in FILES:
        have = {name for name, _, _ in programs(lang)}
        missing += [f"{cat}/{lang}" for cat, names in CATEGORIES.items() if not have & set(names)]
        missing += [] if UNRECOGNISED in have else [f"{UNRECOGNISED}/{lang}"]
    return missing


def scalar(v: dict):
    value: Any = v.get("v")
    if v.get("t") == "bool":
        return int(value)
    return int(value) if v.get("t") == "int" else None


class Replay:
    """Object contents and name bindings, rebuilt from the events alone."""

    def __init__(self) -> None:
        # looked up by what a name is bound to, which may be nothing
        self.items: dict[int | None, list] = {}
        self.attrs: dict[int | None, dict] = {}
        self.bound: dict[str, int] = {}
        self.maps: dict[int | None, dict] = {}
        self.text: dict[str, str] = {}

    def apply(self, e: dict) -> None:
        k = e["k"]
        if k == "obj.new":
            snap = e["snap"]
            if "items" in snap:
                self.items[e["oid"]] = list(snap["items"])
            self.attrs[e["oid"]] = dict(snap.get("attrs", {}))
            if snap["kind"] == "dict":
                self.maps[e["oid"]] = self._entries(snap)
        elif k == "var.set":
            self._bind(e["name"], e["v"])
        elif k == "frame.enter":
            for a in e.get("args", []):
                self._bind(a["name"], a["v"])
        elif k == "obj.mut":
            self._mutate(e)

    def _bind(self, name: str, v: dict) -> None:
        if v.get("t") == "ref":
            self.bound[name] = v["oid"]
        elif v.get("t") == "str":
            self.text[name] = v["v"]

    @staticmethod
    def _entries(snap: dict) -> dict:
        return {k.get("v"): v for k, v in snap.get("entries", [])}

    def _mutate(self, e: dict) -> None:
        oid, op, path = e["oid"], e["op"], e.get("path") or []
        if oid in self.maps:
            entries = self.maps[oid]
            key = path[0].get("v") if path and isinstance(path[0], dict) else (path[0] if path else None)
            if op == "set":
                entries[key] = e["v"]
            elif op in {"delete", "pop"}:
                entries.pop(key, None)
            elif op == "clear":
                entries.clear()
            elif op == "replace":
                self.maps[oid] = self._entries(e["snap"])
            return
        if op == "attr.set" or (path and isinstance(path[0], dict) and path[0].get("t") == "str" and oid not in self.items):
            self.attrs.setdefault(oid, {})[path[0]["v"] if isinstance(path[0], dict) else path[0]] = e["v"]
            return
        items = self.items.get(oid)
        if items is None:
            return
        i = path[0] if path and isinstance(path[0], int) else None
        if op == "set" and i is not None:
            items[i:i + 1] = [e["v"]]
        elif op == "append":
            items.append(e["v"])
        elif op == "insert":
            items.insert(len(items) if i is None else i, e["v"])
        elif op in {"delete", "pop"} and items:
            del items[-1 if i is None else i]
        elif op == "extend":
            items.extend(e.get("v", {}).get("items", []))
        elif op == "clear":
            items.clear()
        elif op == "swap":
            a, b = path
            items[a], items[b] = items[b], items[a]
        elif op == "reorder" and "perm" in e:
            items[:] = [items[j] for j in e["perm"]]
        elif op == "replace":
            items[:] = e["snap"].get("items", [])

    def contents(self, name: str):
        items = self.items.get(self.bound.get(name))
        if items is None:
            return None
        got = [scalar(v) for v in items]
        return None if any(x is None for x in got) else got

    def walk(self, name: str) -> list:
        oid, out, seen = self.bound.get(name), [], set()
        while oid is not None and oid not in seen:
            seen.add(oid)
            attrs = self.attrs.get(oid, {})
            out.append(scalar(attrs.get("val", {})))
            oid = attrs.get("next", {}).get("oid")
        return out

    def entries(self, name: str):
        found = self.maps.get(self.bound.get(name))
        if found is None:
            return None
        got = {str(k): scalar(v) for k, v in found.items()}
        return None if any(x is None for x in got.values()) else dict(sorted(got.items()))

    def field(self, dotted: str):
        obj, _, attr = dotted.partition(".")
        return scalar(self.attrs.get(self.bound.get(obj), {}).get(attr, {}))

    def preorder(self, name: str) -> list:
        out, seen = [], set()

        def visit(oid):
            if oid is None or oid in seen:
                out.append("#" if oid is None else "cycle")
                return
            seen.add(oid)
            attrs = self.attrs.get(oid, {})
            out.append(str(scalar(attrs.get("val", {}))))
            visit(attrs.get("left", {}).get("oid"))
            visit(attrs.get("right", {}).get("oid"))

        visit(self.bound.get(name))
        return out


def collapse(states: list) -> list:
    return [s for i, s in enumerate(states) if not i or s != states[i - 1]]


def ints(text: str) -> list[int]:
    return [int(x) for x in text.split(",") if x.strip()]


def first_difference(want: list, got: list) -> str:
    for i, (a, b) in enumerate(zip(want, got)):
        if a != b:
            return f"#{i}: expected {a}, traced {b}"
    return f"{len(want)} expected, {len(got)} traced; extra {(want[len(got):] or got[len(want):])[:2]}"


def pairs(text: str) -> dict:
    return dict(sorted((k, int(v)) for k, _, v in (x.partition("=") for x in text.split(",") if x)))


# tag -> (parse the logged value, read it from a replay, is this a not-yet-written default)
HISTORIES: dict[str, tuple[Callable[..., Any], Callable[..., Any], Callable[..., Any]]] = {
    "#s": (ints, Replay.contents, lambda got: len(set(got)) <= 1),
    "#q": (lambda s: sorted(ints(s)), lambda r, n: None if r.contents(n) is None else sorted(r.contents(n)),
           lambda got: len(set(got)) <= 1),
    "#m": (pairs, Replay.entries, lambda got: not got),
    "#v": (str, lambda r, n: r.text.get(n), lambda got: not got),
    "#f": (int, Replay.field, lambda got: got == 0),
}
FINAL = {
    "#walk": (ints, Replay.walk),
    "#t": (lambda s: s.split(","), Replay.preorder),
}


def compare(events: list[dict], stderr: str) -> list[str]:
    calls: dict[str, list] = {}
    returns: dict[str, list] = {}
    states: dict[tuple, list] = {}
    aliases, finals, fail = [], {}, []
    for line in stderr.splitlines():
        if not line.startswith("#"):
            continue
        tag, _, rest = line.partition(" ")
        name, _, value = rest.partition(" ")
        if tag == "#c":
            calls.setdefault(name, []).append(ints(value))
        elif tag == "#r":
            returns.setdefault(name, []).append(int(value))
        elif tag == "#alias":
            aliases.append((name, value.strip()))
        elif tag in HISTORIES:
            states.setdefault((tag, name), []).append(HISTORIES[tag][0](value))
        elif tag in FINAL:
            finals[tag, name] = FINAL[tag][0](value)
        else:
            fail.append(f"unknown tag {tag}")

    replay = Replay()
    seen_states: dict[tuple, list] = {key: [] for key in states}
    shared = set()
    frames: dict[int, str] = {}
    traced_calls: dict[str, list] = {}
    traced_returns: dict[str, list] = {}
    changed_at = {"var.set", "obj.new", "obj.mut", "frame.enter"}
    for e, after in zip(events, events[1:] + [{}]):
        replay.apply(e)
        # One library call (a fill) is several writes to one object with nothing
        # between them; only the state after the last is one the program showed.
        mid_write = e["k"] == "obj.mut" and after.get("k") == "obj.mut" and after.get("oid") == e["oid"]
        if e["k"] == "frame.enter":
            fn = frames[e["fr"]] = e["fn"]["name"]
            traced_calls.setdefault(fn, []).append([scalar(a["v"]) for a in e.get("args", []) if scalar(a["v"]) is not None])
        elif e["k"] == "frame.exit" and e["fr"] in frames and "v" in e:
            traced_returns.setdefault(frames[e["fr"]], []).append(scalar(e["v"]))
        if e["k"] in changed_at and not mid_write:
            for tag, name in states:
                now = HISTORIES[tag][1](replay, name)
                if now is not None:
                    seen_states[tag, name].append(now)
            for a, b in aliases:
                if replay.bound.get(a) is not None and replay.bound.get(a) == replay.bound.get(b):
                    shared.add((a, b))

    for name, want in calls.items():
        got = traced_calls.get(name, [])
        if got != want:
            fail.append(f"calls of {name}: {first_difference(want, got)}")
    for name, want in returns.items():
        got = traced_returns.get(name, [])
        if got != want:
            fail.append(f"returns of {name}: {first_difference(want, got)}")
    for (tag, name), want in states.items():
        want, got = collapse(want), collapse(seen_states[tag, name])
        # A value may be seen empty or default-filled before its first logged write.
        while got and want and got[0] != want[0] and HISTORIES[tag][2](got[0]):
            got = got[1:]
        if got != want:
            fail.append(f"states of {name}: {first_difference(want, got)}")
    fail += [f"{a} and {b} are separate objects" for a, b in aliases if (a, b) not in shared]
    for (tag, name), want in finals.items():
        got = FINAL[tag][1](replay, name)
        if got != want:
            fail.append(f"{tag} {name}: expected {want}, traced {got}")
    return fail


def check(lang: str, name: str, source: str, stdin: str, env: dict, keep: Path | None) -> list[str]:
    with tempfile.TemporaryDirectory(prefix="av-oracle-", ignore_cleanup_errors=True) as tmp:
        work = Path(tmp)
        file = FILES[lang][1]
        (work / file).write_text(source, encoding="utf-8", newline="\n")
        code, out, err, _ = bench.native(lang, work, file, stdin)
        if code != 0:
            return [f"native exit {code}: {err.decode(errors='replace')[-200:]}"]
        tcode, tout, terr, _ = bench.run(
            [sys.executable, "-m", "algoverse", "run", "--no-open", "--save", "t.avtrace", file], work, stdin, 280, env)
        if tcode is None:
            return ["timeout"]
        trace = work / "t.avtrace"
        if not trace.is_file():
            return ["no trace: " + terr.decode(errors="replace")[-300:]]
        if keep:
            shutil.copy(trace, keep / f"{lang}_{name}.avtrace")
        events = [json.loads(line) for line in trace.read_text(encoding="utf-8").splitlines()]
        fail = []
        mine = b"".join(x for x in terr.splitlines(True) if not x.startswith(b"algoverse"))
        if (tcode, tout, mine) != (code, out, err):
            # Say which stream drifted so CI flakes are diagnosable without
            # weakening the equality check.
            parts = []
            if tcode != code:
                parts.append(f"exit {tcode!r} vs native {code!r}")
            if tout != out:
                parts.append(f"stdout {tout!r} vs native {out!r}")
            if mine != err:
                parts.append(f"stderr {mine!r} vs native {err!r}")
            fail.append("program behaviour differs: " + "; ".join(parts))
        fail += [f"schema: {json.dumps(x)[:160]}" for x in events if not bench.SCHEMA.is_valid(x)][:1]
        broken = bench.invariants(events)
        if broken:
            fail.append(broken[:200])
        if not events[-1].get("complete"):
            fail.append("incomplete")
        return fail + compare(events, err.decode())


def matrix(results: dict[str, list[str]]) -> str:
    """Category x language table. A program that was not run is never shown as passing."""
    def cell(lang: str, names: list[str]) -> str:
        parts = []
        for name in names:
            fail = results.get(f"{lang}/{name}")
            parts.append(f"{name}: {'not run' if fail is None else 'FAIL' if fail else 'ok'}")
        return ", ".join(parts)

    rows = [*CATEGORIES.items(), ("unrecognised structure", [UNRECOGNISED])]
    lines = ["# Trace truth: category x language", "",
             "Generated by `python benchmarks/oracle/oracle.py --results FILE --matrix FILE`. Do not edit.",
             "Each program logs its own history while it runs; the recording must reproduce it.", "",
             "| Category | " + " | ".join(FILES) + " |", "|---" * (len(FILES) + 1) + "|"]
    lines += ["| " + " | ".join([category, *(cell(lang, names) for lang in FILES)]) + " |" for category, names in rows]
    return "\n".join(lines) + "\n"


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("langs", nargs="*", default=["py", "cpp", "java"])
    ap.add_argument("--only")
    ap.add_argument("--keep", type=Path, help="copy each recording into this directory")
    ap.add_argument("--results", type=Path, help="merge verdicts into this JSON file")
    ap.add_argument("--matrix", type=Path, help="write the category x language table here (needs --results)")
    args = ap.parse_args()
    if args.matrix and not args.results:
        ap.error("--matrix needs --results")
    results = json.loads(args.results.read_text(encoding="utf-8")) if args.results and args.results.is_file() else {}
    env = {**os.environ, "ALGOVERSE_OPEN": "0", "PYTHONPATH": str(bench.SDK)}
    if args.keep:
        args.keep.mkdir(parents=True, exist_ok=True)
    failed = total = 0
    for lang in args.langs:
        for name, source, stdin in programs(lang):
            if args.only and args.only != name:
                continue
            total += 1
            fail = check(lang, name, source, stdin, env, args.keep)
            failed += bool(fail)
            results[f"{lang}/{name}"] = fail
            print(f"{lang:5} {name:14} {'ok' if not fail else '; '.join(fail)[:420]}", flush=True)
    print(f"{total - failed}/{total} match ground truth")
    if args.results:
        args.results.write_text(json.dumps(results, indent=1), encoding="utf-8")
    if args.matrix:
        args.matrix.write_text(matrix(results), encoding="utf-8", newline="\n")
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
