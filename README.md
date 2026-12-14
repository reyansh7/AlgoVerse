# Algoverse

**See your code run.** Algoverse executes your real Python, C++ or Java program under a tracer or
debugger, records what it actually did, and replays it step by step: values, comparisons, writes, the
call stack, and the structures you built. No animation code, no account, no API key, no cloud.

> **Beta (`0.2.0b1`).** A pre-release for people who want to try it and report problems. Python and
> Java have the fewest known gaps; C++ works with [named gaps](LANGUAGE_SUPPORT.md) and is slow on
> Windows. Read [Limitations](#limitations) before relying on it.

[![CI](https://github.com/reyansh7/AlgoVerse/actions/workflows/ci.yml/badge.svg)](https://github.com/reyansh7/AlgoVerse/actions/workflows/ci.yml)
![Python 3.11+](https://img.shields.io/badge/python-3.11%2B-blue)
![License: MIT](https://img.shields.io/badge/license-MIT-green)

![A Java binary search tree being built, with the recursive call stack](docs/images/studio-tree-java.png)

![Dijkstra in Python: the graph, the distance list and the heap](docs/images/studio-dijkstra-python.png)

## Why it is different

- **Your program, unchanged.** It is compiled or run by the real toolchain. The picture comes from
  what the debugger observed, not from a simulation or a language model reading the source.
- **No animation code.** Arrays, trees, graphs, linked lists, stacks, heaps and tables are recognised
  from the shape of the recorded data, not from function or variable names.
- **It says what it does not know.** A value the tracer cannot read is recorded as a `gap`, and the
  recording is marked incomplete (Python, C++ and Java; see [Language support](LANGUAGE_SUPPORT.md)).
  Very large values are shown cut short and marked as such.
- **Same behaviour as without it.** stdin, stdout, stderr and exit status are kept; Algoverse's own
  messages go to stderr, prefixed `algoverse:`.
- **Shows what the program printed.** Studio's Output tab holds its stdout and stderr (up to 256 KiB
  each) for the whole run. It is not tied to the current step, and an exported HTML file contains it.
- **Offline.** The viewer is inside the package. A recording can be exported as one HTML file.

## Language support

| Language | Level | Needs on your machine |
|---|---|---|
| Python | **Supported** | CPython 3.11 or newer |
| Java | **Supported** | a JDK (`javac`, `jdk.jdi`) |
| C++ | **Supported** on Windows and Linux, with [named gaps](LANGUAGE_SUPPORT.md) | `g++` and `gdb` |
| JavaScript, TypeScript, C, Rust, Go, C# | **Experimental**: may be wrong or incomplete | see `algoverse doctor` |

C++ tracing is **not available on macOS** (no usable GDB), and it is slow on Windows.

## Quick start

Algoverse is not on PyPI yet, so build the wheel from this repository. You need Git, Python 3.11+
and Node 22+ (Node is only needed to build the viewer, not to use the package). On Windows write
`python`; on Linux and macOS it may be `python3`.

The version is a PEP 440 pre-release (`0.2.0b1`). When it is uploaded, use `pip install --pre
algoverse` or an exact `algoverse==0.2.0b1`. (While it is the only version on the index a plain
`pip install algoverse` also installs it; once a stable release exists, plain `pip install` will skip
betas.) The Python package has no runtime dependencies.

```bash
git clone https://github.com/reyansh7/AlgoVerse.git
cd AlgoVerse
cd studio
npm ci
npm run build
cd ..
python -m venv .venv
source .venv/bin/activate          # Windows PowerShell: .venv\Scripts\Activate.ps1
python -m pip wheel ./sdk/python --no-deps -w dist
python -m pip install dist/algoverse-0.2.0b1-py3-none-any.whl
```

Then:

```bash
algoverse doctor
algoverse run examples/quickstart/binary_search.py
```

The last command traces the program and opens Studio in your browser. Press play, or step with the
arrow keys. C++ and Java work the same way once their tools are installed:

```bash
algoverse run examples/quickstart/two_sum.cpp
algoverse run examples/quickstart/BubbleSort.java
```

More commands:

```bash
algoverse run solution.cpp --input input.txt --expected expected.txt   # compare the output
algoverse run Main.java --save rec.avtrace --no-open                   # keep the recording
algoverse export --html -o rec.html rec.avtrace                        # one offline HTML file
algoverse inspect rec.avtrace                                          # summary in the terminal
```

### From Python code

```python
from algoverse import trace

@trace
def binary_search(nums, target):
    left, right = 0, len(nums) - 1
    while left <= right:
        mid = (left + right) // 2
        if nums[mid] == target:
            return mid
        left, right = (mid + 1, right) if nums[mid] < target else (left, mid - 1)
    return -1

print(binary_search([1, 3, 5, 7, 9], 7))
```

C++ and Java need a program with a `main`. For a LeetCode-style `Solution` class, add a `main` that
builds the inputs and calls your method.

## Toolchains

Python needs nothing extra. For the others, install the tools and put them on `PATH`, or point
`ALGOVERSE_TOOLCHAIN_DIR` at the directory that holds them. `algoverse doctor` shows what was found.

| Platform | C++ | Java |
|---|---|---|
| Windows | [w64devkit](https://github.com/skeeto/w64devkit) or MSYS2 MinGW-w64 `gcc` and `gdb` | any current JDK |
| Linux | `sudo apt install g++ gdb` | `sudo apt install default-jdk` |
| macOS | not supported | any current JDK |

Use a current GDB. The old MinGW.org toolchain (GDB 7.6) works for simple programs but cannot read
maps and sets; `algoverse doctor` shows which one is used.

## Performance

Median wall time of `algoverse run` over the benchmark programs (tracing time, not your program's
speed). Details and method: [PERFORMANCE_REPORT.md](PERFORMANCE_REPORT.md).

| Language | Windows | Linux (WSL2) |
|---|---|---|
| Python | about 0.2 s | under 0.1 s |
| Java | about 1.5 s | about 1.1 s |
| C++ | 4 to 5 s | about 1.5 s |

Deep recursion costs much more: the slowest benchmark program took 44 s.

C++ on Windows is slow because every executed line is a debugger stop (about 13 to 21 ms each) and
none are skipped: a program with 394 events took about 5 s and one with 1,721 events took about 36 s,
so anything beyond roughly 100 steps misses a 3 s target. A shorter recording would be a different
recording, so this is a known limit, not something to be tuned away.

## How it works

```mermaid
flowchart LR
    A[your program] --> B[tracer<br/>sys.monitoring / GDB / JDI]
    B --> C[.avtrace<br/>IR v1 events]
    C --> D[engine<br/>recognises structures, plans steps]
    D --> E[Studio]
```

See [Architecture](docs/ARCHITECTURE.md), the [SDK and CLI reference](docs/SDK.md) and the
[IR schema](docs/architecture/ir-v1/).

## Limitations

- **Not a sandbox.** Traced code runs with your permissions. Only trace code you would run anyway.
- C++ on Windows takes several seconds even for small programs. On macOS it does not work.
- C++ and Java containers longer than 256 elements are cut and the recording is marked incomplete.
- Only the calling thread is recorded.
- C++ and Java need a `main`.
- C++ and Java read piped input to the end before the program starts, so interactive
  (request and response) judge problems deadlock.
- A program that runs forever is not stopped unless you pass `--timeout`.
- The Output tab is the whole run's output, not the output at the current step. Output written
  below the language's normal streams (a Python `os.write(1, ...)` or child process, or a Java run on
  an interactive terminal) is not copied, and JavaScript, TypeScript, Go and C# do not record output.
- This is a beta: the benchmark programs are a sample, and a program unlike them may be shown
  wrongly. Where Algoverse knows it could not read something, it says so and marks the recording
  incomplete.
- The original Next.js web app is archived in [`legacy/web-app`](legacy/web-app/README.md). It is not
  part of the package, is unsupported, and has known vulnerable dependencies; do not run it.

The full list is in [LANGUAGE_SUPPORT.md](LANGUAGE_SUPPORT.md). Problems: see
[Troubleshooting](docs/TROUBLESHOOTING.md).

## How it was checked

[`benchmarks/unseen`](benchmarks/unseen) compares 150 programs with their untraced runs (stdout,
stderr, exit status) and against ground truth; [`benchmarks/fresh`](benchmarks/fresh) is a
second set of 100. [`benchmarks/oracle`](benchmarks/oracle) has 30 programs
that print their own account of every call, state change and alias, which the recording is replayed
against. These check those programs, not every program. Current results:
[FINAL_RELEASE_REPORT.md](FINAL_RELEASE_REPORT.md).

## Contributing, security, licence

[CONTRIBUTING.md](CONTRIBUTING.md) · [SECURITY.md](SECURITY.md) · [CHANGELOG.md](CHANGELOG.md) ·
[MIT licence](LICENSE) · [third-party notices](sdk/python/THIRD_PARTY_NOTICES.md)
