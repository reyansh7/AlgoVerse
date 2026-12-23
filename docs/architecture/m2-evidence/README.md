# M2 evidence (walking skeleton)

Everything here was produced by Playwright against the real pipeline
(`python examples/m2/*.py` -> sys.monitoring tracer -> stdlib hub -> prebuilt
Studio served by the hub; no Vite/Node server at runtime). No mockups.

Machine: HP OMEN 16 (AMD Ryzen 7 7840HS, 16 GB, Windows 11 26300, CPython
3.13.11, Node 22.13.1), worktree `<home>\Algoverse-dev` on
`architecture/v1`, 2026-11-29 IST. Browser: Playwright 1.65.1 driving the
installed Google Chrome (`PW_CHANNEL=chrome`, because the bundled Chromium
build for 1.65.1 is not downloaded on this laptop).

## Files

| File | What it shows |
|---|---|
| `bubble-{start,middle,end}-{dark,light}.png` | in-place bubble sort (n=20); middle = a swap step with the dashed arc |
| `bfs-{start,middle,end}-{dark,light}.png` | BFS over `dict[int, list[int]]` (6x5 grid with walls): frontier, visited, current, path |
| `failure-{start,middle,end}-{dark,light}.png` | `failing_index.py`: last valid state kept, red line 15, fault strip marking `values[i + 1]` -> ghost slot 5 beyond 5 items |
| `failure-inspector-dark.png` | the failed session after a page reload (program already exited, hub still up), inspector open |
| `generic-{start,middle,end}-{dark,light}.png` | `run_length.py` (unseen algorithm): composed objects (list of pairs, dict, scalars); end = final state after return |
| `live-while-running.png`, `live-playback.webm` | steps rendered while the program is still running (test fixture with a 0.6 s sleep per pass, a test aid) |
| `perf-first-step.json` | spawn -> production `webbrowser.open` request -> first rendered step, 5 runs |

Larger recordings (not committed, size): `playback-verify-bubble.webm`,
`playback-verify-bfs.webm` in `<home>\Algoverse-m2-staging\evidence-laptop\`
and on the box in `/workspace/algoverse-m2-shots/laptop/`.

## Acceptance criteria (roadmap M2) - status

| AC | Status | Evidence |
|---|---|---|
| 1 Real execution | met | `examples/m2/bubble_sort.py`, `bfs_grid.py`; `tests_gate/test_trace_m2.py` |
| 2 Transparency | met for `trace` | every `tests_gate` test parametrised with `[trace]` passes; the 51 failures are the legacy `visualize`/`session` tracers (M1 baseline, unchanged) |
| 3 Live SSE | met | `e2e/live.spec.ts` (step >= 1 rendered before exit), `tests_gate/test_live_sse.py` (Last-Event-ID resume, no dupes) |
| 4 Security | met | `tests_gate/test_security_hub.py` (9 contract tests ported + idle-exit test) |
| 5 Provenance | met | step `p` = weakest evidence used (observed > reconstructed > inferred); `ir1.test.ts` asserts no step claims stronger provenance than its evidence, swaps/writes/compares are `reconstructed`, errors `observed`, graph role steps `inferred`, compares need branch/compare evidence, zero producer `inferred` events. Shown in the inspector "Evidence" tab, not on the hero sentence |
| 6 Seekable animation | met | `playback.spec.ts` (linear == reverse == 25 random seeks, >= 4 distinct animation frames per step, source line synced to the step's evidence loc), `ir1.test.ts` timeline property tests on 8 traces |
| 7 Screenshots/recordings | met | this folder |
| 8 Tests green on Windows + Linux | met (Linux = box copy, not GitHub CI) | see PROGRESS.md |
| 9 Measured | measured; **slowdown target missed** | `benchmarks/m2/results-2026-11-29-hp-omen16-r7-7840hs.json` |

## Benchmarks (laptop, same harness as M1: `benchmarks/m2/bench_m2.py` reuses `bench_m1.py`)

| | M1 (`visualize`) | M2 (`trace`) |
|---|---|---|
| `import algoverse` (warm, median) | 218 ms | 206 ms (unchanged: legacy eager imports, ~139 ms over bare python) |
| hub / viewer spawn -> healthy | 532 ms | 232 ms |
| trace start -> hub ready / browser request / first POST | n/a | 252 / 252 / 266 ms |
| spawn -> browser request / first rendered step (Playwright, 5 runs) | n/a | 577 ms / **661 ms** (target first step <= 1 s after first event: met) |
| bubble n=200 slowdown, default detail | 1117x | 517x (18.4 MB NDJSON, 1.47 MB gzip) |
| bubble n=200 slowdown, `detail="structure"` | n/a | **323x (target <= 50x: MISSED)** |
| bubble n=500 | 862x | 580x |
| BFS 15x15 / fib(15) | refused by M1 | 484x / 406x |

Slowdown is dominated by per-line Python callbacks plus the per-mutating-line
identity diff and per-event dict creation. Rust is not added: no laptop profile
yet shows that a native core would win end-to-end (ADR-0012); M3 owns
the overhead work (structure-only mode without LINE events, cheaper diffs).

## Failure behaviour (terminal)

```
algoverse: ERROR IndexError: list index out of range  (in traced function pairwise_gaps)
algoverse:   File "...examples/m2/failing_index.py", line 15, in pairwise_gaps
algoverse:      15 | gaps.append(values[i + 1] - values[i])  # bug: the last i has no i + 1
algoverse:         |             ^^^^^^^^^^^^^
algoverse:   confirmed (observed): IndexError raised at line 15; 32 events recorded up to the failure (complete)
algoverse:   locals on this line (observed in the failing frame): gaps = [5, 1, 6, 7]  values = [3, 8, 9, 15, 22]  i = 4
algoverse:   heuristic (re-evaluated from those locals, may be wrong): values[i + 1]: index i + 1 == 5, but len(values) == 5 (valid 0..4)
algoverse:   Studio (still running, shows the history and last state): http://127.0.0.1:<port>/#session=...&token=<hidden: use trace.last.url>
algoverse:   recording preserved: algoverse.trace.last  (trace.last.save('run.avtrace') to keep it)
algoverse:   the original traceback follows (Algoverse adds one frame: algoverse/tracing/api.py wrapper)
Traceback (most recent call last):
  ... (unchanged Python traceback)
```

No user `__repr__`/`__str__`/`__len__`/`__eq__` runs (tested); colour only on
a TTY without `NO_COLOR`/`CI`; token hidden off-TTY; `ALGOVERSE_QUIET=1`
silences it.

---

Local paths in this file are redacted: `<repo>` is the checkout, `<home>` the user's home folder.
