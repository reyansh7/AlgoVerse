# Algoverse handover

Canonical project: `C:\Users\reyan\OneDrive\Desktop\Projects\AlgoVerse`
Branch: `architecture/v1`
Remote: `https://github.com/reyansh7/AlgoVerse.git` (not pushed from this handover)

## One tree

| Path | Role |
| --- | --- |
| `Desktop\Projects\AlgoVerse` | The only active checkout. `architecture/v1`. |
| `recovery/desktop-uncommitted-v03-wip` @ `d708dc2` | Snapshot of the old Desktop v0.3 working tree, taken before the switch. |
| `C:\Users\reyan\Algoverse-recovery\checkpoint-wt` | `recovery/pre-architecture-m0` @ `45be64c`. Keep. |
| `C:\Users\reyan\Algoverse-dev` | Detached at `cdf4191`. Same commits as this branch before the pipeline fix. No unique work. |
| `C:\Users\reyan\Algoverse-m2-staging\toolchains` | Compilers. Discovered through `~\.algoverse\config.toml`. Keep. |
| `%LOCALAPPDATA%\Algoverse` | Hub state and session recordings. |

`Algoverse-dev` can be archived after you approve deletion. Do not delete the recovery worktree, the staging toolchains, or `~\.algoverse`.

## Install and run

```powershell
cd C:\Users\reyan\OneDrive\Desktop\Projects\AlgoVerse
.\.venv\Scripts\python.exe -m pip install -e .\sdk\python
cd .\studio; npm ci; npm run build
.\scripts\quickstart.ps1
```

`@trace` on Windows opens Studio by itself. `algoverse run FILE` does too. `--no-open` traces without a browser. `--input` and `--expected` compare one stdin/stdout case. `algoverse test FILE --cases cases.json` runs a batch without the debugger for Python, JavaScript, C, and C++.

## Pipeline fixes

Short programs used to return before the live thread posted events or opened the browser. On Windows the hub was a child of the script's job, so the job killed it when Python exited. Studio then sat on an empty page, and session files were created at 0 bytes before any event was written.

The live link now posts the events it already has, opens the browser, and the traced call waits for that thread (up to 15s). The hub breaks away from the parent job and still exits on its idle timeout. Session files are created on the first append and flushed. A hub that does not advertise protocol 2 is replaced. `algoverse open TRACE` replays the recording through the hub. Saved-trace Studio waits until the worker is listening before it reads the stream.

Verified with the installed CLI, outside the test suite: bubble sort returned `[11, 12, 22, 25, 34, 64, 90]`, 144 IR events, Studio title "Bubble sort", stage drawn. DFS drew a graph, a set, and a stack (85 events).

## Nine languages

Independent bubble-sort programs in `%TEMP%\algoverse-langs`, run with the installed `algoverse.exe`, not the conformance fixtures:

| Language | Exit | Recording | Events |
| --- | ---: | ---: | ---: |
| Python `@trace` | 0 | non-empty | 144 |
| JavaScript | 0 | 32,397 B | 223 |
| TypeScript | 0 | 33,683 B | 229 |
| C | 0 | 10,127 B | 68 |
| C++ | 0 | 9,978 B | 67 |
| Java | 0 | 8,189 B | 55 |
| Rust | 0 | 8,168 B | 56 |
| Go | 0 | 7,951 B | 55 |
| C# | 0 | 10,173 B | 67 |

`algoverse doctor` verified all nine toolchains on this machine.

## Animation, semantics, performance

The text panel used to go blank on the last step, because the frame (and its string local) was already gone. The engine now keeps the last string for that step. The finished scan of `ababcabcab` shows the characters. Set view already drew the members (`unique`: `{3, 1, 2, 4, 5}`). Engine seek tests: 184 traces, linear equals random equals reverse. Panel tests pass.

Screenshots: `docs/architecture/handover-evidence/`.

