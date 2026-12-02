# M5 evidence (box, inspected 2026-12-02 00:30 IST)

Playwright PNGs (`m5-<workload>-{start,middle,end}-{dark,light}.png`) and
recordings (`recordings/m5-<workload>-play.webm`). Recordings cover the full
e2e run (seek, theme toggle, then a 4x playthrough for workloads flagged
`record`). Inspected by opening the PNGs and by ffmpeg frame grabs from the
webms.

## Workloads (what is actually drawn)

| name | program | scene | notes after visual inspection |
|---|---|---|---|
| linked | `examples/m5/linked_list.py` | engine: linked list | Pointer labels (head/tail/node) and gold link highlight are clear. Empty secondary `LIST · OUT` panel still reserves space (layout boxes are fixed for seek stability). |
| stackqueue | `examples/m5/stack_queue.py` | engine: stack + queue | Stack (top highlight) and queue (front/back) read well. Empty `LIST · SERVED` also reserves space mid-run. |
| calls | `examples/m5/call_stack.py` | engine: call stack | Full-width frames, top frame highlighted, args visible. Source highlight often lands on `def ways` rather than the call site (frame-enter location). |
| graph | `examples/m5/graph_dfs.py` | engine: graph + stack | After contrast work: idle = muted ring, frontier = solid indigo fill, visited = slate fill + lighter stroke, current = mint. Roles match the stack. `Visit "A"` names the node. |
| tree | `examples/m4/tree_insert.py` | engine: tree + call stack | Uses the canvas better than M4. Done no longer gold-rings every node. |
| table | `examples/m4/table_fill.py` | engine: matrix | Cell fill narration is correct. Caption no longer repeats `TABLE · TABLE`. |
| tour | `examples/m4/structures_tour.py` | engine: heap + list + stack | Multi-structure. Empty heap at the end still occupies its reserved mid-run space. |
| shift | `examples/m5/insertion_shift.py` | array (M2/M3 bars) | Chosen as the array scene (insertion + dedup). End sentence is `Done · list is sorted` because in-place writes were observed and the result is nondecreasing. |
| string | `examples/m5/string_scan.py` | array (hits list) | **Not a character-level string view.** The array scene follows the `hits` index list. End sentence is `Done` (no false "sorted" claim on an append-only result). Specialised string layout is not in the engine yet. |
| set | `examples/m5/set_unique.py` | array (order list) | The set is recognised but the array scene follows `order`. Specialised set panel is not in the engine yet. |
| map | `examples/m5/map_count.py` | generic | Meaningful generic view: word tiles + `freq` key→value rows, "UPDATE" badge, `Set freq["may"] = 1`. Map is recognised; there is no specialised map engine panel. |
| generic | `examples/m5/generic_points.py` | generic | Custom `Point` object, pair tiles for `path`/`trail`, attribute highlight on `Set self.x = 1`. This is the fallback, not a placeholder. |

## Seek / FPS (box Linux, measured)

See `benchmarks/m5/results-box-m5.json`.

- 1,020,264-event trace (`list(range(170000))` then in-place `a[i]+=1`):
  checkpointed `Replay.seek` **p50 0.647 ms, p95 1.219 ms, max 4.587 ms**
  (400 random targets, checkpoints every 2048). **Meets the 16 ms p95 target.**
  Checkpoint walk 1887 ms; recognise 1157 ms (170,000 ops).
- `Engine.plan` walks every event even when `maxSteps` caps pushed steps, so
  engine construction on this 170k-write program did not finish in 5+ minutes.
  `sceneAt` was therefore measured on representative fixtures, not the 1M-event
  increment loop: p95 0.03–0.12 ms (tour/tree/graph/table).
- Interpolate only (CPU, no paint): 2,000 marks p95 **0.623 ms** (~1605
  theoretical FPS); 50,000 marks p95 **36.86 ms** (~27 theoretical FPS).
  **60 FPS at the 50k Canvas budget is not met** for interpolate alone.
  Representative M5 scenes have **13–49 marks**, well inside the SVG budget.

M5 E2E on the box (Python 3.13.5, Playwright): **12/12 passed**.
Engine unit tests: **5/5** (125 traces, 12,514 scenes, linear == random seek
== reverse; all ADR-0006 primitives from real programs).
