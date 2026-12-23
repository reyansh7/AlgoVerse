# M3 evidence (slice 2: overhead, attributes, limits, timeout)

Machine: HP Omen 16, Ryzen 7 7840HS, Windows 11, CPython 3.13.11 (worktree
venv), Node 22.13.1, installed Chrome via `PW_CHANNEL=chrome`. Captured
2026-11-29 ~19:30 IST from `<home>\Algoverse-dev` (architecture/v1).

## Overhead before / after (same harness, `benchmarks/m2/bench_m2.py`)

| Workload (laptop) | M1 `visualize` | M2 (e7dc4a5) | M3 slice 2 | Events | Capture rate |
|---|---|---|---|---|---|
| bubble reversed n=200, `detail="structure"` | n/a | 323x (379 ms) | **165x (194 ms)** | 59,924 | 310k ev/s |
| bubble reversed n=200, default (`lines`) | 1117x | 517x | **261x (325 ms)** | 139,947 | 431k ev/s |
| bubble reversed n=500, default | 862x | 580x | **308x (2.47 s)** | 874,976 | 355k ev/s |
| fib(15) recursive | refused | - | 330x | 7,899 | |
| bfs 15x15 dict graph | refused | - | 610x | 6,303 | |

Raw: `benchmarks/m2/results-2026-11-29-hp-omen16-r7-7840hs-m3.json` (M2:
`results-2026-11-29-hp-omen16-r7-7840hs.json`). Hub spawn->healthy 219 ms;
first rendered step 648 ms after process spawn (`perf-first-step.json`).

Roadmap M3 targets: capture >= 300k events/s: **met** (310k structure, 431k
lines). Bubble n=200 structure <= 20x: **missed** (165x). This workload swaps
on every compare, so it records 59,924 exact events for 1.2 ms of untraced
work; with one Python dict per event the floor is about 50-60x on this
machine (box ablation: callbacks alone 15x, hinted diff with event
construction disabled 51x). Reaching 20x needs fewer events (coarser
structure IR) or native capture, which needs an ADR (Rust rule: only with a
profile showing an end-to-end win).

What changed (all exact; no event is dropped):
- slot hints: a statement like `a[j], a[j+1] = a[j+1], a[j]` is analysed
  once (AST + bytecode); at run time only the written slots are compared
  (index names must hold exact ints, container an exact registered list of
  unchanged length), else the full identity diff runs. A test proves the IR
  is identical with and without hints on 4 programs x 2 detail levels.
- exact-int fast paths for `var.set` and slot values; shared per-line `loc`.

## Screenshots (Playwright, real pipeline)

- `objects-{start,middle,end}-{dark,light}.png`: `examples/m3/lru_cache.py`,
  a plain class; attributes and containers held in attributes, reconstructed
  from the instance `__dict__` without running user code.
- `generic-end-light.png`: key/value rows now share one column grid.

Full sets (all workloads, webms): `<home>\Algoverse-m2-staging\evidence-m3\`
and box `/workspace/algoverse-m3-shots/{laptop,box}/`.

## Slice 3 (2026-11-29 ~20:15 IST, laptop)

- `objects-*.png` re-shot after nested-container visuals: `.order` is a tile
  row with indices, `.store` a row of key -> value chips (same identity rules
  as top-level containers; mutated row highlighted with its op). The current
  operation pill now names the event ("Set attribute", "Append", "Return").
- `objects-middle-dark-py311.png`: the same step (43/85) recorded by the
  settrace backend on CPython 3.11.9 (same step count, same state).
- binary_search n=1000: 1.21 ms traced (383x) vs 5.50 ms in slice 2; see
  PROGRESS.md for the cause and the bubble-sort A/B.

---

Local paths in this file are redacted: `<repo>` is the checkout, `<home>` the user's home folder.
