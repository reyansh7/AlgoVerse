# Algoverse

**See your code run.** Algoverse traces a real Python, C++ or Java program and animates what it did:
values, comparisons, writes, the call stack, and the structures you built. No animation code, no API
key, no cloud.

![Python 3.11+](https://img.shields.io/badge/python-3.11%2B-blue) ![License: MIT](https://img.shields.io/badge/license-MIT-green)

Status: **0.2.0, pre-release, not on PyPI.** Install the wheel built from this repository. Read
[Limitations](#limitations) first.

![A Java binary search tree being built, with the recursive call stack](docs/images/studio-tree-java.png)

![Dijkstra in Python: the graph, the distance list and the heap](docs/images/studio-dijkstra-python.png)

## Quick start

```bash
cd studio && npm ci && npm run build && cd ..   # once, builds the viewer into the package
pip wheel ./sdk/python --no-deps -w dist
pip install dist/algoverse-0.2.0-py3-none-any.whl

algoverse doctor                                # which compilers and debuggers were found
algoverse run solution.py
algoverse run solution.cpp
algoverse run Main.java
```

Your source is not modified. Program stdin, stdout, stderr and exit status behave as they do without
Algoverse; Algoverse's own messages go to stderr, prefixed `algoverse:`.

```bash
algoverse run solution.cpp --input input.txt --expected expected.txt   # compare the output
algoverse run Main.java --save rec.avtrace --no-open                   # keep the recording
algoverse export --html -o rec.html rec.avtrace                        # one offline HTML file
```

### Python

```python
from algoverse import trace

@trace(open=True)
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

### C++ and Java

C++ and Java need a program with a `main`. For a LeetCode-style `Solution` class, add a `main` that
builds the inputs and calls your method. Programs that read stdin work with `< input.txt` or
`--input`.

## Toolchains

Python needs nothing extra. For the others, install the tools yourself and put them on `PATH`, or
point `ALGOVERSE_TOOLCHAIN_DIR` at the directory that holds them.

| Language | Needs | Debugger interface |
|---|---|---|
| Python | CPython 3.11 or newer | `sys.monitoring` (3.12+), `settrace` (3.11) |
| C++ | `g++` and `gdb` | GDB/MI |
| Java | a JDK with `javac` and `jdk.jdi` | JDI |

## What has been verified

[`benchmarks/unseen`](benchmarks/unseen) holds 150 programs that are compared with their untraced
runs (stdout, stderr, exit status) and checked against ground truth (call counts, return value,
final array), with each recording validated against the schema and for internal consistency.

| Platform | Python | C++ | Java |
|---|---|---|---|
| Windows 11, CPython 3.13.11, g++ 16.2, gdb 18.1, JDK 26 | 62/62 | 44/44 | 44/44 |
| Ubuntu 26.04 (WSL2), CPython 3.14.4, g++ 15.2, gdb 17.1, JDK 25 | 62/62 | 44/44 | 44/44 |
| macOS | not verified | not verified | not verified |

[`benchmarks/oracle`](benchmarks/oracle) goes further: 30 programs (10 per language) print their
own account of every call, return value, state change and alias, and the recording is replayed and
compared with it. All 30 match on Windows and on Ubuntu. This checks those programs, not every
program.

```bash
python benchmarks/unseen/run.py            # needs jsonschema and the toolchains
python benchmarks/oracle/oracle.py
```

JavaScript, TypeScript, C, Rust, Go and C# adapters are in the tree and keep their tests, but they are
**experimental** and were not part of this verification.

## Performance

Wall time of `algoverse run`, one program at a time
([`perf.py`](benchmarks/unseen/perf.py)). These are tracing times, not your program's speed.
"Windows" is a laptop with MinGW GDB; "Linux" is Ubuntu under WSL2 on the same laptop.
Each cell is first run / repeat run.

| Program | Windows | Linux | Events |
|---|---|---|---|
| Python quick sort | 0.26 s / 0.22 s | 0.10 s / 0.07 s | 191 |
| Python Dijkstra | 0.22 s / 0.23 s | 0.08 s / 0.08 s | 183 |
| Java quick sort | 2.8 s / 1.1 s | 2.6 s / 0.7 s | 190 |
| Java Dijkstra | 3.6 s / 1.5 s | 3.0 s / 1.0 s | 213 |
| C++ quick sort | 8.9 s / 4.7 s | 2.2 s / 1.0 s | 178 |
| C++ Dijkstra | 10.4 s / 7.0 s | 5.1 s / 3.5 s | 131 |

Event counts are the Windows ones; compilers differ slightly.

**C++ is slow on Windows**, where GDB answers each request after a pause. Use small inputs.

## How it works

```mermaid
flowchart LR
    A[your program] --> B[language tracer<br/>sys.monitoring / GDB / JDI]
    B --> C[(.avtrace<br/>IR v1 events)]
    C --> D[engine<br/>recognises structures, plans steps]
    D --> E[Studio]
```

A trace never invents a value. When something is not recorded (a container over the size limit, a
step limit, a debugger failure) the recording says so and is marked incomplete.

## Limitations

- C++ on Windows takes several seconds even for small programs, and deep recursion takes minutes.
  On Linux most small programs finish within 3 s.
- Containers longer than 256 elements (C++, Java) are cut and the trace is marked incomplete.
- C++ and Java need a `main`; there is no automatic LeetCode harness for them.
- C++ and Java read piped input to the end before the program starts, so interactive
  (request and response) judge problems deadlock when another program drives them.
  Input typed at a terminal is passed to the program as it runs; no automated test
  covers that path. Python has no such restriction.
- C++ pairs and plain structs held in containers are recorded as text, for example
  `{x=1, y=2}`, not as objects with fields.
- Only the calling thread is recorded.
- Python 3.11 records fewer library calls than 3.12+ (module functions such as `heapq.heappush`).
- C++ pointer structures reachable only through global variables are not drawn.
- A program that runs forever is not stopped for you.
- Tracing is not a sandbox. Traced code runs with your permissions.

## Troubleshooting

| Symptom | Fix |
|---|---|
| A compiler or debugger is reported missing | Run `algoverse doctor`; set `ALGOVERSE_TOOLCHAIN_DIR` |
| `no main function was found` | Add a `main` that calls your method |
| The run seems to hang before compiling | It is reading stdin: pipe a file, or use `--input` |
| No browser should open | `--no-open` or `ALGOVERSE_OPEN=0` |

## Development

```bash
cd sdk/python && python -m pytest -q
cd packages/trace && npm test
node scripts/check-no-algorithm-branching.mjs
```

See [`CONTRIBUTING.md`](CONTRIBUTING.md), [`SECURITY.md`](SECURITY.md), the
[IR schema](docs/architecture/ir-v1/) and the [Python API](docs/architecture/api.md).

## Roadmap

Faster C++ tracing, verification on macOS, harnesses for `Solution`-only
files, then promoting the other six languages.

## Licence

MIT. See [`LICENSE`](LICENSE).
