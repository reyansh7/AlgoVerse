# Algoverse 0.2.0b1 (beta)

The first beta. Algoverse runs your real program under a tracer or debugger and replays what it did:
values, comparisons, writes, the call stack and the structures you built. It works offline and needs
no animation code.

This is a **pre-release**. Once a stable release exists, `pip` will skip betas unless you ask. While
`0.2.0b1` is the only version on the index, a plain `pip install algoverse` also picks it (PEP 440:
a pre-release is used when nothing else matches), so say what you mean:

```bash
pip install --pre algoverse          # or: pip install algoverse==0.2.0b1
algoverse run solution.py
```

## Supported

- **Python** 3.11 to 3.14 on Windows, Linux and macOS.
- **Java** with a JDK.
- **C++** with `g++` and `gdb` on Windows and Linux, with named gaps.

JavaScript, TypeScript, C, Rust, Go and C# are included as **experimental**: recordings may be wrong
or incomplete.

## New in this beta

- Studio has an **Output tab** with what the program printed to stdout and stderr, for the whole run.
  Recordings and exported HTML files contain it. Python, Java and C++ are covered; each stream is kept
  up to 256 KiB, and a longer one is cut, flagged and marks the recording incomplete.
- The **Finished** step now points at the line where execution ended, not at a stale line from an
  earlier call.
- The original Next.js web app is archived under `legacy/web-app` and no longer in the install tree.

## Know before you use it

- Algoverse is not a sandbox. Traced code runs with your permissions.
- C++ tracing records every step and each costs time on Windows (about 13 to 21 ms): 394 events took
  about 5 s and 1,721 events about 36 s. It does not work on macOS.
- C++ and Java need a `main`.
- The Output tab is the whole run's output, not the output at the current step.
- A beta has had less use than a stable release. The benchmark programs are a sample of programs, not
  every program.

See [language support](https://github.com/reyansh7/AlgoVerse/blob/main/LANGUAGE_SUPPORT.md), the
[changelog](https://github.com/reyansh7/AlgoVerse/blob/main/CHANGELOG.md) and
[security notes](https://github.com/reyansh7/AlgoVerse/blob/main/SECURITY.md).