Semantic scores are the held-out-3 numbers already recorded (ops 0.887 / 0.797, structures 0.947 / 0.923). They were not remeasured in this pass and were not retuned. The 0.95 / 0.90 operation targets are not met.

Remeasured on this machine (CPython 3.13.11, 2026-12-02), not the older laptop figures:

- `import algoverse` in seven fresh processes of the installed wheel: 51, 42, 54, 47, 47, 46, 55 ms, median 47 ms. That is above the 30 ms budget.
- Structure-mode bubble sort, n=200, median of 5 runs after 2 warmups: untraced 1.648 ms, traced 64.448 ms, 39.1×. The recording stores 5 events (`trace.last.events()`). The benchmark's own `events` field stays 0 because it reads a missing attribute. The time is in the `sys.monitoring` callbacks, not in a large log. This run does not reach 20×, and it does not show a small Python change that would. A native tracer was not added.
- Paint, unofficial, Headless Chromium on this machine: 50,000 marks all moving did not hold 60 fps (p95 about 17.5 ms, about 57 fps). The same scene with about 2% of the marks moving did (p95 about 15.3 ms). The older "about 85 FPS" figure is a different machine and is not this run.
- Opening an exported HTML file in an already-running browser: stage visible in 328 ms the first time and 109 ms the second. At 1×, autoplay moved a 37-step bubble sort to step 3 in 2.5 s. Previous step moved back one step.

## Security

Reviewed against the hub changes, not a new product:

- The hub still binds `127.0.0.1` only, requires the per-hub token on API routes, and rejects a foreign `Host` or `Origin`. No CORS headers.
- Session ids stay inside the existing `^[0-9a-fA-F-]{8,64}$` check. Hydration reads only `<data>/sessions/<id>.avtrace`.
- Breaking away from the Windows job lets Studio survive the script. The idle timeout still stops the process. It is not reachable off the machine.
- A stale hub is stopped by the pid in the user's own `hub.json` when its protocol is older.
- This is not a sandbox. Traced code runs as the user.

`tests_gate/test_security_hub.py` passed after the spawn-flag assertion was updated for the breakaway.

## Still unsupported

Generators, coroutines, and worker-thread frames are not traced. They run, and the recording says so. Async and thread cases stay expected failures. Logical bugs are reported only when the program supplies `expect=`, `check=`, or `algoverse.check()`. Other languages are traced by their debuggers (`algoverse run`), not by a one-line decorator.

## Release

Not tagged and not pushed.

```powershell
pip install --force-reinstall C:\Users\reyan\OneDrive\Desktop\Projects\AlgoVerse\dist\algoverse-0.2.0-py3-none-any.whl
```

That wheel is 410,791 bytes, sha256 `13c55f93efa13f384b868e6ee07f2927121a1b86f8ddf02277d9702a574e2637`. Studio bundle: `algoverse/_studio/assets/index-DYUStWvr.js`. Exported HTML no longer inlines a second copy of the replay session. `dist/` is build output and is not committed.

Installed into a clean venv at `%TEMP%\algoverse-accept2\venv` and checked there, not from the checkout:

- Nine toolchains verified by `algoverse doctor`.
- Python bubble, recursion, graph, knapsack, and string scan returned the expected values and opened Studio.
- JavaScript, TypeScript, C, C++, Java, Rust, Go, and C# bubble sorts exited 0. C++ stdout was `1 3 5 7 9` with no GDB thread-exit text.
- IndexError, a C++ missing semicolon, and a failing assertion exited 1 and kept the original failure.
- `algoverse inspect` on the bubble session: IR v1, 143 events, complete, no problems.
- `algoverse export --html` wrote a self-contained page. Opening that file as `file://` drew the stage with no page errors. HTTP playback is not the check that passed.

`Algoverse-dev` is still detached at `cdf4191`, which is an ancestor of this branch, and `git status` there was clean. It has no unique commits. Deletion still needs your approval. Keep the recovery worktree and `Algoverse-m2-staging\toolchains`.
