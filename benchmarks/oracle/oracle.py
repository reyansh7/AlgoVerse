"""Check recordings against ground truth the program prints while it runs.

    python benchmarks/oracle/oracle.py [py cpp java] [--only NAME] [--keep DIR]

``benchmarks/unseen`` compares end results. This compares the history: a trace
with the right answer and a wrong intermediate value fails here. Programs write
to stderr, one fact per line:

    #c fn a,b     entry of fn with these integer arguments
    #r fn v       return of fn
    #s name 1,2   contents of the container ``name`` after a write
    #alias a b    the two names are bound to one object
    #walk name 3,2,1   following ``next`` from ``name``, at the end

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

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "unseen"))
import run as bench  # noqa: E402

FILES = {"py": ("programs.py.txt", "main.py"), "cpp": ("programs.cpp.txt", "main.cpp"), "java": ("programs.java.txt", "Main.java")}


def programs(lang: str):
    text = (HERE / FILES[lang][0]).read_text(encoding="utf-8")
    prelude, *blocks = re.split(r"^=== ", text, flags=re.M)
    for block in blocks:
        head, _, body = block.partition("\n")
        source, _, stdin = body.partition("--- input\n")
        yield head.strip(), prelude + source, stdin


def scalar(v: dict):
    value = v.get("v")
    if v.get("t") == "bool":
        return int(value)
    return int(value) if v.get("t") == "int" else None


class Replay:
    """Object contents and name bindings, rebuilt from the events alone."""

    def __init__(self) -> None:
        self.items: dict[int, list] = {}
        self.attrs: dict[int, dict] = {}
        self.bound: dict[str, int] = {}

    def apply(self, e: dict) -> None:
        k = e["k"]
        if k == "obj.new":
            snap = e["snap"]
            if "items" in snap:
                self.items[e["oid"]] = list(snap["items"])
            self.attrs[e["oid"]] = {a["name"]: a["v"] for a in snap.get("attrs", [])}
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

    def _mutate(self, e: dict) -> None:
        oid, op, path = e["oid"], e["op"], e.get("path") or []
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


def collapse(states: list) -> list:
    return [s for i, s in enumerate(states) if not i or s != states[i - 1]]


def ints(text: str) -> list[int]:
    return [int(x) for x in text.split(",") if x.strip()]


def first_difference(want: list, got: list) -> str:
    for i, (a, b) in enumerate(zip(want, got)):
        if a != b:
            return f"#{i}: expected {a}, traced {b}"
    return f"{len(want)} expected, {len(got)} traced; extra {(want[len(got):] or got[len(want):])[:2]}"


def compare(events: list[dict], stderr: str) -> list[str]:
    calls: dict[str, list] = {}
    returns: dict[str, list] = {}
    states: dict[str, list] = {}
    aliases, walks = [], {}
    for line in stderr.splitlines():
        tag, _, rest = line.partition(" ")
        name, _, value = rest.partition(" ")
        if tag == "#c":
            calls.setdefault(name, []).append(ints(value))
        elif tag == "#r":
            returns.setdefault(name, []).append(int(value))
        elif tag == "#s":
            states.setdefault(name, []).append(ints(value))
        elif tag == "#alias":
            aliases.append((name, value.strip()))
        elif tag == "#walk":
            walks[name] = ints(value)

    replay = Replay()
    seen_states: dict[str, list] = {name: [] for name in states}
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
            for name in states:
                now = replay.contents(name)
                if now is not None:
                    seen_states[name].append(now)
            for a, b in aliases:
                if replay.bound.get(a) is not None and replay.bound.get(a) == replay.bound.get(b):
                    shared.add((a, b))

    fail = []
    for name, want in calls.items():
        got = traced_calls.get(name, [])
        if got != want:
            fail.append(f"calls of {name}: {first_difference(want, got)}")
    for name, want in returns.items():
        got = traced_returns.get(name, [])
        if got != want:
            fail.append(f"returns of {name}: {first_difference(want, got)}")
    for name, want in states.items():
        want, got = collapse(want), collapse(seen_states[name])
        # A container may be seen empty or default-filled before its first logged write.
        while got and want and got[0] != want[0] and len(set(got[0])) <= 1:
            got = got[1:]
        if got != want:
            fail.append(f"states of {name}: {first_difference(want, got)}")
    fail += [f"{a} and {b} are separate objects" for a, b in aliases if (a, b) not in shared]
    for name, want in walks.items():
        if replay.walk(name) != want:
            fail.append(f"walk {name}: expected {want}, traced {replay.walk(name)}")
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
            fail.append("program behaviour differs")
        fail += [f"schema: {json.dumps(x)[:160]}" for x in events if not bench.SCHEMA.is_valid(x)][:1]
        broken = bench.invariants(events)
        if broken:
            fail.append(broken[:200])
        if not events[-1].get("complete"):
            fail.append("incomplete")
        return fail + compare(events, err.decode())


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("langs", nargs="*", default=["py", "cpp", "java"])
    ap.add_argument("--only")
    ap.add_argument("--keep", type=Path, help="copy each recording into this directory")
    args = ap.parse_args()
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
            print(f"{lang:5} {name:14} {'ok' if not fail else '; '.join(fail)[:420]}", flush=True)
    print(f"{total - failed}/{total} match ground truth")
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
