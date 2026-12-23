# Engine handoff

Checkpoint on `codex/engine-studio` for a cloud agent. Parent of this work is `1d30531`. Published beta `v0.2.0b1` is `164b807`. Do not merge into `main`, retag, or publish to PyPI. Do not rewrite the public README.

Worktree version is `0.2.0b1` in both `sdk/python/pyproject.toml` and `algoverse.__version__`. An install that reports pip metadata `0.2.0` is not this tree.

## Architecture

```
user source
  -> language adapter (Python sys.monitoring, Java JDI, C++ GDB/MI)
  -> IR v1 NDJSON .avtrace
  -> analyse() in packages/trace/src/ir1/semantics.ts   (product timeline)
  -> Engine.plan in packages/trace/src/ir1/engine/engine.ts   (structure scenes)
  -> Studio (studio/src, built into the gitignored sdk/python/algoverse/_studio)
```

`analyse()` chooses the scene. A single numeric array, including a read-only array passed into a non-entry function, uses the array scene. Graph labels apply only when `step.scene === "graph"`. The engine plans multi-structure scenes. There is no algorithm-name branch. The gate is `node scripts/check-no-algorithm-branching.mjs` (106 files clean, 2 allowlisted exceptions: `serializer.ts` `bubble_sort` in an error string, `execution.ts` `knapsack` in the frozen Playground schema).

A trace must not invent a value. Any `gap` means `complete: false`, except C's documented `unsupported` / `events` note. stdout, stderr, and exit status must match the untraced program.

## What is implemented

Already in `1d30531`:

- Decisions that do not mutate state stay on the timeline. Raw grain keeps every recorded event, plus the Finished sentinel (not an extra event).
- Java `x.attribution` on `obj.new` / `obj.mut` records an observation interval. TypeScript does not read that field.
- Studio grain protocol is `{type:"grain", grain}`. Hub TypeError / failed fetch / ECONNREFUSED means the hub is down. HTTP 404 means the hub is up and the session is gone.
- Captured stdout and stderr are shown. The finished step points at where execution ended.

In this checkpoint, on top of `1d30531`:

| Change | Where |
| --- | --- |
| Causal line for a `var.set`: the observed stop is kept when that line assigns the name; otherwise the newest earlier stop in the frame that assigns it; if exactly one source line between the stops assigns it, that line; if two or more do, keep the observed line | `packages/trace/src/ir1/attribution.ts` |
| Read-only numeric argument of a non-entry function selects the array scene. An unchanged min/max is its own Keep step when no store of that name is within 2 sequence numbers. A window of 4 hid the real unchanged max | `packages/trace/src/ir1/semantics.ts`, `recognize.ts` (`explainAssignment`) |
| Loop bounds of a subscripted iterator are cursors. Renaming the variables still works. An accumulator is not a cursor | `packages/trace/src/ir1/cursors.ts` |
| Repeated stores of the same variable are not merged. Six `count++` stay six steps. Different names on one line may still share a step | `semantics.ts` `analyseArray` |
| `Inspect edge`, `Visit node`, `Discover node`, and `Build path` only when `scene === "graph"`. Other scenes use `step.label` or Read / Assign / Update / Keep | `studio/src/App.tsx` `operationTitle` |
| Arrow keys still step playback when the focused control is the file input | `studio/src/App.tsx` |
| A scene smaller than 45% of the frame is not scaled up to fill the stage | `studio/src/marksRender.tsx` `contentViewBox` |
| Dist path uses `fileURLToPath`. This was the only remaining `URL.pathname` conversion | `studio/scripts/check-dist.mjs` |
| Hub launch drops `DETACHED_PROCESS` so `CREATE_NO_WINDOW` is not ignored. `CREATE_NEW_PROCESS_GROUP` and job breakaway stay. Traced programs and debugger children are not launched this way | `sdk/python/algoverse/runtime/hub_client.py` |

Java `Main.java` at the repo root (not committed; it is a local program) traced to 75 events and printed `2`. Semantic playback is 26 steps. At the unchanged maximum the sentence is `farthest stays 4. i + nums[i] = 2 + 1 = 3, farthest is 4; max keeps 4.`, the highlighted line is 13, and the operation title is `Keep`. `l = r + 1` is highlighted when `l` becomes 3. The second `int farthest = 0` inside the `while` makes the next maximum say it was 0, which matches the source. `main` continues after `jump` returns, so the finished step must not claim that `main` returned 2.

## Verified

