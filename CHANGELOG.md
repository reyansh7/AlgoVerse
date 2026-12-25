# Changelog

All notable changes to the Algoverse product (Python SDK + Studio) are
documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
Versions before 0.2.0 were not published to PyPI.

## 0.2.0b2 (unreleased; not on PyPI)

The second beta. `0.2.0b1` stays as published; this version never reuses its number or its tag.

### Added

- Studio: Overview playback. A recording of more than 80 steps opens as cards, one call or loop pass each;
  a card opens into its parts, down to single steps. Every recorded step is still played and can be reached.
- A tree the program keeps in a list (a segment tree, for one) is drawn as a tree when the run shows the
  parents being worked out from their children; node spans appear when the recursion's arguments state them.
- Narration says which list and slot is read or written, names a list held in a field, and tells calls and
  returns of the program's own functions, with or without a call-stack panel.

### Fixed

- C++: while a constructor runs, a member it has not set yet is no longer recorded with whatever the
  memory held, and an unset pointer is no longer followed to an object that is not there.
- C++: `if (!p) p = new Node();` no longer gives an existing node a second identity on the turns where
  nothing is allocated, so tries and other trees built that way are drawn as trees again.
- C++: an object first seen inside its constructor is no longer recorded a second time when the line
  with `new` finishes.
- C++: every run of a constructor with a body is now recorded (`new Node(1)`, `return Sieve{k};`,
  `emplace_back`, `make_unique`, global objects). Some runs were skipped entirely, and the recording
  still said complete. This includes the constructor of a class declared inside a function.
- Studio says what a single missed value was, instead of saying that values were "no longer
  recorded" or that recording had stopped.
- C++: an object built where a released one stood no longer inherits the identity of what was inside
  the old one.
- C++: the compiler's own start-up functions (`_GLOBAL__sub_I…`) no longer appear as functions of the
  program when a global is initialised.
- A run that returned but was recorded incompletely ends by saying the program returned, and Studio
  shows its output there.
- C++: in a called function, a loop variable is no longer shown as `null` because the next line shifts
  by it (`(x >> b) & 1`).
- C and C++: a line holding eight or more statements (a minified program), or changing the same
  variable or container twice with no loop on it, is now recorded statement by statement. A copy of
  the file with those lines split is what gets traced; the recording shows your own text and line
  numbers. A program that can tell how it is laid out (`__LINE__`, `assert`, `__FILE__`, a quoted
  include) is traced as written, and the recording says the line was recorded as one step.
- Java: a `StringTokenizer` is recorded as its text and position instead of being a gap.
- Studio: the finished card shows the program's output; the list of structures to keep in view is
  folded away instead of repeating the buttons above the drawing; notes about nodes left out of a
  drawing stay inside their panel; a parent table drawn as a forest says its circles are the list
  below it.
- A narrow table no longer takes most of the stage because it has many cells: the structure beside it
  gets the width its columns cannot use.
- Drawings that stated something false: a list of queries shown as a graph; negative values drawn as
  positive bars; a pointer under a slot it does not index; a doubly linked list drawn backwards; a change
  chip comparing two different calls' variables; a C++ character stack shown "empty"; a container reached
  by pointer showing a deleted one's contents.
- Every change to the drawing has a step on the line that made it; a return value is told once; a link
  says which field changed; a recursive call's frame shows the node it is on; a plain object is named by
  its type, not by its first number.
- C++: a pair held by a map or set is recorded; a one-line loop that releases only part of each element is
  no longer said to release them all.
- The live link to Studio gives up on a stalled hub after one quiet period, not two.
- C++: a `for` loop written on one line over a range (`for (int x : v) t += x;`) now records every
  value of its variable. It was never recorded, and the recording still said complete.
- C++: a variable declared inside the body of a one-line loop is a declared gap, not a stale value.
- C++: a program that starts threads keeps its output and exit status (the debugger could not run it
  to the end). Code the other threads run is a declared `lanes` gap, and the recording is incomplete.
- Java: a program with a second thread no longer has that thread's frames recorded on the main
  thread's lane. Another thread's code is a declared `lanes` gap; the recording is incomplete.
- Java and C++: program arguments reach the traced program unchanged (quotes, tabs, empty strings,
  non-ASCII text). On Windows, GDB refuses a double quote in a C++ argument while input and output are
  redirected; that is reported, not altered.
