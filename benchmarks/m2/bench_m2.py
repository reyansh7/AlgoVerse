"""M2 benchmarks of the NEW ``algoverse.trace`` path, same method as M1.

Reuses the M1 baseline harness (``benchmarks/m1-baseline/bench_m1.py``): the
same workloads, the same timing loop (``time_untraced``), the same summary
statistics and hardware probe, so results are directly comparable with the M1
results JSON measured on the same machine.

Every number is produced by this script on the machine it runs on.

    .venv\\Scripts\\python.exe benchmarks\\m2\\bench_m2.py --out benchmarks\\m2\\results-<machine>.json ^
        --m1 benchmarks\\m1-baseline\\results-<machine>.json

Measured
--------
* import: bare interpreter vs ``import algoverse`` vs ``from algoverse import trace``
  (warm pycache, and a pycache-miss run), like M1.
* traced workloads with ``@trace(open=False)`` (recording only, no hub):
  median traced ms, untraced ms, slowdown, IR events, NDJSON bytes (and gzip),
  tracemalloc peak.
* hub startup: ``ensure_hub()`` spawn -> ready line, then terminate (owned child).
* live pipeline: a real ``python examples/m2/bubble_sort.py`` (n=20) with the
  production live link; the browser is a recorder registered with ``webbrowser``
  (no real browser in the timed path). Reports the Recording timings measured
  inside the process: hub ready, browser-launch request, first POST to the hub.
  First *rendered* step needs a browser; it is measured by the Playwright E2E
  (``studio/e2e/live.spec.ts`` writes ``perf-first-step.json``).
"""

from __future__ import annotations

import argparse
import gzip
import importlib.util
import json
import os
import shutil
import subprocess
import sys
import tempfile
import textwrap
import time
import tracemalloc
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
spec = importlib.util.spec_from_file_location("bench_m1", ROOT / "benchmarks" / "m1-baseline" / "bench_m1.py")
m1 = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m1)  # type: ignore[union-attr]