| Check | Result |
| --- | --- |
| `packages/trace` `npm test` | 359 passed, 0 failed, after the grouping change |
| `sdk/python` `pytest tests_gate/test_security_hub.py -q` | 17 passed |
| `node scripts/check-no-algorithm-branching.mjs` | 106 files clean, 2 allowlisted exceptions |
| `studio` `npm run build` | typecheck, Vite, `check-dist`, copy into gitignored `_studio`. Last bundle `index-0DmLjRV6.js` |
| Playwright `studio/e2e/causal-line.spec.ts` | 1 passed in 14.3s against that bundle, with `PW_CHANNEL=chrome`. Screenshot `studio/test-results/java-jump-keep.png` is gitignored |

The Playwright spec skips when `Main.java` is absent, so CI does not require that local file or a JDK. The unit coverage of the same rules is `packages/trace/src/ir1/attribution.test.ts`.

Not run for this checkpoint: full `sdk/python` pytest, the 150-program benchmark, clean-install, wheel, and the remote GitHub checks.

## Known weaknesses

- The index span is the min-to-max of every cursor, so `farthest` stretches it past the scan range `[l, r]`.
- The source pane wraps a long `for` line. There is no persistent scalar inspector.
- A numeric array still defaults to vertical bars. Cells are not a user-selectable representation.
- The viewBox floor stops a tiny scene from becoming a banner. It was not re-checked on the Python recording that showed a giant `LIST` before the array existed.
- Python window semantic playback was 146 steps for 326 events and may include per-character noise. No window span is drawn.
- Python farmland was 45 semantic steps. Java farmland and Java minimum window were not retraced on this commit. Neither was an equivalent C++ program.
- Compound conditions are not one explanation. Short-circuit is only partially recognised. A rejected candidate is a step when a comparison or an unchanged assignment was recorded, not for every loop iteration that lacks a store.
- Pointers are static marks. They do not glide except where the same mark id moves between engine frames. Matrix coordinates are the active cell only.
- Reduced motion no longer crossfades two array SVGs. There is no general animation vocabulary for range motion, rejection, or coordinated structures.
- Session provenance (source commit, IR version, engine build, Studio asset hash) is not shown.
- Interactive stdout timing was not investigated.
- `x.attribution` on Java object events is still unread by the TypeScript engine. Scalar attribution uses `causalLoc` instead.

## Acceptance gates

None of these are verified. Do not mark one verified from unit tests alone.

| Gate | Status |
| --- | --- |
| Algorithm-specific handlers | Gate clean. Keep it that way |
| Fabricated execution evidence | Rule holds. No new proof across languages |
| Incorrect specialised labels on a validation corpus | Array-versus-graph label fixed. No corpus run |
| Unreachable recorded events | Raw grain keeps them, by construction in `1d30531`. Not re-proved in the browser |
| Oversized structure placeholders | Partial viewBox guard. Not browser-proved |
| Causal source mismatches on supported cases | Java jump keep-step proved in one Playwright run. Other programs not run |
| State equivalence across playback modes, reverse, and seek | Not run |
| Cross-language semantic parity where evidence exists | Not run. Python and C++ Next Round were different builds and different loop styles |
| Pointer and relationship correctness | Cursors exist. Spans and lifetimes are wrong or missing |
| Animation quality in the browser | One reduced-motion screenshot. Not a playback review |
| Unfamiliar-program generalisation | 150-program benchmark not run |
| Existing required CI checks | Not run. Do not bypass branch protection |

## Remaining work, in dependency order

1. Rebuild Studio after every engine or UI change. Playwright serves `studio/dist`, not the Vite dev server. `_studio` is gitignored, so a fresh clone has no viewer until `npm run build` in `studio/`.
2. Separate the drawn scan range from other cursors. Use the loop bounds only. Apply the same span primitive to a string window and a matrix coordinate. Evidence from values and source structure, never from variable names.
3. Give relationships an identity, scope, and invalidation rule. Keep a pointer while it is valid. Do not treat every integer as an index. Repeated equal elements need element identity, not value identity.
4. Teach the step planner to keep one iteration, one comparison, and one rejection as their own semantic steps. Do not group by source line. Raw, Detailed, and Semantic must seek to the same event.
5. Present a compound condition from recorded operands: nested index, relational result, conjunction, short-circuit when an operand was not evaluated. Do not re-execute user code.
6. Choose a representation from the structure and the operation. Indexed scans default to cells. Bars are an explicit switch and must keep the same pointers.
7. Studio: optional wrapping, a scalar inspector, stable layout, and a final summary that separates return value, stdout, stderr, and exit status.
8. Record equivalent Python, Java, and C++ programs on this commit before blaming an adapter. Compare semantic operations, not raw event counts. Do not invent debugger events the adapter did not observe.
9. Add session provenance: package version, git commit, IR version, Studio asset hash.
10. Retrace farmland `[[1,0,0],[0,1,1],[0,1,1]]` and minimum window `ADOBECODEBANC` / `ABC` on Java, plus the local Java jump, and compare with Python. Expected results stay `[[0,0,0,0],[1,1,2,2]]`, `BANC`, and `2`. Do not invent a jump path.
11. Run full pytest, the 150-program benchmark, packaging, and a clean install. Open or update a draft PR only when those are green. Do not merge.

