# M1 performance baseline: CURRENT code on the M1 laptop

> **Baseline of the existing implementation (algoverse 0.2.0: settrace + AST
> rewrite + `TraceArray`), measured on this machine on 2026-11-29 IST.**
> It is not a measurement of the proposed architecture, and it is not
> comparable 1:1 with the audit's numbers, which were taken on a Linux Xeon box.

Raw data: [`results-2026-11-29-hp-omen16-r7-7840hs.json`](./results-2026-11-29-hp-omen16-r7-7840hs.json)
(run 16:49:22 to 16:50:45 IST). Method and definitions: docstring of [`bench_m1.py`](./bench_m1.py).

Reproduce from the repo root:

```powershell
.venv\Scripts\python.exe benchmarks\m1-baseline\bench_m1.py --out benchmarks\m1-baseline\results-<date>-<machine>.json
```

## Machine

| Item | Value |
|---|---|
| Model | HP OMEN by HP Gaming Laptop 16-xd0xxx |
| OS | Windows 11 Home Single Language 10.0.26300 (64-bit) |
| CPU | AMD Ryzen 7 7840HS, 8 cores / 16 threads, max 3,801 MHz (reported) |
| RAM | 15.3 GB |
| GPU | NVIDIA GeForce RTX 4060 Laptop GPU; AMD Radeon 780M (integrated) |
| Power | On AC (Win32_Battery status 2), battery 100 %, plan "Razer Cortex Power Plan" |
| Python | CPython 3.13.11 (MSC v.1944, AMD64), in the dev venv |
| Repo | `<home>\Algoverse-dev` (not under OneDrive) |

Background load was not controlled (normal desktop session).

## Import and startup

| Metric | Median | Range | Runs |
|---|---|---|---|
| Bare `python -c pass` (venv) | 73.0 ms | 66.7-88.0 ms | 15 |
| `python -c "import algoverse"`, warm (pyc cached) | 218.3 ms | 200.3-258.0 ms | 15 |
| **Import overhead, warm (median difference)** | **145.2 ms** | | |
| `import algoverse`, pycache miss (`PYTHONPYCACHEPREFIX` = empty dir) | 775.0 ms | 745.6-829.0 ms | 5 |
| `-X importtime` cumulative for `algoverse` | 170.0 ms | 159.2-208.5 ms | 5 |
| Viewer: spawn `python -m algoverse.viewer` -> `/health` 200 | 532.2 ms | 522.6-598.3 ms | 5 |

Viewer startup used a non-detached child that the benchmark terminated; the
production path (`ensure_viewer`) spawns a detached process instead. The
"pycache miss" case does not flush the OS file cache, so it is not a true cold boot.
Browser launch, first render, replay/seek latency and frame rate were **not
measured** in M1 (no Studio exists; the embedded player rejects default v0.3 traces).

## Tracing workloads

Traced = `@visualize(write=False, open_player=False)` unless the API column
says `session` (`InstrumentationSession(control_flow=True).run`). Untraced
per-call time is the median of 21 samples, each looping k fresh inputs.

| Workload | API | Untraced (median) | Traced (median, runs) | Slowdown | Events | Trace JSON (compact) | tracemalloc peak | Capture rate |
|---|---|---|---|---|---|---|---|---|
| bubble sort, reversed, n=50 | visualize | 0.120 ms | 122.9 ms (3) | 1,024x | 5,058 | 0.44 MB | 2.2 MB | 41k ev/s |
| bubble sort, reversed, n=100 | visualize | 0.502 ms | 493.6 ms (3) | 983x | 20,108 | 1.77 MB | 8.7 MB | 41k ev/s |
| bubble sort, reversed, n=200 | visualize | 1.642 ms | 1,832.8 ms (2) | 1,117x | 80,208 | 7.13 MB | 34.9 MB | 44k ev/s |
| bubble sort, reversed, n=500 | visualize | 12.53 ms | 10,801.8 ms (1) | 862x | 500,508 | 45.4 MB | 221.2 MB | 46k ev/s |
| binary search, n=1000 | visualize | 0.0030 ms | 2.4 ms (5) | 796x | 96 | 15 KB | 0.12 MB | 40k ev/s |
| `fib(15)` recursive (int argument) | visualize | 0.102 ms | **refused: `TraceError`** (list/tuple argument required) | - | - | - | - | - |
| `fib(15)` recursive | session | 0.104 ms | 116.5 ms (3) | 1,126x | 29,597 | 2.10 MB | 12.5 MB | 254k ev/s |
| BFS, 15x15 grid, dict graph | visualize | 0.076 ms | **refused: `TraceError`** | - | - | - | - | - |
| BFS, 15x15 grid, dict graph | session | 0.069 ms | 588.8 ms (3) | 8,553x | 13,892 | 1.07 MB | 6.0 MB | 24k ev/s |

Notes:

- Pretty-printed JSON (`indent=2`, the format `Trace.save` writes) is about
  2x the compact size (e.g. 13.9 MB at n=200, 87.5 MB at n=500; see raw JSON).
- n=200 already exceeds the bundled viewer's caps (50,000 events, 2,000,000
  bytes: `viewer/service.py:33-34`).
- Sub-microsecond untraced times (binary search) carry large relative error;
  treat the slowdown there as an order of magnitude.
- Traced runs of the `session` API also suffer the transparency bugs in
  `tests_gate/README.md`; these timings describe today's behaviour, not a
  correct tracer.

---

Local paths in this file are redacted: `<repo>` is the checkout, `<home>` the user's home folder.
