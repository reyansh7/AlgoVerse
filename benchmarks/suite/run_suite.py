"""Run the algorithm suite: untraced stdout, then one traced run of the same input.

Each child directory holds one source file and cases.json
({"cases": [{"input", "output"}]}). Nothing here is named by the tracer.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SDK = ROOT / "sdk" / "python"
SUITE = Path(__file__).resolve().parent
PY = ROOT / ".venv" / "Scripts" / "python.exe"
if not PY.is_file():
    PY = Path(sys.executable)


def _sources(folder: Path) -> list[Path]:
    exts = {".py", ".java", ".cpp", ".cc", ".c", ".rs", ".go", ".js", ".ts", ".cs"}
    return [p for p in folder.iterdir() if p.suffix.lower() in exts and p.name != "run_suite.py"]


def _structures(trace: Path) -> list[str]:
    names: list[str] = []
    if not trace.is_file():
        return names
    for line in trace.read_text(encoding="utf-8", errors="replace").splitlines():
        if '"obj.new"' not in line:
            continue
        try:
            ev = json.loads(line)
        except json.JSONDecodeError:
            continue
        if ev.get("k") != "obj.new":
            continue
        typ = ev.get("type") or {}
        names.append(str(typ.get("name") or typ.get("kind") or "?"))
    return names


def main() -> int:
    sys.path.insert(0, str(SDK))
    os.environ["PYTHONPATH"] = str(SDK)
    os.environ["ALGOVERSE_OPEN"] = "0"
    from algoverse.judge import compare_output, load_cases, run_untraced

    only = set(sys.argv[1:])
    rows = []
    folders = sorted(p for p in SUITE.iterdir() if p.is_dir() and (p / "cases.json").is_file())
    for folder in folders:
        if only and folder.name not in only:
            continue
        meta = json.loads((folder / "cases.json").read_text(encoding="utf-8"))
        rel = meta.get("file") if isinstance(meta, dict) else None
        if rel:
            src = (folder / rel).resolve()
        else:
            sources = _sources(folder)
            if len(sources) != 1:
                rows.append({"id": folder.name, "status": "skipped", "reason": f"{len(sources)} sources"})
                continue
            src = sources[0]
        if not src.is_file():
            rows.append({"id": folder.name, "status": "skipped", "reason": f"missing {src}"})
            continue
        cases = load_cases(folder / "cases.json")
        trace_seconds = int(meta.get("trace_seconds", 180)) if isinstance(meta, dict) else 180
        untraced_ok = True
        for case in cases:
            got = run_untraced(src, case["input"], timeout=20)
            if got["status"] != "ok" or got.get("exit") != 0 or not compare_output(got["stdout"], case["output"]):
                untraced_ok = False
                rows.append({
                    "id": folder.name,
                    "lang": got.get("lang"),
                    "status": "untraced-mismatch",
                    "stdout": got.get("stdout", "")[:200],
                    "expected": case["output"][:200],
                })
                break
        if not untraced_ok:
            continue
        case = cases[0]
        with tempfile.TemporaryDirectory(prefix="algoverse-suite-") as tmp:
            work = Path(tmp)
            inp = work / "in.txt"
            exp = work / "out.txt"
            trace = work / "run.avtrace"
            inp.write_text(case["input"], encoding="utf-8")
            exp.write_text(case["output"], encoding="utf-8")
            try:
                proc = subprocess.run(
                    [str(PY), "-m", "algoverse", "run", str(src), "--no-open", "--input", str(inp), "--expected", str(exp), "--save", str(trace)],
                    cwd=str(ROOT),
                    env={**os.environ, "PYTHONPATH": str(SDK), "ALGOVERSE_OPEN": "0"},
                    capture_output=True,
                    text=True,
                    timeout=trace_seconds,
                )
            except subprocess.TimeoutExpired:
                rows.append({"id": folder.name, "file": src.name, "status": "trace-timeout", "trace_seconds": trace_seconds})
                print(f"{folder.name} trace-timeout")
                continue
            rows.append({
                "id": folder.name,
                "file": src.name,
                "cases": len(cases),
                "untraced": "match",
                "traced_exit": proc.returncode,
                "structures": _structures(trace),
                "events": sum(1 for line in trace.read_text(encoding="utf-8").splitlines() if line.strip()) if trace.is_file() else 0,
            })
            print(f"{folder.name} untraced=match traced_exit={proc.returncode} events={rows[-1]['events']}")
    out = SUITE / "last-results.json"
    merged = rows
    if only and out.is_file():
        previous = json.loads(out.read_text(encoding="utf-8"))
        by_id = {row["id"]: row for row in previous if "id" in row}
        for row in rows:
            by_id[row["id"]] = row
        merged = [by_id[key] for key in sorted(by_id)]
    out.write_text(json.dumps(merged, indent=2), encoding="utf-8")
    failed = [r for r in rows if r.get("traced_exit") not in (0, None) or r.get("status") not in (None, "ok")]
    print(f"{len(rows) - len(failed)}/{len(rows)} entries passed")
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
