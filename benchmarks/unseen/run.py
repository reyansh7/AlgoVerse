"""Trace programs the engine was never developed against and check the trace against the truth.

Each program tracks one function ``f`` and one array ``r`` and reports on stderr what really
happened: ``#calls=N``, ``#ret=x`` (the last value ``f`` returned) and ``#r=a,b,c``.

Checks per program: byte-equal stdout and stderr and equal exit status against an untraced run;
schema-valid events; ``complete``; call count; last return value; final array contents.

    python benchmarks/unseen/run.py [py cpp java] [--only NAME] [--jobs 4]
"""
from __future__ import annotations

import argparse
import json
import os
import platform
import re
import shutil
import subprocess
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any, Iterator

import jsonschema  # type: ignore[import-untyped]  # types-jsonschema is not a dev dependency

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
SDK = REPO / "sdk" / "python"
sys.path.insert(0, str(SDK))

SCHEMA = jsonschema.validators.validator_for(
    schema := json.loads((REPO / "docs/architecture/ir-v1/avtrace-v1.schema.json").read_text(encoding="utf-8"))
)(schema)
FILES = {"py": ("programs.py.txt", "main.py"), "cpp": ("programs.cpp.txt", "main.cpp"), "java": ("programs.java.txt", "Main.java")}


def programs(lang: str) -> Iterator[tuple[str, str, str]]:
    text = (HERE / FILES[lang][0]).read_text(encoding="utf-8")
    prelude, *blocks = re.split(r"^=== ", text, flags=re.M)
    for block in blocks:
        head, _, body = block.partition("\n")
        source, _, stdin = body.partition("--- input\n")
        yield head.strip(), prelude + source, stdin


def run(cmd, cwd, stdin, timeout, env=None):
    started = time.perf_counter()
    try:
        p = subprocess.run(cmd, cwd=cwd, input=stdin.encode(), capture_output=True, timeout=timeout, env=env)
    except subprocess.TimeoutExpired:
        return None, b"", b"", time.perf_counter() - started
    return p.returncode, p.stdout, p.stderr, time.perf_counter() - started


def native(lang, work: Path, name, stdin):
    if lang == "py":
        return run([sys.executable, name], work, stdin, 60)
    if lang == "cpp":
        from algoverse.adapters.cpp import find_cxx
        from algoverse.adapters.tools import compiler_std

        cxx = find_cxx()
        if not cxx:
            raise RuntimeError("no C++ compiler found")
        built = subprocess.run([cxx, f"-std={compiler_std(cxx, 'cpp')}", "-O0", name, "-o", "native.exe"],
                               cwd=work, capture_output=True, timeout=120)
        if built.returncode:
            raise RuntimeError(built.stderr.decode(errors="replace")[:600])
        env = {**os.environ, "PATH": str(Path(cxx).parent) + os.pathsep + os.environ["PATH"]}
        return run([str(work / "native.exe")], work, stdin, 60, env)
    from algoverse.adapters.java import find_javac

    found = find_javac()
    if not found:
        raise RuntimeError("no Java compiler found")
    javac = Path(found)
    subprocess.run([str(javac), "-d", "native", name], cwd=work, check=True, capture_output=True, timeout=120)
    return run([str(javac.with_name("java" + javac.suffix)), "-cp", "native", "Main"], work, stdin, 60)


