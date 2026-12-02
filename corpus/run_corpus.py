"""Run the labelled corpus through the real tracer and save one .avtrace per program.

    python corpus/run_corpus.py [out_dir] [--only id,id]

Each program is imported unmodified from corpus/thealgorithms (TheAlgorithms/Python,
MIT, pinned commit in programs.json). A generated driver (only calls, no algorithm
logic) is written to a temp dir and traced with ``algoverse.trace``. Programs whose
module does not import on this interpreter (PEP 695 syntax on 3.11) are reported as
skipped, never silently dropped.
"""
from __future__ import annotations

import contextlib
import copy
import importlib.util
import io
import json
import os
import sys
import tempfile
from pathlib import Path

os.environ.setdefault("ALGOVERSE_OPEN", "0")
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

from algoverse import trace  # noqa: E402


def main() -> int:
    args = sys.argv[1:]
    only = None
    if "--only" in args:
        i = args.index("--only")
        only = set(args[i + 1].split(","))
        del args[i : i + 2]
    out = Path(args[0]) if args else HERE / "out"
    out.mkdir(parents=True, exist_ok=True)
    spec = json.loads((HERE / "programs.json").read_text(encoding="utf-8"))
    tmp = Path(tempfile.mkdtemp(prefix="av-corpus-"))
    report = {"python": sys.version.split()[0], "ran": [], "skipped": [], "failed": []}
    for p in spec["programs"]:
        if only and p["id"] not in only:
            continue
        body = p["driver"]  # stored with body-relative indentation
        src = (
            "import random\nrandom.seed(1)\n"
            f"from {p['module']} import *\n\n"
            + (p.get("setup", "") + "\n\n")
            + f"def run(data):\n    {body}\n"
        )
        path = tmp / f"drv_{p['id']}.py"
        path.write_text(src, encoding="utf-8")
        try:
            with contextlib.redirect_stdout(io.StringIO()):
                ms = importlib.util.spec_from_file_location(f"drv_{p['id']}", path)
                mod = importlib.util.module_from_spec(ms)
                ms.loader.exec_module(mod)  # type: ignore[union-attr]
        except SyntaxError as e:
            report["skipped"].append({"id": p["id"], "why": f"SyntaxError on this interpreter: {e.msg}"})
            continue
        data = copy.deepcopy(p["data"])
        try:
            with contextlib.redirect_stdout(io.StringIO()):
                trace(open=False, live=False)(mod.run)(data)
        except Exception as e:  # the program's own exception is part of its trace
            report["failed"].append({"id": p["id"], "why": f"{type(e).__name__}: {e}"})
        rec = trace.last
        rec.save(out / f"{p['id']}.avtrace")
        n = sum(1 for _ in rec.events())
        report["ran"].append({"id": p["id"], "events": n, "complete": rec.complete})
    (out / "run-report.json").write_text(json.dumps(report, indent=1), encoding="utf-8")
    print(f"{report['python']}: ran {len(report['ran'])}, skipped {len(report['skipped'])}, raised {len(report['failed'])}")
    for f in report["failed"] + report["skipped"]:
        print("  ", f["id"], f["why"][:100])
    big = [r for r in report["ran"] if not r["complete"]]
    for r in big:
        print("   incomplete (gap):", r["id"], r["events"])
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