- C++: an allocation the tracer cannot follow is a gap once memory is released, never a silent drop;
  the debugger is never asked to store into the program.
- Python: a program that starts a child process is a declared gap in the recording's output (what the
  child writes straight to the terminal is not in the Output tab), and the recording is incomplete.
- A recording that is a gzip bomb is refused (512 MiB of decompressed text at most).
- The engine reads a whole-map snapshot that differs by one entry (what Java records for a
  `HashMap`) as an insert, a write or a delete on that key.
- Graphs: a self-loop is drawn, and parallel edges are one line with their count. Both were in the
  data and missing from the drawing.
- Java: the tracer could abort the traced program while detaching (exit 134, `JVMTI_ERROR_WRONG_PHASE`);
  its debugger requests are now removed while the JVM is certainly alive.
- Java: a JVM that was killed or crashed is recorded as incomplete (`detached`), not as a clean return.
- A long `@trace` recording is no longer cut off at exit: the wait for live Studio to receive it was a
  fixed 15 seconds, after which the rest was dropped and Studio was not opened. It now waits while events
  keep arriving, and gives up after 15 seconds in which none do.
- Python: `algoverse run` imports the modules beside the script, as `python script.py` does.
- Trees: every node is drawn whenever the circles fit without touching (a nine-node tree showed seven),
  and a link's name no longer covers a node or another name.
- Studio: the drawing keeps one size while stepping; weight labels of a graph avoid each other.
- Call tree: names sit inside wide nodes, and labels never pile up on crowded ones.
- Studio: a variable name beside a tree node stays inside its panel.
- Studio: seeking in a long recording no longer copies a list's element ids for every marker and every
  operation. Scrubbing every 40th step of a 20,000-step scan over a 10,000-element array took 2,121 ms
  and now takes 146 ms; the slowest seek went from 98 ms to 2.7 ms.

- C++: a typedef of a pair or tuple, a `shared_ptr` or `unique_ptr` element, a map or vector held by value
  and a `std::string` parameter are recorded with their values and identities; a released owner ends its
  object. An object the debugger prints and the reader cannot decode is an `opaque` value with a declared
  `unsupported` gap (the recording is incomplete), never a missing line.
- C++: a vector the program writes one slot at a time is read as slot writes, as in Python and Java.
- Graphs: one model decides the vertices, the direction and the edge ids for the drawing and for the API;
  ids come from the whole run, so every scene uses the same ones. A vertex is marked visited only when the
  program's traversal caused it (a work list or an argument), not because some 0/1 array was written after
  the graph was built. Edge-list, two-slot `(neighbour, weight)` and no-edge graphs are recognised.
- Studio: a panel whose structures are empty and were never filled gives its room to the others; a row of
  list cells and its `+k` markers fit the panel (a marker sat over the last cell); a long string is a
  window on it; labels stay inside their panel.
- Studio: the stage keeps one height while stepping (the call-stack row, the panel-chip row and the
  narration are fixed-height rows); edge-weight labels of a weighted graph take a free spot along their
  edge and stay off the vertices.
- Security hardening found by review: `algoverse call` and the legacy viewer start Python with `-P`
  (the current directory is not searched for modules); the legacy viewer refuses a negative
  `Content-Length`; `algoverse inspect` prints control characters from a recording as `?`; a recording
  cannot set a list index of billions or stall the loop-header search with a hostile source text; a line
  that is not a JSON object, or a header without a text version, is a reported problem, not an exception.
- C++: a `weak_ptr` is not followed (it may name freed memory); what one run could not decode no longer
  leaks into the next run's gaps. A whole-vector replace that changes one slot is read as a slot write
  only for C and C++ recordings, never for Python or Java.

### Changed

- Java: fewer JDWP round trips per stop with an identical recording (full reads are still available
  with `ALGOVERSE_JDI_FULL_READS`). One run each, same recordings: bubble sort 6.8 s to 4.4 s, a
  `HashMap` and `ArrayList` loop of 600 iterations 121 s (cut off at the 120 s budget) to 15 s;
  short programs gain little.
- The publish workflow refuses a tag that is not an ancestor of `origin/main`.
- Engine: unified step planning, pointer and range animations, graph and tree layout fixes, narration
  that names the structure it touches. See `docs/architecture/engine-overhaul/DEFECT_LEDGER.md`.