def bench_import(runs: int) -> dict[str, Any]:
    env = dict(os.environ)
    env.pop("PYTHONPYCACHEPREFIX", None)
    m1.run_python(["-c", "from algoverse import trace"], env)
    bare, pkg, tr = [], [], []
    for _ in range(runs):
        bare.append(m1.run_python(["-c", "pass"], env))
        pkg.append(m1.run_python(["-c", "import algoverse"], env))
        tr.append(m1.run_python(["-c", "from algoverse import trace"], env))
    cold = []
    for _ in range(max(3, runs // 3)):
        with tempfile.TemporaryDirectory() as empty:
            cold.append(m1.run_python(["-c", "from algoverse import trace"], dict(env, PYTHONPYCACHEPREFIX=empty)))
    out = {"bare_python_ms": m1.summary(bare), "import_algoverse_warm_ms": m1.summary(pkg),
           "from_algoverse_import_trace_warm_ms": m1.summary(tr),
           "from_algoverse_import_trace_cold_pycache_miss_ms": m1.summary(cold)}
    out["trace_import_overhead_median_ms"] = out["from_algoverse_import_trace_warm_ms"]["median"] - out["bare_python_ms"]["median"]
    return out


def bench_trace(label: str, fn, make_args, repeat: int, detail: str = "auto") -> dict[str, Any]:
    from algoverse import trace

    res: dict[str, Any] = {"workload": label, "api": f"trace(open=False, detail={detail!r})"}
    res["untraced_ms"] = m1.time_untraced(fn, make_args, max(repeat, 21))
    wrapped = trace(open=False, detail=detail)(fn)
    times = []
    for _ in range(repeat):
        args = make_args()
        with m1.quiet():
            t0 = time.perf_counter()
            wrapped(*args)
            times.append((time.perf_counter() - t0) * 1000)
    rec = trace.last
    res["traced_ms"] = m1.summary(times)
    res["slowdown_median_x"] = res["traced_ms"]["median"] / max(res["untraced_ms"]["median"], 1e-9)
    t0 = time.perf_counter()
    raw = "".join(l + "\n" for l in rec.lines()).encode("utf-8")
    res["serialize_ms"] = (time.perf_counter() - t0) * 1000
    res["events"] = sum(1 for _ in rec.events())
    res["outcome"] = rec.outcome
    res["complete"] = rec.complete
    res["trace_bytes_ndjson"] = len(raw)
    res["trace_bytes_ndjson_gzip6"] = len(gzip.compress(raw, 6))
    args = make_args()
    tracemalloc.start()
    try:
        with m1.quiet():
            wrapped(*args)
        _, peak = tracemalloc.get_traced_memory()
    finally:
        tracemalloc.stop()
    res["tracemalloc_peak_bytes"] = peak
    res["events_per_second_capture"] = res["events"] / (res["traced_ms"]["median"] / 1000)
    return res


def bench_hub(runs: int) -> dict[str, Any]:
    from algoverse.runtime import hub_client

    times, errors = [], []
    for _ in range(runs):
        home = Path(tempfile.mkdtemp(prefix="av-bench-"))
        t0 = time.perf_counter()
        info = None
        try:
            info = hub_client.ensure_hub(home=home, idle=30)
            hub_client.health(info)
            times.append((time.perf_counter() - t0) * 1000)
        except Exception as exc:  # noqa: BLE001
            errors.append(repr(exc))
        finally:
            proc = getattr(info, "_proc", None)
            if proc is not None:
                proc.terminate()
                proc.wait(timeout=10)
            shutil.rmtree(home, ignore_errors=True)
    return {"ensure_hub_spawn_to_health_ms": m1.summary(times) if times else None, "errors": errors,
            "note": "owned (non-detached) child, terminated by the benchmark"}


LIVE_DRIVER = textwrap.dedent('''
    import atexit, json, os, runpy, sys, time, webbrowser
    T0 = time.perf_counter()
    class Rec(webbrowser.BaseBrowser):
        def open(self, url, new=0, autoraise=True):
            return True
    webbrowser.register("rec", None, Rec("rec"), preferred=True)
    script, out = sys.argv[1], sys.argv[2]
    sys.argv = [script]
    from algoverse import trace
    def dump():
        rec = trace.last
        rec.wait_live(15)
        json.dump({"timings_s": rec.timings, "events": sum(1 for _ in rec.events()),
                   "driver_start_to_exit_s": time.perf_counter() - T0}, open(out, "w"))
    atexit.register(dump)
    runpy.run_path(script, run_name="__main__")
''')


def bench_live(runs: int) -> dict[str, Any]:
    rows, errors = [], []
    for _ in range(runs):
        home = Path(tempfile.mkdtemp(prefix="av-live-"))
        drv = home / "drv.py"
        drv.write_text(LIVE_DRIVER, encoding="utf-8")
        out = home / "out.json"
        env = dict(os.environ, ALGOVERSE_HOME=str(home), ALGOVERSE_OPEN="1", ALGOVERSE_HUB_IDLE="20",
                   PYTHONPATH=str(ROOT / "sdk" / "python"))
        t0 = time.perf_counter()
        try:
            subprocess.run([sys.executable, str(drv), str(ROOT / "examples" / "m2" / "bubble_sort.py"), str(out)],
                           env=env, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=60)
            wall = (time.perf_counter() - t0) * 1000
            d = json.loads(out.read_text())
            d["process_wall_ms"] = wall
            rows.append(d)
        except Exception as exc:  # noqa: BLE001
            errors.append(repr(exc))
        finally:
            hj = home / "hub.json"
            if hj.exists():
                try:
                    os.kill(json.loads(hj.read_text())["pid"], 15)
                except OSError:
                    pass
            time.sleep(0.3)
            shutil.rmtree(home, ignore_errors=True)

    def col(key):
        vals = [r["timings_s"][key] * 1000 for r in rows if key in r.get("timings_s", {})]
        return m1.summary(vals) if vals else None

    return {"workload": "examples/m2/bubble_sort.py (n=20), cold hub each run",
            "hub_ready_ms_from_trace_start": col("hub_ready_s"),
            "browser_launch_request_ms_from_trace_start": col("browser_launch_request_s"),
            "first_post_ms_from_trace_start": col("first_post_s"),
            "process_wall_ms": m1.summary([r["process_wall_ms"] for r in rows]) if rows else None,
            "events": rows[0]["events"] if rows else None, "errors": errors}


def compare(m2: list[dict], m1_path: Path | None) -> list[dict]:
    if not m1_path or not m1_path.exists():
        return []
    base = json.loads(m1_path.read_text(encoding="utf-8"))
    by = {(w["workload"]): w for w in base.get("workloads", []) if w.get("api") == "visualize"}
    rows = []
    for w in m2:
        b = by.get(w["workload"])
        if not b:
            continue
        row = {"workload": w["workload"], "m2_trace_slowdown_x": w["slowdown_median_x"],
               "m2_events": w["events"], "m2_bytes_ndjson": w["trace_bytes_ndjson"],
               "m2_tracemalloc_peak_bytes": w["tracemalloc_peak_bytes"]}
        if "traced_error" in b:
            row["m1_visualize"] = "refused: " + b["traced_error"]
        else:
            row.update({"m1_visualize_slowdown_x": b["slowdown_median_x"], "m1_events": b["events"],
                        "m1_bytes_compact_json": b["trace_bytes_compact_json"],
                        "m1_tracemalloc_peak_bytes": b["tracemalloc_peak_bytes"]})
        rows.append(row)
    return rows


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True)
    ap.add_argument("--m1", default=None, help="M1 baseline results JSON from the same machine")
    ap.add_argument("--import-runs", type=int, default=15)
    ap.add_argument("--quick", action="store_true")
    ns = ap.parse_args()
    os.environ["ALGOVERSE_OPEN"] = "0"
    report: dict[str, Any] = {
        "label": "M2 measurements of algoverse.trace (sys.monitoring backend) - measured on this machine",
        "method": "benchmarks/m2/bench_m2.py (reuses benchmarks/m1-baseline/bench_m1.py timing + workloads)",
        "started_local": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        "command": " ".join([Path(sys.executable).name, *sys.argv]),
        "hardware": m1.hardware(),
    }
    import algoverse

    report["algoverse_version"] = algoverse.__version__
    report["import"] = bench_import(5 if ns.quick else ns.import_runs)
    b = importlib.util.spec_from_file_location("m2_bubble", ROOT / "examples" / "m2" / "bubble_sort.py")
    g = importlib.util.spec_from_file_location("m2_bfs", ROOT / "examples" / "m2" / "bfs_grid.py")
    bm = importlib.util.module_from_spec(b); b.loader.exec_module(bm)  # type: ignore[union-attr]
    gm = importlib.util.module_from_spec(g); g.loader.exec_module(gm)  # type: ignore[union-attr]
    demo = [64, 34, 25, 12, 22, 11, 90, 47, 5, 73, 38, 56, 19, 81, 3, 60, 29, 95, 42, 8]
    grid = gm.grid_graph(gm.WIDTH, gm.HEIGHT, gm.WALLS)
    w = [bench_trace("M2 demo: examples/m2 bubble_sort n=20", bm.bubble_sort.__wrapped__, lambda: (list(demo),), 5),
         bench_trace("M2 demo: examples/m2 bfs_grid 6x5", gm.shortest_path.__wrapped__,
                     lambda: (grid, 0, gm.WIDTH * gm.HEIGHT - 1), 5)]
    for n in ([50, 100, 200] if not ns.quick else [50, 200]):
        w.append(bench_trace(f"bubble_sort reversed n={n}", m1.bubble_sort, lambda n=n: (m1.reversed_list(n),),
                             3 if n <= 100 else 2))
    # roadmap AC9 target is stated for detail="structure" (no line events)
    w.append(bench_trace('bubble_sort reversed n=200 detail="structure" (AC9 target <= 50x)', m1.bubble_sort,
                         lambda: (m1.reversed_list(200),), 2, detail="structure"))
    if not ns.quick:
        w.append(bench_trace("bubble_sort reversed n=500", m1.bubble_sort, lambda: (m1.reversed_list(500),), 1))
    w.append(bench_trace("binary_search n=1000 (target present)", m1.binary_search, lambda: (list(range(1000)), 777), 5))
    w.append(bench_trace("fib(15) recursive (no list argument)", m1.fib, lambda: (15,), 3))
    w.append(bench_trace("bfs 15x15 grid dict graph", m1.bfs, lambda: (m1.grid_graph(15, 15), 0), 3))
    report["workloads"] = w
    report["hub_startup"] = bench_hub(3 if ns.quick else 5)
    report["live_pipeline"] = bench_live(2 if ns.quick else 5)
    report["vs_m1"] = compare(w, Path(ns.m1) if ns.m1 else None)
    report["finished_local"] = time.strftime("%Y-%m-%dT%H:%M:%S%z")
    Path(ns.out).write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"import": report["import"], "hub": report["hub_startup"], "live": report["live_pipeline"]}, indent=1))
    for x in w:
        print(f"{x['workload']}: untraced {x['untraced_ms']['median']:.4f} ms, traced {x['traced_ms']['median']:.2f} ms, "
              f"{x['slowdown_median_x']:.0f}x, {x['events']} ev, {x['trace_bytes_ndjson']} B, peak {x['tracemalloc_peak_bytes']} B")
    for r in report["vs_m1"]:
        print("vs M1:", r)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
