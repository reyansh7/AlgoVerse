"""M1 performance BASELINE of the CURRENT code (algoverse 0.2.0) on one machine.

This measures what exists today. It does not measure the proposed
architecture. Every number written by this script is produced by this script
on the machine it runs on; nothing is copied from the audit.

Reproduce (from the repository root, with the dev venv):

    .venv\\Scripts\\python.exe benchmarks\\m1-baseline\\bench_m1.py --out benchmarks\\m1-baseline\\results-<machine>.json

Definitions
-----------
* import warm: fresh interpreter, normal __pycache__ present.
* import cold-ish: fresh interpreter with PYTHONPYCACHEPREFIX pointed at an
  empty temp dir, so every algoverse/stdlib module imported is recompiled from
  source (bytecode cache miss). The OS file cache is NOT flushed, so this is not
  a true cold-boot measurement.
* traced: the default public API ``@visualize(write=False, open_player=False)``
  unless stated; stdout is redirected to os.devnull during timing.
* peak memory: ``tracemalloc`` peak of Python allocations during one traced
  run (measured in a separate pass, because tracemalloc slows execution).
* viewer startup: spawn ``python -m algoverse.viewer`` as a NON-detached child
  on a free loopback port, poll /health, then terminate it.
"""

from __future__ import annotations

import argparse
import contextlib
import io
import json
import os
import platform
import socket
import statistics
import subprocess
import sys
import tempfile
import time
import timeit
import tracemalloc
import urllib.request
from pathlib import Path
from typing import Any, Callable

HERE = Path(__file__).resolve().parent


# ---------------------------------------------------------------- workloads

def bubble_sort(a):
    n = len(a)
    for i in range(n):
        for j in range(n - i - 1):
            if a[j] > a[j + 1]:
                a[j], a[j + 1] = a[j + 1], a[j]
    return a


def binary_search(a, target):
    lo, hi = 0, len(a) - 1
    while lo <= hi:
        mid = (lo + hi) // 2
        if a[mid] == target:
            return mid
        if a[mid] < target:
            lo = mid + 1
        else:
            hi = mid - 1
    return -1


def fib(n):
    return n if n < 2 else fib(n - 1) + fib(n - 2)


def bfs(graph, start):
    seen = {start}
    order = []
    frontier = [start]
    while frontier:
        u = frontier.pop(0)
        order.append(u)
        for v in graph[u]:
            if v not in seen:
                seen.add(v)
                frontier.append(v)
    return order


def grid_graph(w: int, h: int) -> dict[int, list[int]]:
    g: dict[int, list[int]] = {}
    for y in range(h):
        for x in range(w):
            k = y * w + x
            nbrs = []
            if x + 1 < w:
                nbrs.append(k + 1)
            if y + 1 < h:
                nbrs.append(k + w)
            if x > 0:
                nbrs.append(k - 1)
            if y > 0:
                nbrs.append(k - w)
            g[k] = nbrs
    return g


def reversed_list(n: int) -> list[int]:
    return list(range(n, 0, -1))


# ---------------------------------------------------------------- helpers

def summary(values: list[float]) -> dict[str, float]:
    return {
        "n": len(values),
        "median": statistics.median(values),
        "min": min(values),
        "max": max(values),
    }


@contextlib.contextmanager
def quiet():
    with open(os.devnull, "w") as devnull, contextlib.redirect_stdout(devnull):
        yield


def hardware() -> dict[str, Any]:
    info: dict[str, Any] = {
        "platform": platform.platform(),
        "machine": platform.machine(),
        "python": sys.version,
        "implementation": platform.python_implementation(),
        "executable_is_venv": sys.prefix != sys.base_prefix,
        "cpu_count_logical": os.cpu_count(),
    }
    if sys.platform == "win32":
        ps = (
            "$c=Get-CimInstance Win32_Processor; $cs=Get-CimInstance Win32_ComputerSystem; "
            "$g=@(Get-CimInstance Win32_VideoController | % { $_.Name }); "
            "$b=Get-CimInstance Win32_Battery -ErrorAction SilentlyContinue; "
            "$o=Get-CimInstance Win32_OperatingSystem; "
            "$plan=(powercfg /getactivescheme) -join ' '; "
            "[pscustomobject]@{cpu=$c.Name.Trim(); cores=$c.NumberOfCores; threads=$c.NumberOfLogicalProcessors; "
            "max_mhz=$c.MaxClockSpeed; ram_gb=[math]::Round($cs.TotalPhysicalMemory/1GB,1); "
            "model=($cs.Manufacturer+' '+$cs.Model); gpus=$g; os=($o.Caption+' '+$o.Version); "
            "battery_status=$b.BatteryStatus; battery_charge=$b.EstimatedChargeRemaining; power_plan=$plan} | ConvertTo-Json -Compress"
        )
        try:
            out = subprocess.run(["powershell", "-NoProfile", "-Command", ps], capture_output=True,
                                 text=True, timeout=60).stdout
            info.update(json.loads(out))
            status = info.get("battery_status")
            info["on_ac_power"] = {1: False, 2: True}.get(status, None) if status is not None else None
        except Exception as exc:  # noqa: BLE001
            info["hardware_probe_error"] = repr(exc)
    return info