- The legacy viewer reads a cached trace back after a restart only when `ALGOVERSE_TRACE_CACHE` names
  the file.

### Fixed after review

- C++: two calls of one function on one line are two calls, not one; each `new` through a one-line
  constructor makes one object; an allocation on a shared line is counted once; a loop body that ends
  on its closing brace is no longer read as a new call.
- C++: a variable whose block ended starts the next one with nothing known of it; a `catch` parameter is
  a value; addresses above 4 GB are no longer cut short on Windows; a program using `__BASE_FILE__` is
  traced as written.
- C++: less time per step on a deep stack, and where a value lies is asked only when it can have moved.
- Python: a recursion limit the program set itself is left alone; a property that writes on an `x += ...`
  line is seen; a trace hook removed and put back leaves the run incomplete; modules beside the script
  named `linecache` or `tokenize` are the program's own.
- JavaScript (experimental): the debugger's address is no longer readable by other local users.
- Studio: a deque is read as a queue or a stack from the calls that changed that one; a field assigned
  only by a function that never ran no longer turns a linked list into a tree; positions grouped with
  `setdefault` are a map; a page that is not the last no longer says how the run ended; "Finished" says
  when one list stands for several of one name.
- Studio: a compressed recording that unpacks to more than 512 MiB is refused, and a refused file
  is reported while another recording is on screen.
- Python 3.12+: a program that lowers the recursion limit and overflows it is recorded to the end;
  a source file over 2 MB is read line by line like any other.
- C++: a loop that closes a function is followed turn by turn without inventing calls; a `static`
  local declared over two lines keeps its value; a caught value is shown inside its handler; a
  `char` array shows its text when only the bytes after its terminator are not text.
- C and C++: a method written on one line with a braced loop before its `return`, as union-find's
  `find` usually is, now reports what it returned.
- C and C++: where loops share a line, a later loop's variable is no longer read before that loop
  starts (it showed what the memory held), and is recorded once it does. Where the run cannot tell
  that it started (a branch not taken, a `while (true)` left at once), it is named as not recorded.
- C and C++: a variable declared inside a one-line `do ... while` body is named as not recorded,
  as for other one-line loops, instead of being left out silently.
- C++ on Linux: one call of a lambda is recorded as one call, not two.
- C, C++ and Rust on Linux: a program that forks or starts another process is no longer
  recorded as complete. What runs in that process is not in the recording, and it says so. On
  Windows the debugger reports no child, so it is read from the line: a call to `system`, `popen`,
  `_spawn*` or `CreateProcess` that runs. A call made through a function pointer or a library of
  your own is not seen.
- Studio: `setdefault` appending each end of an edge to the other is a graph.

### Known

- C and C++: a struct member or array element the program never set shows what the memory held. An
  unset array of pointers can be drawn as objects that do not exist.
- C++: a constructor with only an initialiser list is recorded as a call only where stepping enters
  it, so some constructions show no call.
- C++: a container call written on one line with its condition counts for Studio's stack-or-queue
  reading even when the condition never held; Python, on its own line, does not.
- Python 3.11: a program that sets its own recursion limit and then exceeds it stops about ten frames
  earlier while traced, and the recording says it is incomplete. On every version,
  `sys.getrecursionlimit()` reads 50 higher inside a traced script.
- No language records what other threads do; this is declared in the recording, not hidden.
- C++: `return new T`, `f(new T)` or `push_back(new T)` followed by a free makes the recording
  incomplete (binary search tree inserts).
- Cross-language parity of the animation is partial: every difference among the twelve paired programs is
  explained in the ledger (two were defects and are fixed). One limitation remains: where a program can
  tell how its text is laid out, statements that share a source line are one C++ debugger stop, so
  intermediate values on that line are not recorded.
- Seek in Studio is as fast as in the previous candidate; its wall-clock test (500 ms for 300 seeks) now
  runs as its own step, apart from the other tests.

## 0.2.0b1 (2026-12-15; the first beta, on PyPI)

The first beta is the `0.2.0` work with the changes below.

### Added

- The program's own stdout and stderr are kept in the recording (`x-io` events, one per stream, up
  to 256 KiB each; see the IR spec) and shown in a new **Output** tab in Studio, including in exported
  HTML files. Python, Java and C++ are covered; a longer stream is cut, gets a `max_bytes` gap and
  marks the recording incomplete. The terminal output and exit status of the traced program are
  unchanged.
