<div align="center">

<img src="docs/images/logo.svg" alt="AlgoVerse logo" width="72" height="72">

# AlgoVerse

**Don't just execute code. Understand its execution.**

An open-source runtime execution tracer for Python, C++ and Java. It runs your real program,
records what it did, and replays it step by step in a local viewer. No animation code, no account,
no API key.

[![PyPI](https://img.shields.io/pypi/v/algoverse?include_prereleases&label=PyPI)](https://pypi.org/project/algoverse/)
[![CI](https://github.com/reyansh7/AlgoVerse/actions/workflows/ci.yml/badge.svg)](https://github.com/reyansh7/AlgoVerse/actions/workflows/ci.yml)
[![Python versions](https://img.shields.io/pypi/pyversions/algoverse)](https://pypi.org/project/algoverse/)
[![License: MIT](https://img.shields.io/github/license/reyansh7/AlgoVerse)](LICENSE)

[Quickstart](#quickstart) · [Languages](#supported-languages) · [How it works](#how-it-works) ·
[Validation](#validation) · [Roadmap](#roadmap) · [Docs](#documentation) ·
[PyPI](https://pypi.org/project/algoverse/) · [Releases](https://github.com/reyansh7/AlgoVerse/releases) ·
[Report a bug](https://github.com/reyansh7/AlgoVerse/issues/new/choose)

</div>

> **Public beta (`0.2.0b2`).** Python and Java have the fewest known gaps. C++ works with
> [named gaps](LANGUAGE_SUPPORT.md) and is slow on Windows. Read [Limitations](#limitations) first.

![A Java binary search tree being built, with the recursive call stack, in AlgoVerse Studio](docs/images/studio-tree-java.png)

## Quickstart

You need Python 3.11 or newer. Nothing else is required for Python programs.

```bash
pip install algoverse
```

Save this as `solution.py`:

```python
def bubble_sort(nums):
    n = len(nums)
    for i in range(n):
        for j in range(n - i - 1):
            if nums[j] > nums[j + 1]:
                nums[j], nums[j + 1] = nums[j + 1], nums[j]
    return nums

print(bubble_sort([5, 2, 9, 1, 7]))
```

```bash
algoverse run solution.py
```

The program runs, prints `[1, 2, 5, 7, 9]` as usual, and Studio opens in your browser. Press play,
or step with the arrow keys. Add `--no-open` to record without opening a browser.

**Pinned install.** While only pre-releases exist on PyPI, plain `pip install algoverse` installs the
newest one. Once a stable release exists, pip skips pre-releases unless asked. For a reproducible
setup, pin the version:

```bash
pip install "algoverse==0.2.0b2"
```

Check the environment and any C++ or Java toolchain with `algoverse doctor`. On Windows write
`python`; on Linux and macOS it may be `python3`. To build from source instead, see
[CONTRIBUTING.md](CONTRIBUTING.md).

## Why AlgoVerse

- **Real execution.** Your program is run by the real interpreter, compiler and debugger. What you
  see comes from what the tracer observed, not from a simulation or a model reading the source.
- **Automatic visualization.** Arrays, trees, graphs, linked lists, stacks, heaps and tables are
  recognised from the shape of the recorded data, not from function or variable names.
- **Multilingual.** Python, Java and C++ produce the same recording format, so one viewer serves all
  three.
- **Local-first.** Everything runs on your machine. Nothing is uploaded, and there is no telemetry.
- **Execution evidence.** A value the tracer cannot read is recorded as a `gap` and the recording is
  marked incomplete. A trace never invents a value.
- **Offline replay.** A recording is a file. Replay it later, or export it as one self-contained
  HTML file.
- **Unchanged behaviour.** stdin, stdout, stderr and the exit status match the untraced program.
  AlgoVerse's own messages go to stderr, prefixed `algoverse:`.

It is for students learning algorithms, educators preparing explanations, competitive programmers
debugging a solution, and developers who want to see what a program actually did.

## Examples

Each example is self-contained. Run it with `algoverse run <file>`.

<details open>
<summary><b>Python</b>: also available as a decorator</summary>

The `solution.py` above is complete. To trace one function from Python code:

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
</details>

<details>
<summary><b>Java</b>: needs a JDK; save as <code>Main.java</code></summary>

```java
public class Main {
    static int binarySearch(int[] nums, int target) {
        int lo = 0, hi = nums.length - 1;
        while (lo <= hi) {
            int mid = (lo + hi) / 2;
            if (nums[mid] == target) return mid;
            if (nums[mid] < target) lo = mid + 1;
            else hi = mid - 1;
        }
        return -1;
    }

    public static void main(String[] args) {
        int[] nums = {1, 3, 5, 7, 9, 11};
        System.out.println(binarySearch(nums, 7));
    }
}
```

```bash
algoverse run Main.java
```
</details>

<details>
<summary><b>C++</b>: needs <code>g++</code> and <code>gdb</code>; save as <code>solution.cpp</code></summary>

```cpp
#include <iostream>
#include <unordered_map>
#include <vector>

std::vector<int> twoSum(const std::vector<int>& nums, int target) {
    std::unordered_map<int, int> seen;
    for (int i = 0; i < (int)nums.size(); ++i) {
        auto it = seen.find(target - nums[i]);
        if (it != seen.end()) return {it->second, i};
        seen[nums[i]] = i;
    }
    return {};
}

int main() {
    std::vector<int> r = twoSum({2, 7, 11, 15}, 9);
    std::cout << r[0] << " " << r[1] << "\n";
}
```

```bash
algoverse run solution.cpp
```
</details>

C++ and Java need a program with a `main`. For a LeetCode-style `Solution` class, add a `main` that
builds the inputs and calls your method. More commands:

```bash
algoverse run solution.cpp --input input.txt --expected expected.txt   # feed stdin, compare stdout
algoverse run Main.java --save rec.avtrace --no-open                   # keep the recording
algoverse export --html -o rec.html rec.avtrace                        # one offline HTML file
algoverse inspect rec.avtrace                                          # summary in the terminal
algoverse open rec.avtrace                                             # replay it later
```

If a Java or C++ run seems to hang, it is reading piped input to the end. Pass `--input FILE`, or
redirect stdin from the null device (`</dev/null` on Linux and macOS, `< NUL` in Windows `cmd`).
The [SDK and CLI reference](docs/SDK.md) lists every option.

## Supported languages

| Language | Status | Needs on your machine |
|---|---|---|
| Python | Supported | CPython 3.11 or newer |
| Java | Supported | a JDK (`javac`, `jdk.jdi`) |
| C++ | Supported on Windows and Linux, with [named gaps](LANGUAGE_SUPPORT.md) | `g++` and `gdb` |
| JavaScript, TypeScript, C, Rust, Go, C# | Experimental: may be wrong or incomplete | see `algoverse doctor` |

The experimental languages are included but outside the scope of this beta's claims. Their tests
pass; they have no ground-truth benchmark programs.

**Toolchains.** Python needs nothing extra. For C++ and Java, install the tools and put them on
`PATH`, or point `ALGOVERSE_TOOLCHAIN_DIR` at the directory that holds them.

| Platform | C++ | Java |
|---|---|---|
| Windows | [w64devkit](https://github.com/skeeto/w64devkit) or MSYS2 MinGW-w64 (`g++`, `gdb`) | any current JDK |
| Linux | `sudo apt install g++ gdb` | `sudo apt install default-jdk` |
| macOS | not supported (no usable GDB) | any current JDK |

Use a current GDB. The old MinGW.org toolchain (GDB 7.6) works for simple programs but cannot read
maps and sets.

**Performance.** These are tracing times, not your program's speed. Median wall time per run over
the benchmark programs, from [PERFORMANCE_REPORT.md](docs/reports/PERFORMANCE_REPORT.md):

| Language | Windows | Linux (WSL2) |
|---|---|---|
| Python | about 0.2 s | under 0.1 s |
| Java | about 1.5 s | about 1.1 s |
| C++ | 4 to 5 s | about 1.5 s |

C++ on Windows is slow because every executed line is a debugger stop and none are skipped. Beyond
roughly 100 steps the median is a few seconds; long runs and deep recursion can stretch into tens of
seconds as a tail cost. Deep recursion costs more in every language.

## How it works

```mermaid
flowchart LR
    P["Your program<br/>Python · C++ · Java"] --> T

    subgraph T["Tracers (real runtime)"]
        direction TB
        T1["Python<br/>sys.monitoring / settrace"]
        T2["C++<br/>g++ + GDB/MI"]
        T3["Java<br/>javac + JDI"]
    end

    T --> R["Recording (.avtrace)<br/>IR v1 events · values · source locations · gaps"]
    R --> E["Engine<br/>rebuilds state · recognises structures · plans steps"]
    E --> S["Studio<br/>local viewer on 127.0.0.1"]
    R --> X["Offline HTML export"]
```

| Stage | What it does | Status in `0.2.0b2` |
|---|---|---|
| Tracer | Runs the program under the language's own runtime or debugger and records line, call, value-change and output events. | Released (beta) |
| Recording (IR v1) | One JSON Lines event per line, with a [JSON schema](docs/architecture/ir-v1/avtrace-v1.schema.json). Values that could not be read are explicit `gap` events. | Released (beta) |
| Engine | Rebuilds program state from events, recognises data structures from their shape (no algorithm-name branching), and plans animation steps. | Released (beta); a deeper rewrite is [in development](#roadmap) |
| Studio | React viewer with code, structure, call stack and output panels. Bundled in the wheel; works offline. | Released (beta) |
| Offline export | The recording and the viewer in a single HTML file. | Released |

Details: [Architecture](docs/ARCHITECTURE.md) and the [IR schema](docs/architecture/ir-v1/).

## Validation

Results of the `0.2.0b1` release validation. They describe that release, not every later commit,
and they check the benchmark programs, not every possible program.

| Check | Result |
|---|---|
| Python test suite (Windows, local) | 862 passed, 8 skipped, 6 expected failures, 0 failed |
| Same suite in CI | 0 failed in all 12 platform and Python-version cells |
| Engine tests (`packages/trace`) | 339 of 339 |
| Studio end-to-end tests (Playwright) | 46 of 46 |
| `benchmarks/unseen`: traced vs untraced stdout, stderr, exit status, and ground truth | 150 of 150 (Python 62, C++ 44, Java 44) |
| `benchmarks/fresh`: a second, independent set | 100 of 100 (Python 33, C++ 33, Java 34) |
| `benchmarks/oracle`: recordings replayed against each program's own account of its calls and writes | 60 of 60 recorded values match |
| `npm audit` (Studio and root tooling) | 0 vulnerabilities |

Evidence: [FINAL_RELEASE_REPORT.md](docs/reports/FINAL_RELEASE_REPORT.md) (method, skips and caveats),
[PERFORMANCE_REPORT.md](docs/reports/PERFORMANCE_REPORT.md), [LANGUAGE_SUPPORT.md](LANGUAGE_SUPPORT.md),
[`benchmarks/`](benchmarks/).

## Roadmap

| Capability | Status |
|---|---|
| Distribution on PyPI | Released |
| Python, Java and C++ tracing | Released (beta) |
| Studio viewer | Released (beta) |
| Offline HTML export, Output tab | Released |
| JavaScript, TypeScript, C, Rust, Go, C# tracers | Experimental |
| More precise semantic engine and step planning | Partly in `0.2.0b2` (beta); more in development |
| Universal pointer and range animations | Partly in `0.2.0b2` (beta); more in development |
| Production support for more languages | Planned |
| Cross-language differential debugging | Planned |
| Automatic failure localization | Planned |
| Empirical complexity analysis | Planned |
| IDE extensions | Planned |

"In development" work lives on a branch and is not released. This README will show new screenshots
and capabilities only after the new implementation is verified.

## Limitations

- **AlgoVerse is not a sandbox.** Traced code runs with your permissions. Only trace code you would
  run anyway.
- C++ on Windows takes several seconds even for small programs. C++ does not work on macOS.
- C++ and Java containers longer than 256 elements are cut and the recording is marked incomplete.
  Python cuts at 1,000 items and marks them `trunc`.
- Only the calling thread is recorded. Async bodies and worker threads are not traced.
- C++ and Java need a `main`.
- C++ and Java read piped input to the end before the program starts, so interactive
  (request and response) judge problems deadlock.
- A program that runs forever is not stopped unless you pass `--timeout`.
- The Output tab shows the whole run's output (up to 256 KiB per stream), not the output at the
  current step. Output written below the language's normal streams is not copied.
- This is a beta. A program unlike the benchmark programs may be shown wrongly. Where AlgoVerse
  knows it could not read something, it says so and marks the recording incomplete.
- A recording and an exported HTML file contain observed values and captured output (each stream
  is capped at 256 KiB; truncation is recorded as a gap). Do not share them if the program handled
  secrets.
- The original Next.js web app is archived in [`legacy/web-app`](legacy/web-app/README.md). It is
  unsupported and has known vulnerable dependencies; do not run it.

The full list is in [LANGUAGE_SUPPORT.md](LANGUAGE_SUPPORT.md).

## Documentation

| Topic | Where |
|---|---|
| CLI and Python API reference | [docs/SDK.md](docs/SDK.md) |
| Language support and recorded types | [LANGUAGE_SUPPORT.md](LANGUAGE_SUPPORT.md) |
| Troubleshooting | [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md) |
| Architecture | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) |
| Recording format (IR v1) | [docs/architecture/ir-v1/](docs/architecture/ir-v1/) |
| Release report and benchmarks | [FINAL_RELEASE_REPORT.md](docs/reports/FINAL_RELEASE_REPORT.md), [PERFORMANCE_REPORT.md](docs/reports/PERFORMANCE_REPORT.md) |
| Release notes | [docs/RELEASE_NOTES_0.2.0b2.md](docs/RELEASE_NOTES_0.2.0b2.md), [CHANGELOG.md](CHANGELOG.md) |

**Troubleshooting in brief.** Run `algoverse doctor` first: it lists each compiler and debugger,
its version and where it was found. If `algoverse` is not found after install, use
`python -m algoverse`. To report a problem, include `algoverse doctor --json` and the smallest
program that shows it.

## Contributing

Contributions are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) covers building from source, the
checks to run and where a change belongs. Please follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## Security

AlgoVerse is not a sandbox, and the beta has not had an independent security review. The local
Studio server listens on `127.0.0.1` only. Each browser launch receives a one-time code that redeems
for the hub process's API token (one token per hub, reused across programs on that hub). Nothing is
sent off the machine. See [SECURITY.md](SECURITY.md), including how to report a vulnerability privately.

## License

[MIT](LICENSE). Third-party notices: [sdk/python/THIRD_PARTY_NOTICES.md](sdk/python/THIRD_PARTY_NOTICES.md).
