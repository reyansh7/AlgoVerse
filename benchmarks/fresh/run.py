"""Run the fresh program set (written without sight of the tracer) against native behaviour.

For every program under benchmarks/fresh/{py,cpp,java}: byte-equal stdout and stderr and equal exit
status against an untraced run on the same stdin (``<file>.in`` when present); schema-valid events;
stream invariants; a session that ends and says ``complete``. Also records traced seconds.

    python benchmarks/fresh/run.py [py cpp java] [--only NAME] [--shard i/n] [--jobs 1] [--out FILE]

Result rows match benchmarks/unseen/aggregate.py (lang, name, fail, native_s, traced_s, events).
"""
from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "unseen"))
import run as unseen  # noqa: E402  (shares the schema, the stream invariants and the process runner)

EXT = {"py": ".py", "cpp": ".cpp", "java": ".java"}


def programs(lang: str) -> list[Path]:
    return sorted((HERE / lang).glob(f"*{EXT[lang]}"))


def native(lang: str, work: Path, file: str, stdin: str):
    if lang == "py":
        return unseen.run([sys.executable, file], work, stdin, 60)
    if lang == "cpp":
        from algoverse.adapters.cpp import find_cxx
        from algoverse.adapters.tools import compiler_std

        cxx = find_cxx()
        built = subprocess.run([cxx, f"-std={compiler_std(cxx, 'cpp')}", "-O0", file, "-o", "native.exe"],
                               cwd=work, capture_output=True, timeout=120)
        if built.returncode:
            raise RuntimeError(built.stderr.decode(errors="replace")[:600])
        env = {**os.environ, "PATH": str(Path(cxx).parent) + os.pathsep + os.environ["PATH"]}
        return unseen.run([str(work / "native.exe")], work, stdin, 60, env)
    from algoverse.adapters.java import find_javac

    javac = Path(find_javac())
    subprocess.run([str(javac), "-d", "native", file], cwd=work, check=True, capture_output=True, timeout=120)
    return unseen.run([str(javac.with_name("java" + javac.suffix)), "-cp", "native", Path(file).stem], work, stdin, 60)


def check(lang: str, path: Path, env: dict[str, str]) -> dict:
    name = path.stem
    result = {"lang": lang, "name": name, "fail": [], "native_s": None, "traced_s": None, "events": 0}
    infile = path.with_name(path.name + ".in")
    stdin = infile.read_text(encoding="utf-8") if infile.is_file() else ""
    with tempfile.TemporaryDirectory(prefix="av-fresh-", ignore_cleanup_errors=True) as tmp:
        work = Path(tmp)
        shutil.copy(path, work / path.name)
        try:
            code, out, err, result["native_s"] = native(lang, work, path.name, stdin)
        except Exception as exc:  # noqa: BLE001 - a program that does not build natively is reported
            result["fail"].append(f"native: {exc}"[:300])
            return result
        if code is None:
            result["fail"].append("native timeout")
            return result
        tcode, tout, terr, result["traced_s"] = unseen.run(
            [sys.executable, "-m", "algoverse", "run", "--no-open", "--save", "t.avtrace", path.name], work, stdin, 300, env)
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
        trace = work / "t.avtrace"
        if not trace.is_file():
            result["fail"].append("no trace: " + terr.decode(errors="replace")[-300:])
            return result
        events = [json.loads(line) for line in trace.read_text(encoding="utf-8").splitlines()]
        result["events"] = len(events)
        if env.get("BENCH_KEEP"):
            shutil.copy(trace, Path(env["BENCH_KEEP"]) / f"{lang}_{name}.avtrace")
        bad = next((x for x in events if not unseen.SCHEMA.is_valid(x)), None)
        if bad:
            result["fail"].append(f"schema: {json.dumps(bad)[:160]}")
        broken = unseen.invariants(events)
        if broken:
            result["fail"].append(broken[:200])
        end = events[-1]
        if end.get("k") != "session.end":
            result["fail"].append("no session.end")
        elif not end.get("complete"):
            result["fail"].append(f"incomplete ({end.get('outcome')})")
        if not any(e["k"] == "frame.enter" for e in events):
            result["fail"].append("no frame.enter: nothing observed")
    return result


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("langs", nargs="*", default=["py", "cpp", "java"])
    ap.add_argument("--only")
    ap.add_argument("--shard", default="1/1")
    ap.add_argument("--jobs", type=int, default=1)
    ap.add_argument("--out", default=str(HERE / "results.json"))
    ap.add_argument("--keep", type=Path, help="copy each recording into this directory as <lang>_<name>.avtrace")
    args = ap.parse_args()
    env = {**os.environ, "ALGOVERSE_OPEN": "0", "PYTHONPATH": str(unseen.SDK)}
    if args.keep:
        args.keep.mkdir(parents=True, exist_ok=True)
        env["BENCH_KEEP"] = str(args.keep.resolve())
    todo = [(lang, p) for lang in args.langs for p in programs(lang) if not args.only or args.only == p.stem]
    part, parts = map(int, args.shard.split("/"))
    todo = todo[part - 1::parts]
    with ThreadPoolExecutor(args.jobs) as pool:
        results = list(pool.map(lambda t: check(*t, env), todo))
    Path(args.out).write_text(json.dumps(results, indent=1), encoding="utf-8")
    for lang in args.langs:
        mine = [r for r in results if r["lang"] == lang]
        if not mine:
            continue
        times = sorted(r["traced_s"] for r in mine if r["traced_s"])
        ok = [r for r in mine if not r["fail"]]
        print(f"{lang}: {len(ok)}/{len(mine)} pass; traced seconds median {times[len(times) // 2]:.2f} max {times[-1]:.2f}")
        for r in mine:
            if r["fail"]:
                print(f"  {r['name']}: {'; '.join(r['fail'])[:260]}")
    return 1 if any(r["fail"] for r in results) else 0


if __name__ == "__main__":
    raise SystemExit(main())