- `tests/test_version_consistency.py` fails if the package version and the `adapter_version` in
  any adapter disagree.

### Fixed

- Studio's **Finished** step pointed at a stale source line when an earlier call returned a value and
  `main` then continued. It now shows the line where execution ended and, in that case, says
  "last call X returned V".

### Changed

- The version is the PEP 440 pre-release `0.2.0b1`.
- The Next.js web app moved to `legacy/web-app`, and its lockfile was removed (it pinned 20
  advisories, 2 critical). The root `package.json` now holds only workspace tooling; a fresh install
  audits at 0 vulnerabilities. Nothing in the wheel, sdist, Studio or CI used the app. The architecture
  gate still scans the archived layers (104 files before and after) and now fails if a scanned layer is
  missing, which exposed a dead entry for the retired `packages/player-embed`.
- The corpus goldens for the sample traces were renamed to follow them; their contents are unchanged.

### Known

- The archived app's own tests: 78 run, 76 pass, 2 golden mismatches that were already failing and were
  not regenerated.
- C++ on Windows is slow because no step is skipped (see `LANGUAGE_SUPPORT.md`).

## 0.2.0 work (2026-12-14; never uploaded, folded into 0.2.0b1)

### Security and correctness

- C, C++ and Rust: output lines that look like debugger messages (starting with `=`, `***`, `^`, `~`,
  `&`, `@`, or `(gdb)`) were lost. The program's output now goes to its own file.
- Studio drew a container cut at the recording limit as if it were the whole list.

- C, C++ and Rust: command-line arguments were lost whenever input was redirected or piped. They now
  reach the program unchanged.
- The Windows console pipe used for interactive C and C++ input is readable by its owner only.
- A timed-out run is cleaned up on systems without `ps`.
- `algoverse serve --open` opens the browser.
- Temporary copies of inputs are deleted.
- The legacy viewer refuses to listen on a non-loopback address.

### Changed

- JavaScript, TypeScript, C, Rust, Go and C# are labelled experimental, and `algoverse run` says so at a terminal.
- The wheel carries the licence notices of the libraries in Studio.
- New documentation: SDK and CLI reference, architecture, troubleshooting, quick-start examples.
- C and C++ (and Rust, which shares the code): the debugger's start-up settings, every entry
  breakpoint and the recovery breakpoints are sent in one write instead of one at a time. On Windows
  each command sent alone waits about 15 ms. A C++ quicksort trace went from 4.45 s to 4.0 s and the
  recording is identical, event for event.

### Fixed in release hardening

- Java: `Optional`, `OptionalInt`, `OptionalLong` and `OptionalDouble` are recorded.
- C++: GDB now loads programs under paths with spaces or non-ASCII characters on Windows;
  operator return values are recorded on Linux; a Windows fast-fail keeps its exit status.
- A debugger that cannot run fails the run with its reason instead of reporting success.
- TypeScript and JavaScript reached through a symlink or junction record their calls.
- Waiting for the end of piped input is announced instead of looking like a hang.
- Studio: the playback controls no longer overflow their panel on phones.
- Security: the hub proves it holds the token before a client sends it, the browser is
  launched with a one-time code, another local program cannot share the hub's port or pose
  as the old viewer, batch tools are not handed arguments `cmd.exe` would run, and the PyPI
  publish action is pinned to a commit.

- Python: linked structures thousands of nodes deep are recorded to the end. A program near
  the recursion limit no longer fails only because it is traced, and a tracer failure is
  never reported as a complete recording. `__del__` runs when it would untraced. A target
  with no source file is marked incomplete.
- Java: every exception is recorded, not only the first; the catch belongs to the catching
  frame and the frames left by a throw are marked unwound.
- C++: `std::array`, `std::tuple`, `std::multiset`, `std::optional` and `std::bitset` are read.
- Studio: a tree stays on screen beside a walked graph.
- Security: debugger and hub launch paths hardened after review.

- Java: the program could run ahead of the debugger under load, leaving calls and exceptions
  out of the trace.
- Locals of a calling function no longer lag behind while a callee runs (Python, C++, Java).
- C++: call arguments, reference parameters and changed parameters are recorded. Containers are
  read only after their construction finished. Strings, `vector<string>`, `unordered_map` with
  string keys and containers of structs show their contents.
