# Algoverse 0.2.0

The first public release. Algoverse runs your real program under a tracer or debugger and replays
what it did: values, comparisons, writes, the call stack and the structures you built. It works
offline and needs no animation code.

```bash
pip install algoverse
algoverse run solution.py
```

## Supported

- **Python** 3.11 to 3.14 on Windows, Linux and macOS.
- **Java** with a JDK.
- **C++** with `g++` and `gdb` on Windows and Linux.

JavaScript, TypeScript, C, Rust, Go and C# are included as **experimental**: recordings may be wrong
or incomplete.

## Know before you use it

- Algoverse is not a sandbox. Traced code runs with your permissions.
- C++ tracing takes several seconds on Windows and does not work on macOS.
- C++ and Java need a `main`.

See [language support](https://github.com/reyansh7/AlgoVerse/blob/main/LANGUAGE_SUPPORT.md), the
[changelog](https://github.com/reyansh7/AlgoVerse/blob/main/CHANGELOG.md) and
[security notes](https://github.com/reyansh7/AlgoVerse/blob/main/SECURITY.md).
