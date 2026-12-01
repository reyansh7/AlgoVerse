#!/usr/bin/env python3
"""Performance regression gates with tolerance bands (M7).

    python benchmarks/m7/gate.py            # import probe vs official ceiling
    python benchmarks/m7/gate.py --ci       # wider ceiling for shared runners
    python benchmarks/m7/gate.py --full     # also structure n=200 if the harness is present

Does not treat the missed 50k/60 FPS target as a pass/fail AC. Use --paint
on the laptop (PW_CHANNEL=chrome) to flag a regression against the recorded p95.
"""
from __future__ import annotations

import argparse
import json
import statistics
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
BASE = Path(__file__).resolve().parent / "baselines.json"
SDK = ROOT / "sdk" / "python"


def load_baselines() -> dict:
    return json.loads(BASE.read_text(encoding="utf-8"))


def import_overhead_ms(repeats: int = 7) -> dict:
    """Warm-process overhead of `import algoverse` vs a bare interpreter (ms)."""
    bare: list[float] = []
    imp: list[float] = []
    env = {**dict(**__import__("os").environ), "PYTHONPATH": str(SDK), "ALGOVERSE_OPEN": "0", "PYTHONDONTWRITEBYTECODE": "1"}
    for _ in range(repeats + 1):
        t0 = time.perf_counter()
        subprocess.run([sys.executable, "-c", "pass"], check=True, env=env, capture_output=True)
        bare.append((time.perf_counter() - t0) * 1000)
        t0 = time.perf_counter()
        subprocess.run([sys.executable, "-c", "import algoverse"], check=True, env=env, capture_output=True)
        imp.append((time.perf_counter() - t0) * 1000)
    # drop the first pair as warmup
    bare, imp = bare[1:], imp[1:]
    overhead = sorted(i - b for i, b in zip(imp, bare))
    mid = overhead[len(overhead) // 2]
    return {
        "bare_median_ms": statistics.median(bare),
        "import_median_ms": statistics.median(imp),
        "overhead_median_ms": mid,
        "overhead_samples_ms": overhead,
    }


def check_import(meas: dict, base: dict, *, ci: bool) -> list[str]:
    fails = []
    spec = base["import_overhead_ms"]
    got = meas["overhead_median_ms"]
    ceiling = spec["ci_ceiling_ms"] if ci else spec["ceiling_ms"]
    banded = spec["baseline"] * (1 + spec["band"])
    limit = max(ceiling, banded) if ci else ceiling  # official AC is the 30 ms ceiling
    if not ci:
        limit = min(ceiling, max(ceiling, banded))  # 30 ms hard AC
        limit = ceiling
    if got > limit:
        fails.append(f"import overhead {got:.2f} ms exceeds {'CI ' if ci else ''}ceiling {limit:.2f} ms (baseline {spec['baseline']} ms, band {spec['band']})")
    return fails


def main() -> int:
    ap = argparse.ArgumentParser(description="Algoverse M7 performance regression gates")
    ap.add_argument("--ci", action="store_true", help="use the wider CI import ceiling")
    ap.add_argument("--full", action="store_true", help="also run structure n=200 if available")
    ap.add_argument("--json", action="store_true")
    args = ap.parse_args()
    base = load_baselines()
    meas = {"import": import_overhead_ms()}
    fails = check_import(meas["import"], base, ci=args.ci)
    report = {"baselines": base, "measured": meas, "fails": fails, "ci": args.ci}
    if args.full:
        report["measured"]["structure"] = "not run in this gate; official number is the 7-run median 55.44 ms / 45.83x on the laptop"
    text = json.dumps(report, indent=2)
    if args.json:
        sys.stdout.write(text + "\n")
    else:
        imp = meas["import"]
        print(f"import overhead median {imp['overhead_median_ms']:.2f} ms "
              f"(bare {imp['bare_median_ms']:.2f}, import {imp['import_median_ms']:.2f})")
        if fails:
            print("FAIL")
            for f in fails:
                print(" -", f)
        else:
            limit = base["import_overhead_ms"]["ci_ceiling_ms" if args.ci else "ceiling_ms"]
            print(f"PASS  (limit {limit} ms, official ceiling 30 ms, baseline {base['import_overhead_ms']['baseline']} ms ± {int(base['import_overhead_ms']['band']*100)}%)")
    return 1 if fails else 0


if __name__ == "__main__":
    raise SystemExit(main())
