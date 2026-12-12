# Completion plan: release goal audit

Written 2026-12-12 against `architecture/v1` at `c54d271` (gated tree `9cf92af`, plus the CI shard commit).
Logs are in the session scratchpad `gate/` folder unless a path says otherwise. "Not verified" means not run.

Constraints for this plan: local commits only, no push; `test_algo.py`, Docker and `.wslconfig` are not touched;
one heavy job at a time; tests first; no hard-coded algorithms; no weakened or skipped tests; no changed benchmark expectations.

## Audit of the seven criteria

| # | Criterion | Now | Evidence | Gap |
|---|---|---|---|---|
| 1 | Unseen programs: 30+ per language, written fresh, match native stdout and exit code | PARTIAL | `bench/*.log`: 150/150 (py 62, cpp 44, java 44) on `9cf92af`. | The existing set was not written for this goal. A fresh author must write 30+ per language across the 15 listed categories (incl. stdin, classes, several structures at once). Not run yet. |
| 2 | Truthful traces per category x language vs independent ground truth | PARTIAL | `oracle.log`: 30/30 (10 per language). `test_trace_fidelity` etc. pass. | 15 categories x 3 languages = 45 cells; oracle covers 30 programs, not mapped to categories. Needs a category x language matrix with independently derived expectations, plus a generic-view check for unrecognised structures. |
| 3 | Studio renders every category, synced, no overlap or clipping or console errors at 1280x720 and 1920x1080, screenshots saved | PARTIAL | `e2e.log`: 39/39 (footnote overlap, m5 scenes, axe, 360px). | No spec runs every category at both resolutions, none asserts zero console errors across the run, screenshots are not saved per category. |
| 4 | Debugger: step fwd/back, seek, breakpoints, variables and call stack, jump to failing line (compile error, exception), expected-vs-actual output, stop infinite loops and oversized traces | PARTIAL | Step/seek/back: `playback.spec.ts`. Call stack and variables: m4/m5 specs. Failure view with compile and exception messages: `App.tsx`. Event cap: `test_release_fixes`. | **Breakpoints do not exist in Studio** (no match in `studio/src`). Expected-vs-actual output and jump-to-failing-line need a check; an infinite-loop stop test needs to be found or written for all three languages. |
| 5 | Speed on the unseen set: median/max py 0.5/2 s, cpp 3/15 s, java 3/8 s | FAIL (cpp, java median) | `bench/`: py median 0.15 / max 0.22 (PASS). cpp median 14.4 / max 125.2 (`deep_recursion`) (FAIL). java median 4.79 / max 5.73: max passes, median misses 3 s (FAIL). | C++ costs about 100 to 200 ms per traced step through GDB/MI; a fix needs a different mechanism. See "Speed" below. |
| 6 | `pip install` wheel in clean venv; `algoverse run` for py/cpp/java; doctor names missing tool and fix; README quickstart verified | PARTIAL | Step 3: wheel and sdist built, clean-venv install, run py/cpp/java printed 42, `twine check --strict` passed (Windows, Python 3.13 only). `doctor.py` has per-language fix hints. | README quickstart has not been executed command by command. Doctor output with a toolchain hidden is not tested. |
| 7 | All existing tests and benchmarks pass on Windows, and Linux where available; wheel and sdist clean | PARTIAL | Windows on `9cf92af`: pytest 633 passed / 3 skipped / 6 xfailed (`pytest_g*.log`), engine 327/327, tsc 0, branching clean, oracle 30/30, benchmark 150/150, Playwright 39/39. | Linux full pytest and 150-program benchmark in WSL not run yet (earlier partial: 50 passed, oracle 30/30). One unexplained flake: `test_typescript_conformance[add]` exit 0xC0000005 once, 3/3 pass alone. |

## New finding: real-terminal stdin on Linux (found while auditing 6)

Harness: `scratchpad/tty_test.py` (pty.fork, so the child has a controlling terminal), WSL Ubuntu, logs `gate/tty4.log`, `tty5.log`, `tty6.log`.

- Python: types `21` into a real pty, program prints `got 42`. Works.
- C++: `set inferior-tty /dev/tty` path. The trace records `diag gdb_error "During startup program exited with code 1."`, `session.end outcome tracer_error complete false`, and the CLI returns exit 0. The program never ran. Same result under `script -qefc`. The trace is honest (incomplete) but the run is broken, and exit 0 hides it.
- Java: hangs after echoing the input; killed by the harness at the timeout.
- Piped stdin works for all three (`pipe.sh`).

Treated as a bug against criterion 1 (stdin) and criterion 6, to be fixed test-first.

## Work order (each step: failing test, fix, evidence, local commit)

1. Fresh programs (criterion 1): a subagent that has not seen the repo writes 30+ per language over the 15 categories, with its own expected output from a native run. Added as a separate set, run against native stdout and exit code.
2. Category x language truth matrix (criterion 2).
3. Studio per-category spec at both resolutions with console-error check and saved screenshots (criterion 3).
4. Debugger gaps (criterion 4): breakpoints, expected-vs-actual, jump to error line, infinite-loop stop for each language.
5. TTY stdin fix for C++ and Java (new finding), then re-run the pty harness.
6. README quickstart executed verbatim; doctor with a hidden toolchain (criterion 6).
7. Speed (criterion 5): profile where the time goes, fix what is fixable, report the rest with numbers.
8. Linux pytest and benchmark in WSL, one shard at a time (criterion 7).
9. Re-run the whole gate on the final hash, then update PROGRESS.md, FINAL_AUDIT.md, RELEASE-LEDGER.md.

## Speed (criterion 5): what is known

- Python meets the bar with a wide margin.
- C++: per-step GDB cost (about 100 ms at depth 50, about 170 ms at depth 150, from `-stack-list-frames` at each stop) means a program of 100+ steps cannot reach a 3 s median through GDB single-stepping. Reaching 3/15 s would need fewer stops per program (not tracing library or prelude code at all), batching, or a non-GDB tracer. Whether a smaller cost is reachable is measured before anything is claimed.
- Java: median 4.8 s is JVM start plus javac plus JDI attach. Breakdown not measured yet.
- If a measurement shows the bar cannot be met here, it is reported as not passed with the numbers.

## Open risks carried from the earlier gate (not signed off by the user)

- `deep_recursion` C++ about 125 to 137 s alone.
- Overhead spread 33 to 59x, median 37.8x, against a 50x bar.
- CI workflows (3 OS x 4 Python matrix, shard matrix, `publish.yml`) have never run on GitHub: pending user push.