- C++: output ending in digits without a newline is no longer lost. On Linux and macOS a program
  killed by a signal exits the same way when traced.
- C++ on Linux: GDB pretty printers are not loaded, and the line highlight no longer jumps to the
  closing brace in the middle of a statement.
- Python 3.12+: closing or abandoning a generator keeps frame events paired.
- C++ tracing sends debugger queries in batches.
- C and C++ tracing is much faster on Windows: debugger commands travel with each step, the
  compiler check runs once instead of every time, and deep stacks are read from the top.
- C and C++: a variable declared again is shown as unset until its line has run; memory
  released inside a one-line loop is no longer read as live values; methods written on one
  line report their return values.
- C++: `std::queue`, `std::stack` and `std::deque` contents are recorded, and Studio draws a
  declared queue or stack as one even when a single line changes it several times.
- Studio keeps up when a step arrow is held down.
- Windows: the debugger launch check works, static linking avoids runtime DLL mismatches, and
  debugger noise is no longer mixed into program output.
- The release workflow runs the full test suite before anything can be published.

### Added

- `algoverse run` opens Studio unless `--no-open` is set. `--input` and `--expected` feed stdin and compare stdout for Python, JavaScript, TypeScript, C, C++, and Rust.
- `algoverse test FILE --cases cases.json` runs untraced stdin/stdout cases for Python, JavaScript, C, and C++. `--open` traces the first wrong answer.

### Fixed

- Exported HTML plays when opened as a file. The page does not stay on "Waiting for a trace" if the browser refuses a module worker.
- Graph nodes keep visited, frontier, current, and unseen apart. A visit order is numbered, and it is drawn as a path only when the returned sequence is a path of observed edges.
- Call-tree nodes show their arguments and return values. A written table cell stays visible after the write. A string cursor highlights the character it names.
- GDB console text, including a thread-exit note glued onto program output, is not written to the program's stdout. C, C++, and Rust share that filter.

### Added

- M8 groundwork: ADR-0017 (language adapter contract), a language-independent
  IR v1 conformance checker (`adapters/conformance/`), and Python-adapter
  tests for the `add`, `exc`, and `list_mut` fixtures.
- JavaScript IR v1 adapter (`algoverse run file.js`): real Node inspector
  tracing, confirmed syntax diagnostics with source location, preserved
  process exit status, and green `add`/`exc`/`list_mut` conformance.
- TypeScript IR v1 adapter (`algoverse run file.ts`): `tsc` emits JS and
  source maps, then the JavaScript inspector traces the emit and remaps
  locations to the `.ts` source. `tsc` errors are confirmed compile
  diagnostics with file and line; the program is not executed.
- C IR v1 adapter (`algoverse run file.c`): gcc/clang `-std=c11 -g -O0`
  then real GDB/MI stepping. Compile errors are confirmed diagnostics
  with file and line; the program is not executed; exit status is
  preserved. Official laptop toolchain is MinGW gcc 6.3.0 + gdb 7.6.1
  (C11; C17 is not accepted). C has no language exceptions; the
  conformance exc fixture records a documented gap.
- C++ IR v1 adapter (`algoverse run file.cpp`): g++ `-std=c++14 -g -O0`
  then the same GDB/MI tracer, with `catch throw` / `catch catch` for
  real C++ exceptions. Official laptop toolchain is MinGW g++ 6.3.0 +
  gdb 7.6.1 (C++14 baseline; C++17 is experimental/incomplete on 6.3
  and C++20 is rejected). GDB 7.6.1 has no `-catch-throw` MI command;
  the adapter falls back to the CLI form.
- Go IR v1 adapter (`algoverse run file.go`): `go build -gcflags=all=-N -l`
  then real Delve JSON-RPC tracing. Compile errors are confirmed
  diagnostics with file and line; `os.Exit` status is preserved.
  Official laptop: Go 1.26.7 + user-level Delve 1.27.2 (installed
  outside the checkout). Without `dlv` on PATH or
  `ALGOVERSE_TOOLCHAIN_DIR`, doctor reports Go unverified.
- Java IR v1 adapter (`algoverse run file.java`): `javac -g` then real
  JDI/JDWP tracing via a shipped `JavaTrace` helper. Compile errors
  are confirmed diagnostics with file and line; `System.exit` status
  is preserved. Official laptop: Oracle JDK 26.0.2 + jdk.jdi
  (already present; no install this slice). Box unofficial: OpenJDK
  25.0.5.1.