def final_array(events, name="r"):
    """The last contents of the list bound to ``name``, replayed from the events."""
    objects: dict[Any, Any] = {}
    bound, last = None, None

    def plain(v):
        if v.get("t") == "ref":
            inner = objects.get(v.get("oid"))
            return [plain(x) for x in inner] if isinstance(inner, list) else v.get("oid")
        if v.get("t") in {"list", "tuple"}:
            return [plain(x) for x in v.get("items", [])]
        return v.get("v")

    def bind(n, v):
        nonlocal bound
        if n == name and v.get("t") == "ref":
            bound = v["oid"]

    pending = {}  # list objects announced but not yet bound by name
    for e in events:
        k = e["k"]
        if k == "obj.new" and e["snap"].get("kind") in {"list", "tuple"}:
            objects[e["oid"]] = list(e["snap"].get("items", []))
            pending[e["oid"]] = True
        elif k == "var.set":
            bind(e["name"], e["v"])
        elif k == "frame.enter":
            for a in e.get("args", []):
                bind(a["name"], a["v"])
        elif k == "obj.mut" and e["oid"] in objects:
            items, op = objects[e["oid"]], e["op"]
            path = e.get("path") or [None]
            i = path[0] if isinstance(path[0], int) else None
            if op == "set" and i is not None:
                items.extend([{"t": "none"}] * (i + 1 - len(items)))
                items[i] = e["v"]
            elif op == "append":
                items.append(e["v"])
            elif op == "insert" and i is not None:
                items.insert(i, e["v"])
            elif op in {"delete", "pop"} and items:
                del items[i if i is not None else -1]
            elif op == "extend":
                items.extend(e.get("v", {}).get("items", []))
            elif op == "clear":
                items.clear()
            elif op == "swap":
                a, b = path
                items[a], items[b] = items[b], items[a]
            elif op == "reorder" and "perm" in e:
                items[:] = [items[j] for j in e["perm"]]
            elif op == "replace" and e.get("snap"):
                items[:] = e["snap"].get("items", [])
        if bound in objects:
            last = [plain(v) for v in objects[bound]]
    return last


def same(a, b):
    """Equal encoded values. ``len``/``trunc`` are descriptive, not identity."""
    keys = {"t", "v", "oid", "s"}
    return {k: v for k, v in a.items() if k in keys} == {k: v for k, v in b.items() if k in keys}


def refs(node):
    if isinstance(node, dict):
        if node.get("t") == "ref":
            yield node.get("oid")
        for child in node.values():
            yield from refs(child)
    elif isinstance(node, list):
        for child in node:
            yield from refs(child)


def invariants(events):
    """Properties of the event stream that a correct final state can hide."""
    attrs: dict[Any, Any] = {}
    announced, lists, stack, seq = set(), {}, [], -1
    for e in events:
        k = e["k"]
        if e["seq"] <= seq:
            return f"seq {e['seq']} after {seq}"
        seq = e["seq"]
        if k == "obj.new":
            announced.add(e["oid"])
            if "items" in e["snap"]:
                lists[e["oid"]] = list(e["snap"]["items"])
        missing = next((o for o in refs(e) if o not in announced), None)
        if missing is not None:
            return f"seq {seq}: ref to unannounced object {missing}"
        if k in {"frame.enter", "frame.resume"}:
            stack.append(e["fr"])
        elif k == "frame.exit":  # a yield suspends the frame; it may never resume
            if not stack or e["fr"] not in stack:
                return f"seq {seq}: exit of frame {e['fr']} that is not open"
            stack.remove(e["fr"])
        elif k == "obj.mut":
            oid, op = e["oid"], e["op"]
            if oid not in announced:
                return f"seq {seq}: mutation of unannounced object {oid}"
            items = lists.get(oid)
            path = e.get("path") or []
            if op in {"attr.set", "set"} and path and isinstance(path[0], dict):
                key = (oid, json.dumps(path[0], sort_keys=True))
                if "old" in e and key in attrs and not same(attrs[key], e["old"]):
                    return f"seq {seq}: old {e['old']} but object holds {attrs[key]}"
                attrs[key] = e["v"]
            elif items is not None:
                i = path[0] if path and isinstance(path[0], int) else None
                if op == "set" and i is not None and "old" in e and i < len(items) and not same(items[i], e["old"]):
                    return f"seq {seq}: old {e['old']} but slot {i} holds {items[i]}"
                if op == "swap":
                    a, b = path
                    items[a], items[b] = items[b], items[a]
                elif op == "reorder" and "perm" in e:
                    items[:] = [items[j] for j in e["perm"]]
                elif op == "replace":
                    items[:] = e["snap"].get("items", [])
                elif op == "set" and i is not None:
                    items[i:i + 1] = [e["v"]]
                else:
                    lists.pop(oid)  # other operations are covered by the final value
    return f"frames never exited: {stack}" if stack else None


