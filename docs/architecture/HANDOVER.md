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

`@trace` on Windows opens Studio by itself. The program prints `algoverse: Studio http://127.0.0.1:...`. `algoverse run FILE --save TRACE` traces the other eight languages. Add `--open` to launch Studio.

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

Semantic scores are the held-out-3 numbers already recorded (ops 0.887 / 0.797, structures 0.947 / 0.923). They were not retuned. The 0.95 / 0.90 operation targets are not met.

SDK import, seven fresh processes: median 17.3 ms (budget 30 ms). Structure-mode tracing overhead remains about 43× on the published bubble benchmark; a no-op line callback is already about 4.5×, so 20× is not reachable in this pure-Python tracer. Paint at 50,000 marks was measured at about 85 FPS after the M9 culling change (`benchmarks/m9/`).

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

Not tagged and not pushed. A local wheel is at `dist/algoverse-0.2.0-py3-none-any.whl` (360 KB). It contains `algoverse/_studio/index.html`, the tracing package, and the `algoverse` console script. `dist/` is build output and is not committed.
