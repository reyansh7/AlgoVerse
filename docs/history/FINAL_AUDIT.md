# AlgoVerse 0.2.0: release audit (2026-12-11)

> **Superseded** by `RELEASE_READINESS.md` (2026-12-14). This is the earlier audit, kept as history.

## Verdict

**NO-GO** for a public "Python, C++ and Java" release today. **Python alone is close.**

Blockers:

1. **Nothing is committed or pushed**, so CI has not run on this tree, and the full verification has not
   been run once on the final code.
2. **C++ and Java are verified on Windows only.** Linux has no verification for them (the WSL Ubuntu
   has no compiler, debugger or JDK; Docker was not running). macOS is not verified at all.
3. **C++ is very slow** (16 to 26 s for programs that run in 0.2 s). Usable only on small inputs.

Not blockers, but decide before publishing: no `Solution`-only harness for C++/Java; the other six
languages ship as experimental.

## Health

Pipeline: language tracer → IR v1 `.avtrace` → `packages/trace` engine → Studio (Vite, built into the
wheel) → local hub. The architecture is sound and was kept. No new runtime dependencies. The wheel
has no third-party Python dependencies.

## Verification on the final tree

**No single run has covered the final tree.** That run was started and then stopped by the system for
low memory, with the Python suite barely begun. The figures below are the latest result of each check.

| Check | Result | Changed since that run |
|---|---|---|
| Full Python suite | 587 passed, 2 failed, 10 skipped, 6 xfailed | Adapter and checker fixes. The 2 failures (TypeScript cache) are fixed and that file passes (17 with the adapter tests). **Full suite not re-run.** |
| Targeted adapter and regression tests | 44 passed | Nothing in the adapters they cover |
| Benchmark, 150 programs | C++ 44/44, Java 44/44, Python 62/62 | Python SDK unchanged. The first pass had one Python failure from a checker mistake; Python was re-run (62/62). |
| Engine tests | 327 passed | Nothing |
| Studio type check | clean | One engine file (heap caption). The Studio build succeeded after it; **type check not re-run.** |
| Architecture gate | clean (101 files, 2 allowlisted) | Same engine file; **not re-run** |
| Schema documents | 37/37 | Nothing relevant |
| Wheel clean install (Windows), Linux Python run | passed | Studio bundle rebuilt afterwards (row spacing, heap caption); Python code unchanged. **Rebuild the wheel before shipping.** |
| Embed drift check, `npm audit` | not run | |

The starting baseline of the full Python suite was 18 failures.

Benchmark method (`benchmarks/unseen`): each of 150 programs is run untraced and traced. Checked:
identical stdout, stderr and exit status; every event valid against the IR schema; `complete`; call
count of the tracked function; its last return value; final array contents; `seq` increasing; every
reference announced before use; `old` values matching replayed state; frames pairing.

What it does not check: every intermediate value against an independent oracle, and the animation of
each program (Studio was inspected in a browser for a handful of recordings only). The programs were
written during this work and bugs were fixed against them, so they are now regression coverage, not an
unseen sample.

## Defects found and fixed in this effort

Correctness and honesty:

- Java: passed arrays became second objects (aliasing lost); arguments and returns violated the
  schema; containers were silently cut at 32 elements; recursion frames collapsed; user objects were
  not recorded.
- C++: recursion and `return f(...)` lost frames or return values; template calls were not traced;
  struct pointers were read as arrays (invented data); vector members leaked placeholder ids; long
  containers, arrays and strings were dropped or cut while reporting `complete`; a trace with no
  observed lines could claim `complete`; the compile cache reused binaries across paths and then
  traced nothing.
- Schema: three adapters emitted a nonexistent `snapshot` operation, a bad exception shape and an
  `exit` outcome.

Program behaviour parity:

- `algoverse run` swallowed Python tracebacks and `sys.exit("message")`.
- C++: debugger records leaked into stdout, newlines were added or doubled, stderr was interleaved
  into stdout, fatal signals changed the exit status.
- TypeScript compile failed under tsc 7 below a `tsconfig.json`.

Studio: overlapping panel titles, `<module>` as page title, misleading chips for containers,
"Extract ? from the heap", clipped cards, a missing pointer.

## Performance

| Program | Untraced | First run | Repeat |
|---|---|---|---|
| Python quick sort / Dijkstra | 0.08 / 0.06 s | 0.17 / 0.15 s | 0.15 / 0.14 s |
| Java quick sort / Dijkstra | 0.13 / 0.15 s | 4.2 / 4.3 s | 3.6 / 3.8 s |
| C++ quick sort / Dijkstra | 0.21 / 0.25 s | 16.5 / 24.6 s | 16.1 / 26.0 s |

- The one before/after figure: the legacy C++ adapter test went from over 300 s to about 96 s
  (chunked GDB reads).
- Raising the container cap from 32 to 256 made C++ slower on container-heavy programs (benchmark
  median 13.5 s → 15.5 s, three in parallel).
- C++ time is dominated by one GDB/MI round trip per value. The Windows GDB used here has no embedded
  Python, so batching inside the debugger was not available.
- Memory use was not measured.

## Installation and publication

- `scripts/verify_wheel.py` installs the wheel into a clean environment outside the checkout without
  Node, on Windows. Linux: wheel contents ran all 62 Python programs on CPython 3.14.4 (output and
  completeness compared; not a `pip install`, because that Python has no `ensurepip`).
- `requires-python` is now `>=3.11`, matching the tracers.
- README rewritten with measured numbers and screenshots from this build.
- Not done: PyPI name check, tagging, publishing. The `Documentation` URL in `pyproject.toml` points
  at the `architecture/v1` branch.

## Known limitations

- C++ pointer structures reachable only from globals are not drawn.
- Constructors can show not-yet-initialised pointer members as opaque for a step.
- On Linux/macOS a C++ program killed by a signal reports `128+n`, not "killed by signal". Untested.
- Python 3.11 records no `call.native` for module functions such as `heapq.heappush`.
- Long strings in Python and Java are marked `trunc` but do not make the trace incomplete.
- A never-ending program is not stopped, and killing it loses the recording.
- Studio: rapid clicks on "Next" are absorbed while a step animates; the tree's "detached node"
  footnote can overlap the card edge.
- C#: program stderr appears on stdout. TypeScript: `fs` types are missing. (Deferred languages.)

## Security

The local hub and token model were not changed or re-audited beyond its existing tests. Tracing is not
a sandbox: traced code runs with the user's permissions, and this is documented. Debugger commands
built from source text use identifiers matched by `\w` and quoted file names.

## To reach GO

0. Re-run, on the final tree: full pytest, the 150 programs, `tsc`, the architecture gate, embed drift,
   `verify_wheel.py`.
1. Commit in reviewable pieces and run CI (`ci.yml`, `trace-conformance.yml`) on all three platforms.
2. Run `benchmarks/unseen/run.py` on Linux with g++/gdb/JDK; decide what to claim for macOS.
3. Decide whether C++ at today's speed ships as "beta".
4. Or release Python first and label C++ and Java beta.