# What names a secret, in an assignment, a header or a URL; and the variables whose values are one.
_SECRET_NAME = r"(?:token|secret|password|passwd|api_?key|access_?key|authorization)"
_SECRET_SAID = re.compile(rf"(?i)({_SECRET_NAME}[\"']?\s*[=:]\s*)(?:(?:bearer|basic|token)\s+)?[\"']?[^\s&\"']+")
# Any other absolute path: the folders go, the file's name stays.
_FOLDERS = re.compile(r"(?<![\w<>./\\-])(?:[A-Za-z]:(?:\\{1,2}|/)|/)(?:[^\\/\s\"':<>|()]+(?:\\{1,2}|/))+")


def shareable(text: str, work: Path) -> str:
    """``text`` with this machine's folders named rather than spelled out: the report is committed or uploaded."""
    for real, name in ((str(work), "<work>"), (str(REPO), "<repo>"), (str(Path.home()), "<home>")):
        for spelled in (real, real.replace("\\", "/"), real.replace("\\", "\\\\")):
            text = text.replace(spelled, name)
    for variable, value in os.environ.items():
        if len(value) >= 6 and re.search(rf"(?i){_SECRET_NAME}|_KEY$|_PAT$", variable):
            text = text.replace(value, "<redacted>")
    text = _SECRET_SAID.sub(r"\1<redacted>", text)
    for mine, label in ((os.environ.get("USERNAME") or os.environ.get("USER"), "<user>"), (platform.node(), "<host>")):
        if mine and len(mine) >= 4:
            text = re.sub(rf"(?<!\w){re.escape(mine)}(?!\w)", label, text)
    return _FOLDERS.sub("<path>/", text)


def differed(work: Path, untraced, traced) -> dict:
    """What a report may say about a program that behaved differently. It is committed or uploaded, so the
    machine's own folders are not written into it, and of a JVM crash log only the ``#`` header naming the
    fault: below it the log lists the environment, the command line and the machine."""

    def side(code, out, err) -> dict:
        return {"exit": code, "stdout": shareable(out.decode(errors="replace"), work)[-4000:], "stderr": shareable(err.decode(errors="replace"), work)[-4000:]}

    crash = next(work.glob("hs_err*"), None)
    header = "\n".join(line for line in crash.read_text(errors="replace").splitlines() if line.startswith("#")) if crash else ""
    return {"untraced": side(*untraced), "traced": side(*traced), "crash_log": shareable(header, work)[:6000] or None}


