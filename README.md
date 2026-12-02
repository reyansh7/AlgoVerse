# Algoverse

See your code run. Algoverse traces a real program, draws what it does, and compares its output with the output you expected.

Python, JavaScript, TypeScript, C, C++, Java, Rust, Go, and C#. One tracing format, one Studio. No animation code, no API key, no cloud.

Status: **0.2.0, not published.** This branch has not been pushed and the package is not on PyPI. Install the wheel built from this tree. The measured limits are in [Limitations](#limitations).

<p align="center">
  <img src="docs/architecture/handover-evidence/accept2-graph-mid.png" alt="A traced graph search. The current node, the frontier, and the visited nodes are different colours." width="720">
</p>

## Two ways in

Both use the same adapters, the same recording, and the same Studio.

**CLI.** Nothing in the source changes. Algoverse detects the language, compiles if it has to, traces, and opens Studio.

```bash
pip install algoverse-0.2.0-py3-none-any.whl
algoverse run solution.cpp
algoverse run solution.cpp --no-open          # same trace, no browser
```

**Python SDK.** Decorate the function you care about, then run the file as usual.

```python
from algoverse import trace

@trace
def algorithm(data):
    # your existing code
    ...

algorithm([5, 3, 8, 1])
```

```bash
python solution.py
```

## Thirty seconds

```bash
algoverse doctor
algoverse run path/to/program.py --save rec.avtrace
algoverse inspect rec.avtrace
algoverse export --html -o rec.html rec.avtrace
```

`rec.html` is one file. Double-click it. It plays with no network, server, Node, or Python.

## Test cases

Give Algoverse the input and the output you expected. It runs the program, and it says whether the stdout matches. Comparison ignores trailing whitespace and a final blank line.

```bash
algoverse run solution.cpp --input input.txt --expected expected.txt
algoverse test solution.py --cases cases.json
```

`cases.json` is a list of input and output strings:

```json
{"cases": [{"name": "sample", "input": "3 1 2\n", "output": "1 2 3\n"}]}
```

`algoverse test` runs Python, JavaScript, C, and C++ without the debugger, so a batch stays fast. `--open` traces the first wrong answer and opens Studio. `algoverse run --input` traces that one case directly. Traced stdin works for Python, JavaScript, TypeScript, C, C++, and Rust. Go, Java, and C# are traced, and their stdin is not fed yet.

A wrong answer is a stdout mismatch. Algoverse does not invent the algorithm you meant. It shows the execution that produced the output.

## From this repository

```bash
cd studio && npm run build
pip install -e "./sdk/python[dev]"
algoverse run examples/m5/insertion_shift.py --no-open --save rec.avtrace
```

The Python package has **no third-party dependencies**. Node is not required to install or use a built wheel. Compilers and debuggers stay on the machine.

## Verified language matrix

A language is **supported** only when (1) `algoverse doctor` verifies the
toolchain this run, (2) an IR v1 adapter is shipped, and (3) conformance
`add` / `exc` / `list_mut` passed where that toolchain exists. Official
figures below are from the laptop (HP Omen 16, CPython 3.13.11 / 3.11.9,
2026-12-02, Asia/Calcutta) with `ALGOVERSE_TOOLCHAIN_DIR` set. Box
figures are unofficial.

| Language | Adapter | Official laptop toolchain | Official 6/6 | Box (unofficial) |
|---|---|---|---|---|
| Python | `sys.monitoring` (3.12+) / `settrace` (3.11) | CPython 3.13.11 / 3.11.9 | yes (in the full suite) | 3.13.5 / 3.11.18 |
| JavaScript | Node inspector / CDP | Node v22.13.1 | yes | Node v24.22.1 |
| TypeScript | `tsc` + JS inspector + source maps | tsc 5.9.3 | yes | tsc 5.9.3 |
| C | gcc `-std=c11 -g -O0` + GDB/MI | MinGW gcc 6.3.0 + gdb 7.6.1 (C11; C17 rejected) | yes | gcc 14.2.0 + gdb 16.3 |
| C++ | g++ `-std=c++14 -g -O0` + GDB/MI | MinGW g++ 6.3.0 + gdb 7.6.1 (C++14; C++20 rejected) | yes | g++ 14.2.0 + gdb 16.3 |
| Go | `go build -N -l` + Delve JSON-RPC | Go 1.26.7 + Delve 1.27.2 | yes | Go 1.27.3 + Delve 1.27.2 |
| Java | `javac -g` + shipped JDI `JavaTrace` | Oracle JDK 26.0.2 + jdk.jdi | yes | OpenJDK 25.0.5.1 |
| Rust | `rustc -g` + GDB/MI | rustc 1.100.1 (windows-gnu) + gdb 18.1 | yes | rustc 1.85.1 + gdb 16.3 |
| C# | `dotnet build` + netcoredbg MI | SDK 10.0.404 + netcoredbg 3.2.0-1 | yes | same SDK + netcoredbg |

Studio stills of a real animation for each non-Python language live under
[`docs/architecture/m8-evidence/`](docs/architecture/m8-evidence/).

## Optional toolchains (user-level, outside the checkout)

Python needs no extra toolchain. For the others, install compilers and
debuggers **yourself** (user-level is enough; this project does not
require admin rights). Point Algoverse at a single directory:

```text
set ALGOVERSE_TOOLCHAIN_DIR=C:\Users\<you>\toolchains
```

The adapters also honour `ALGOVERSE_TSC`, `ALGOVERSE_RUSTC`,
`ALGOVERSE_GDB`, `ALGOVERSE_DOTNET`, `ALGOVERSE_NETCOREDBG`, and
`PATH`. Without them, `algoverse doctor` reports **missing** or
**unverified** honestly — a PATH `dotnet` host without an SDK is not
C# support; a 32-bit MinGW gdb cannot load a 64-bit rustc PE.

On Windows, do **not** put a foreign `w64devkit\bin` ahead of rustup's
gnu linker on `PATH` or `rustc` may fail to link. The Rust adapter finds
the 64-bit gdb under `ALGOVERSE_TOOLCHAIN_DIR` without needing
w64devkit on `PATH`.

Suggested user-level installs (versions we actually verified):

- TypeScript: `npm install typescript@5.9.3` in the toolchain dir
- Rust: rustup `stable-x86_64-pc-windows-gnu` plus a **64-bit** gdb
- Go: official Go, plus `go install github.com/go-delve/delve/cmd/dlv@v1.27.2`
- C#: official `dotnet-install` (LTS) plus Samsung **netcoredbg** (MIT).
  Do not use vsdbg (licence-restricted).
- Java: a JDK with `javac` and `jdk.jdi` is enough
- C/C++: gcc/g++ and gdb on `PATH` (C11 / C++14 advertised)

The .NET adapter sets `DOTNET_CLI_TELEMETRY_OPTOUT=1`.

## Limitations

Measured on this machine while preparing 0.2.0, not a leaderboard claim:

- Importing the installed wheel took a median of 47 ms across seven fresh processes. The budget that was aimed at was 30 ms.
- A structure-mode bubble sort of 200 reversed numbers took 1.281 ms untraced and 68.695 ms traced (53.6×) on CPython 3.13.14. That recording held 19,914 events. The overhead is the tracing callbacks. It is not the program's contest runtime, and it is not a 20× result.
- Semantic scores were not remeasured. The last held-out numbers are operations 0.887 precision / 0.797 recall and structures 0.947 / 0.923. The 0.95 / 0.90 operation targets are not met.
- Generators, coroutines, async, and extra threads run, and the recording says they were not traced.
- An ordinary subprocess and a timeout are not a security sandbox. Traced code runs as you.
- The Studio page is larger than an earlier build because the replay session is in the main bundle, which is what lets a double-clicked HTML file play. The exported file no longer also carries a second copy of that session. The hub still has a separate worker file for browser sessions served over loopback.

## Documentation

| Doc | Contents |
|---|---|
| [`docs/architecture/FINAL-REPORT.md`](docs/architecture/FINAL-REPORT.md) | Status, matrix, benches, limitations, release steps |
| [`docs/architecture/m7.md`](docs/architecture/m7.md) | CLI, packaging, prepare-not-publish |
| [`docs/architecture/m8.md`](docs/architecture/m8.md) | Language adapters |
| [`docs/architecture/api.md`](docs/architecture/api.md) | Public Python API |
| [`docs/architecture/ir-v1/`](docs/architecture/ir-v1/) | IR v1 protocol |
| [`docs/architecture/licenses.md`](docs/architecture/licenses.md) | Shipped-dependency licence audit |
| [`CHANGELOG.md`](CHANGELOG.md) | Product changelog |
| [`CONTRIBUTING.md`](CONTRIBUTING.md) | How to work on the tree |
| [`SECURITY.md`](SECURITY.md) | What the local runtime does and does not isolate |
| [`sdk/python/README.md`](sdk/python/README.md) | SDK install |

Older v0.x planning documents under `docs/` (and a retired Next.js
website that may still exist as untracked or main-checkout files) are
historical. Where they conflict with the architecture ADRs, the ADRs win.

## Licence

MIT. See [`LICENSE`](LICENSE).
