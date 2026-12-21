# Algoverse

**See your code run.** Algoverse executes your real Python, C++ or Java program under a tracer or
debugger, records what it actually did, and replays it step by step in a local viewer. No animation
code, no account, no cloud. Zero Python dependencies.

> **Beta (`0.2.0b2`).** A pre-release for trying it out and reporting problems. Install it with
> `--pre` or an exact pin; once a stable release exists, plain `pip install` skips pre-releases.

![Dijkstra in Python: the graph, the distance list and the heap](https://raw.githubusercontent.com/reyansh7/AlgoVerse/main/docs/images/studio-dijkstra-python.png)

```bash
pip install --pre algoverse          # or: pip install algoverse==0.2.0b2
```

```python
from algoverse import trace

@trace
def bubble_sort(arr):
    for i in range(len(arr) - 1):
        for j in range(len(arr) - i - 1):
            if arr[j] > arr[j + 1]:
                arr[j], arr[j + 1] = arr[j + 1], arr[j]
    return arr

bubble_sort([5, 4, 3, 2])
```

Or from the shell:

```bash
algoverse run script.py
algoverse run solution.cpp
algoverse run Main.java
algoverse doctor
```

C++ needs `g++` with `gdb`, and Java needs a JDK, on `PATH` or under `ALGOVERSE_TOOLCHAIN_DIR`.
The tools are not inside the package. Both need a program with a `main`.

| Language | Level |
|---|---|
| Python 3.11+, Java | Supported |
| C++ | Supported on Windows and Linux, with named gaps; slow on Windows; not on macOS |
| JavaScript, TypeScript, C, Rust, Go, C# | Experimental: may be wrong or incomplete |

**Algoverse is not a sandbox.** Traced code runs with your permissions.

Limits to know: C++ on Windows records every step and each takes time (394 events took about 5 s,
1,721 events about 36 s); C++ does not work on macOS; Studio's Output tab shows the whole run's
output (up to 256 KiB per stream), not the output at the current step; a recording holds what your
program held and printed, so treat it like a log.

- [Full documentation](https://github.com/reyansh7/AlgoVerse#readme)
- [SDK and CLI reference](https://github.com/reyansh7/AlgoVerse/blob/main/docs/SDK.md)
- [Language support and limitations](https://github.com/reyansh7/AlgoVerse/blob/main/LANGUAGE_SUPPORT.md)
- [Troubleshooting](https://github.com/reyansh7/AlgoVerse/blob/main/docs/TROUBLESHOOTING.md)