def check(lang, name, source, stdin, env):
    result = {"lang": lang, "name": name, "fail": [], "native_s": None, "traced_s": None, "events": 0}
    with tempfile.TemporaryDirectory(prefix="av-bench-", ignore_cleanup_errors=True) as tmp:
        work = Path(tmp)
        file = FILES[lang][1]
        (work / file).write_text(source, encoding="utf-8", newline="\n")
        try:
            code, out, err, result["native_s"] = native(lang, work, file, stdin)
        except Exception as exc:  # noqa: BLE001 - a broken benchmark program is reported, not hidden
            result["fail"].append(shareable(f"native: {exc}", work))
            return result
        tcode, tout, terr, result["traced_s"] = run(
            [sys.executable, "-m", "algoverse", "run", "--no-open", "--save", "t.avtrace", file], work, stdin, 240, env)
        if tcode is None:
            result["fail"].append("timeout")
            return result
        mine = b"".join(line for line in terr.splitlines(True) if not line.startswith(b"algoverse"))
        if tcode != code:
            result["fail"].append(f"exit {code}->{tcode}")
        if tout != out:
            result["fail"].append("stdout")
        if mine != err:
            result["fail"].append("stderr")
        if result["fail"]:
            # The work directory is deleted: keep what differed, or an intermittent fault leaves no evidence.
            result["differed"] = differed(work, (code, out, err), (tcode, tout, terr))
            if env.get("BENCH_KEEP"):  # a local directory, never uploaded: the crash log there is whole
                for crash in work.glob("hs_err*"):
                    shutil.copy(crash, Path(env["BENCH_KEEP"]) / f"{lang}_{name}.{crash.name}")
        trace = work / "t.avtrace"
        if not trace.is_file():
            result["fail"].append("no trace: " + shareable(terr.decode(errors="replace"), work)[-300:])
            return result
        events = [json.loads(line) for line in trace.read_text(encoding="utf-8").splitlines()]
        result["events"] = len(events)
        if env.get("BENCH_KEEP"):
            shutil.copy(trace, Path(env["BENCH_KEEP"]) / f"{lang}_{name}.avtrace")
        bad = next((x for x in events if not SCHEMA.is_valid(x)), None)
        if bad:
            result["fail"].append(f"schema: {shareable(json.dumps(bad), work)[:160]}")
        broken = invariants(events)
        if broken:
            result["fail"].append(broken[:200])
        if not events[-1].get("complete"):
            result["fail"].append("incomplete")
        truth = dict(re.findall(r"^#(\w+)=(.*?)\r?$", err.decode(), re.M))
        entered = [e for e in events if e["k"] == "frame.enter" and e["fn"]["name"] == "f"]
        if "calls" in truth and len(entered) != int(truth["calls"]):
            result["fail"].append(f"calls {len(entered)}!={truth['calls']}")
        if "ret" in truth:
            ids = {e["fr"] for e in entered}
            exits = [e for e in events if e["k"] == "frame.exit" and e["fr"] in ids]
            got = exits[-1].get("v", {}).get("v") if exits else None
            if str(got).lower() != truth["ret"]:
                result["fail"].append(f"ret {got}!={truth['ret']}")
        if "r" in truth:
            arr = final_array(events)
            got = None if arr is None else ",".join(str(v).lower() for v in arr)
            if got != truth["r"]:
                result["fail"].append(f"r [{got}]!=[{truth['r']}]")
    return result


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("langs", nargs="*", default=["py", "cpp", "java"])
    ap.add_argument("--only")
    ap.add_argument("--shard", default="1/1", help="i/n: run the i-th of n equal parts")
    ap.add_argument("--jobs", type=int, default=4)
    ap.add_argument("--out", default=str(HERE / "results.json"))
    ap.add_argument("--keep", type=Path, help="copy each recording into this directory")
    args = ap.parse_args()
    env = {**os.environ, "ALGOVERSE_OPEN": "0", "PYTHONPATH": str(SDK)}
    if args.keep:
        args.keep.mkdir(parents=True, exist_ok=True)
        env["BENCH_KEEP"] = str(args.keep.resolve())
    todo = [(lang, name, source, stdin) for lang in args.langs for name, source, stdin in programs(lang)
            if not args.only or args.only == name]
    part, parts = map(int, args.shard.split("/"))
    todo = todo[part - 1::parts]
    with ThreadPoolExecutor(args.jobs) as pool:
        results = list(pool.map(lambda t: check(t[0], t[1], t[2], t[3], env), todo))
    Path(args.out).write_text(json.dumps(results, indent=1), encoding="utf-8")
    for lang in args.langs:
        mine = [r for r in results if r["lang"] == lang]
        if not mine:
            continue
        ok = [r for r in mine if not r["fail"]]
        times = sorted(r["traced_s"] for r in mine if r["traced_s"])
        print(f"{lang}: {len(ok)}/{len(mine)} pass; traced seconds median {times[len(times) // 2]:.2f} max {times[-1]:.2f}")
        for r in mine:
            if r["fail"]:
                print(f"  {r['name']}: {'; '.join(r['fail'])[:260]}")
    return 1 if any(r["fail"] for r in results) else 0


if __name__ == "__main__":
    raise SystemExit(main())