- Rust IR v1 adapter (`algoverse run file.rs`): `rustc -g` then real
  GDB/MI tracing. Compile errors are confirmed diagnostics with file
  and line; `std::process::exit` status is preserved. Official laptop:
  user-level rustup rustc 1.100.1 (windows-gnu) + portable 64-bit
  GDB 18.1 (MinGW gdb 7.6.1 is 32-bit and cannot load the rustc PE).
  Box unofficial: rustc 1.85.1 + gdb 16.3. Without
  `ALGOVERSE_TOOLCHAIN_DIR`, doctor reports Rust missing.
- C# IR v1 adapter (`algoverse run file.cs`): file-based
  `dotnet build` then real netcoredbg GDB/MI tracing (vsdbg is
  not used). Compile errors are confirmed diagnostics with file
  and line; `Environment.Exit` status is preserved. Official
  laptop: user-level .NET SDK 10.0.404 + netcoredbg 3.2.0-1092
  (installed outside the checkout). Box unofficial: the same
  versions. Without `ALGOVERSE_TOOLCHAIN_DIR`, doctor does not
  claim C# support from a PATH `dotnet` host/runtime alone.

- Hardening pass (2026-12-02): full `tests` + `tests_gate` matrix on
  official laptop CPython 3.13.11 (500 passed, 1 skipped, 6 xfailed)
  and 3.11.9 (466 passed, 35 skipped, 6 xfailed), and unofficial box
  3.13.5 / 3.11.18 at the same counts; `ruff` + architecture gate +
  Studio `tsc`; Studio unit tests 52/52; Playwright 32/32
  (`PW_CHANNEL=chrome`) after aligning the M5 string/map e2e checks
  with the specialised panels shipped in 91263ed; official import
  gate 10.56–11.86 ms vs 30 ms ceiling (PASS); wheel clean-install
  re-verified offline at HEAD 2ea8d63
  (`algoverse-0.2.0-py3-none-any.whl`). README and
  `docs/architecture/licenses.md` document the verified language
  matrix and optional user-level toolchains.

## Earlier 0.2.0 preparation notes — 2026-12-02 (never published; superseded by 0.2.0 above)

Prepare-not-publish milestone (M7). This tag is built and verified locally;
it is **not** uploaded to PyPI without a later, explicit approval.

### Added

- CLI commands `algoverse open`, `serve`, `export --html`, `inspect`, and
  `doctor` (no stubs). `run` still compiles a script before any import.
- `doctor` probes nine language toolchains (Python, JavaScript, TypeScript,
  C, C++, Java, Rust, Go, C#) and reports honest verified / unverified /
  missing status. Shipped IR v1 adapters: Python, JavaScript, TypeScript, C, C++, Go.
- Self-contained HTML export and `open`, using the Studio bundled in the
  wheel (`algoverse/_studio`), so a clean venv with no Node can replay a
  recording offline.
- Wheel and sdist packaging of the built Studio. Verification script
  `scripts/verify_wheel.py` installs the wheel in a venv *outside* the
  checkout, with Node removed from PATH, and runs the CLI offline.
- Performance regression gates with tolerance bands
  (`benchmarks/m7/gate.py`, `benchmarks/m7/baselines.json`).
- Trusted Publishing workflow file (`.github/workflows/publish.yml`):
  configured, manual, and it will not upload unless the dispatcher types
  `publish`.
- This changelog, an MIT `LICENSE`, and a shipped-dependency licence audit
  in `docs/architecture/licenses.md`.

### Changed

- Studio initial gzip bundle is 88,731 bytes after the M5 follow-up paint
  path (was 88,476).
- `frame.enter` highlights the call site; string / set / map panels and
  seek-stable empty-panel packing landed in 91263ed (M5 follow-ups).

### Known limitations

- 50k-mark Canvas 60 FPS is not met (official laptop paint p95 32.2 ms /
  ~31.1 FPS). Representative scenes easily make 60 FPS.
- Structure-mode 20× overhead is not met (laptop 45.83×, 50× is met).
- heldout2 generalisation gap is recorded, not retuned.
- No language adapter other than Python is shipped. Detecting `javac` or
  `rustc` is not a claim of IR v1 support.