## Recommendations from the independent architecture review

The 2026-12-15 review (Java Jump Game II, Java minimum window, Java farmland, Python and C++ Next Round) is the source of the remaining work. Its recommendations:

- Fix the layer that is wrong. A bad label, a missing comparison, or a faded array is not an algorithm handler.
- Classifiers need evidence requirements, positive tests, negative tests, and a generic fallback. An array of integers is not a graph.
- Group steps by control flow and data dependence. Accepted and rejected iterations both matter. A computation that does not store a new value still happened.
- Relationships come from subscripts, loop bounds, and values. They do not come from names such as `left`, `farthest`, or `count`.
- Language adapters may differ in event counts. The shared engine must explain equivalent operations the same way when the evidence exists: increment, indexed read, conjunction, min/max, append, iteration.
- Reproduce equivalent programs on one commit before calling a difference a language bug. The Python Next Round video and the C++ screenshot were not that comparison.
- Do not add `CREATE_NO_WINDOW` to every subprocess. It breaks interactive programs and debugger children. The hub was the process whose flags conflicted.
- `fileURLToPath` everywhere a `file:` URL becomes a filesystem path. Spaces, Unicode, `%`, OneDrive, and other drive letters still need a test beyond this machine's path, which contains no space.
- Browser playback is the acceptance test. Unit tests and a typecheck are not.
- No LLM, no fabricated values, no expected-output animations, no public README rewrite during this work.

## Commands

PowerShell. The toolchain path is this machine's; a cloud agent needs its own compilers and `ALGOVERSE_OPEN=0`.

```powershell
$Root = "<repo>"  # adjust to your checkout
Set-Location $Root
$env:ALGOVERSE_TOOLCHAIN_DIR = "<home>/Algoverse-m2-staging/toolchains"
$env:ALGOVERSE_OPEN = "0"
$env:PYTHONPATH = Join-Path $Root "sdk\python"

node scripts/check-no-algorithm-branching.mjs
Push-Location (Join-Path $Root "packages\trace"); npm test; Pop-Location
Push-Location (Join-Path $Root "sdk\python"); python -m pytest -q; Pop-Location
Push-Location (Join-Path $Root "studio"); npm run build; Pop-Location
$env:PLAYWRIGHT_BROWSERS_PATH = "$env:LOCALAPPDATA\ms-playwright"
$env:PW_CHANNEL = "chrome"
Push-Location (Join-Path $Root "studio")
npx playwright test e2e/causal-line.spec.ts
Pop-Location
# Tracked fixture (also used by CI): studio/fixtures/java-jump/Main.java
python -m algoverse run --no-open --save "$env:TEMP\trace.avtrace" (Join-Path $Root "studio\fixtures\java-jump\Main.java")
```

`python -m pytest -q` from `sdk/python` is about 10 minutes. `python benchmarks/unseen/run.py` is the 150-program check. Studio tests that import the engine use the TypeScript source; the product the user sees is the last `npm run build`.

## Left uncommitted on purpose

- Root `Main.java` scratch copies (the tracked fixture is `studio/fixtures/java-jump/Main.java`), `test_algo.py`
- `sdk/python/tests_gate/test_repeated_library_call.py`
- `PERFORMANCE_REPORT.md`
- `benchmarks/unseen/results.json`, `benchmarks/fresh/results.json`
- `docs/architecture/m6-evidence/*`
- `.java-attribution-check/`
- `studio/dist/`, `studio/test-results/`, `sdk/python/algoverse/_studio/` (gitignored build output)

Do not revert those. Do not commit them as part of the engine work.

---

Local paths in this file are redacted: `<repo>` is the checkout, `<home>` the user's home folder.