def run_python(args: list[str], env: dict[str, str] | None = None) -> float:
    t0 = time.perf_counter()
    subprocess.run([sys.executable, *args], check=True, env=env,
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    return (time.perf_counter() - t0) * 1000


def bench_import(runs: int) -> dict[str, Any]:
    base_env = dict(os.environ)
    base_env.pop("PYTHONPYCACHEPREFIX", None)
    out: dict[str, Any] = {}
    # interleave to spread thermal / background noise across both arms
    bare, warm = [], []
    run_python(["-c", "import algoverse"], base_env)  # make sure pyc exists
    for _ in range(runs):
        bare.append(run_python(["-c", "pass"], base_env))
        warm.append(run_python(["-c", "import algoverse"], base_env))
    cold = []
    for _ in range(max(3, runs // 3)):
        with tempfile.TemporaryDirectory() as empty:
            env = dict(base_env, PYTHONPYCACHEPREFIX=empty)
            cold.append(run_python(["-c", "import algoverse"], env))
    out["bare_python_ms"] = summary(bare)
    out["import_algoverse_warm_ms"] = summary(warm)
    out["import_algoverse_cold_pycache_miss_ms"] = summary(cold)
    out["warm_overhead_median_ms"] = out["import_algoverse_warm_ms"]["median"] - out["bare_python_ms"]["median"]
    # -X importtime: cumulative microseconds for the top-level package, 5 runs
    cumul = []
    for _ in range(5):
        r = subprocess.run([sys.executable, "-X", "importtime", "-c", "import algoverse"],
                           capture_output=True, text=True, check=True)
        for line in r.stderr.splitlines():
            parts = [p.strip() for p in line.split("|")]
            if len(parts) == 3 and parts[2] == "algoverse":
                cumul.append(int(parts[1]) / 1000)
    out["importtime_cumulative_algoverse_ms"] = summary(cumul) if cumul else None
    return out


def time_untraced(fn: Callable[..., Any], make_args: Callable[[], tuple], repeat: int) -> dict[str, float]:
    """Per-call ms. Each sample loops k fresh argument tuples (built outside the
    timed region) with k doubled until a sample takes >= 20 ms, so sub-µs
    workloads are not dominated by timer resolution."""
    k = 1
    while True:
        batch = [make_args() for _ in range(k)]
        t0 = time.perf_counter()
        for args in batch:
            fn(*args)
        elapsed = time.perf_counter() - t0
        if elapsed >= 0.02 or k >= 1 << 16:
            break
        k *= 2
    times = []
    for _ in range(repeat):
        batch = [make_args() for _ in range(k)]
        t0 = time.perf_counter()
        for args in batch:
            fn(*args)
        times.append((time.perf_counter() - t0) * 1000 / k)
    out = summary(times)
    out["calls_per_sample"] = k
    return out


def make_visualized(fn):
    from algoverse import visualize

    return visualize(write=False, open_player=False)(fn)


def make_session_call(fn):
    from algoverse import InstrumentationSession

    holder: dict[str, Any] = {}

    def call(*args):
        s = InstrumentationSession(algorithm=fn.__name__, metadata={"initial": {}}, control_flow=True)
        holder["trace"] = s.trace
        return s.run(fn, *args)

    call.holder = holder  # type: ignore[attr-defined]
    return call


def trace_doc_of(wrapper) -> dict[str, Any]:
    if hasattr(wrapper, "last_trace"):
        return wrapper.last_trace.to_dict()
    return wrapper.holder["trace"].to_dict()


def bench_traced(label: str, fn, make_args, repeat: int, api: str) -> dict[str, Any]:
    result: dict[str, Any] = {"workload": label, "api": api}
    result["untraced_ms"] = time_untraced(fn, make_args, max(repeat, 21))
    wrapper = make_visualized(fn) if api == "visualize" else make_session_call(fn)
    times = []
    try:
        for _ in range(repeat):
            args = make_args()
            with quiet():
                t0 = time.perf_counter()
                wrapper(*args)
                times.append((time.perf_counter() - t0) * 1000)
    except Exception as exc:  # noqa: BLE001 - a refusal to trace is a result
        result["traced_error"] = f"{type(exc).__name__}: {exc}"
        return result
    result["traced_ms"] = summary(times)
    result["slowdown_median_x"] = result["traced_ms"]["median"] / max(result["untraced_ms"]["median"], 1e-9)
    t0 = time.perf_counter()
    doc = trace_doc_of(wrapper)
    raw = json.dumps(doc, separators=(",", ":")).encode()
    result["serialize_ms"] = (time.perf_counter() - t0) * 1000
    result["events"] = len(doc.get("events") or [])
    result["trace_version"] = doc.get("version")
    result["trace_bytes_compact_json"] = len(raw)
    result["trace_bytes_pretty_json_indent2"] = len(json.dumps(doc, indent=2).encode())
    # tracemalloc pass
    args = make_args()
    tracemalloc.start()
    try:
        with quiet():
            wrapper(*args)
        _, peak = tracemalloc.get_traced_memory()
    finally:
        tracemalloc.stop()
    result["tracemalloc_peak_bytes"] = peak
    result["events_per_second_capture"] = result["events"] / (result["traced_ms"]["median"] / 1000)
    return result


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def bench_viewer_startup(runs: int) -> dict[str, Any]:
    times, errors = [], []
    for _ in range(runs):
        port = free_port()
        t0 = time.perf_counter()
        proc = subprocess.Popen([sys.executable, "-m", "algoverse.viewer", "--port", str(port),
                                 "--host", "127.0.0.1"],
                                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        try:
            deadline = t0 + 15
            ok = False
            while time.perf_counter() < deadline:
                try:
                    with urllib.request.urlopen(f"http://127.0.0.1:{port}/health", timeout=0.5) as r:
                        ok = r.status == 200
                        break
                except Exception:  # noqa: BLE001
                    time.sleep(0.01)
            if ok:
                times.append((time.perf_counter() - t0) * 1000)
            else:
                errors.append("health check timed out")
        finally:
            proc.terminate()
            try:
                proc.wait(timeout=10)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait(timeout=10)
    return {"spawn_to_health_ms": summary(times) if times else None, "errors": errors,
            "note": "Non-detached child started and terminated by the benchmark; "
                    "the production path (ensure_viewer) spawns a DETACHED process instead."}


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True)
    ap.add_argument("--import-runs", type=int, default=15)
    ap.add_argument("--quick", action="store_true")
    ns = ap.parse_args()

    started = time.strftime("%Y-%m-%dT%H:%M:%S%z")
    report: dict[str, Any] = {
        "label": "M1 BASELINE of current code (algoverse 0.2.0, branch architecture/v1) - measured on this machine",
        "started_local": started,
        "command": " ".join([Path(sys.executable).name, *sys.argv]),
        "hardware": hardware(),
    }
    import algoverse

    report["algoverse_version"] = algoverse.__version__
    report["import"] = bench_import(ns.import_runs if not ns.quick else 5)

    sizes = [50, 100, 200] if not ns.quick else [50]
    workloads = []
    for n in sizes:
        workloads.append(bench_traced(f"bubble_sort reversed n={n}", bubble_sort,
                                      lambda n=n: (reversed_list(n),), 3 if n <= 100 else 2, "visualize"))
    if not ns.quick:
        workloads.append(bench_traced("bubble_sort reversed n=500", bubble_sort,
                                      lambda: (reversed_list(500),), 1, "visualize"))
    workloads.append(bench_traced("binary_search n=1000 (target present)", binary_search,
                                  lambda: (list(range(1000)), 777), 5, "visualize"))
    workloads.append(bench_traced("fib(15) recursive (no list argument)", fib, lambda: (15,), 3, "visualize"))
    workloads.append(bench_traced("fib(15) recursive (no list argument)", fib, lambda: (15,), 3, "session"))
    workloads.append(bench_traced("bfs 15x15 grid dict graph", bfs, lambda: (grid_graph(15, 15), 0), 3, "visualize"))
    workloads.append(bench_traced("bfs 15x15 grid dict graph", bfs, lambda: (grid_graph(15, 15), 0), 3, "session"))
    report["workloads"] = workloads
    report["viewer_startup"] = bench_viewer_startup(5 if not ns.quick else 2)
    report["finished_local"] = time.strftime("%Y-%m-%dT%H:%M:%S%z")

    Path(ns.out).write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({k: report[k] for k in ("import", "viewer_startup")}, indent=1))
    for w in workloads:
        print(w["workload"], w["api"], w.get("traced_error") or
              f"untraced {w['untraced_ms']['median']:.3f} ms, traced {w['traced_ms']['median']:.1f} ms, "
              f"{w['slowdown_median_x']:.0f}x, {w['events']} events, {w['trace_bytes_compact_json']} B")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
