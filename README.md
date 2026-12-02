# Algoverse

Language-independent algorithm animation and diagnostics. You write a normal
program; Algoverse traces a real execution into **IR v1** (`.avtrace`) and
replays it in **Studio** — not a catalogue of hand-built DSA templates.

Status: **0.2.0, prepare-not-publish.** The `architecture/v1` branch is local
only (not pushed). Nothing has been uploaded to PyPI. The final status
report is [`docs/architecture/FINAL-REPORT.md`](docs/architecture/FINAL-REPORT.md).

```text
program.py / .js / .ts / .c / .cpp / .go / .java / .rs / .cs
    → algoverse run --save rec.avtrace
    → IR v1 (frames, lines, values, exceptions)
    → Studio (bundled in the wheel) or `algoverse export --html`
```

## Quick start

```bash
pip install algoverse-0.2.0-py3-none-any.whl   # once a wheel is built locally
algoverse doctor
algoverse run path/to/program.py --save rec.avtrace
algoverse inspect rec.avtrace
algoverse open rec.avtrace
algoverse export --html -o rec.html rec.avtrace
```

`rec.html` is one file. Double-click it. It plays with no network, server, Node, or Python. A module worker is used when the browser allows one; a `file://` page runs the same session on the main thread.

From this repository, after `cd studio && npm run build` so
`sdk/python/algoverse/_studio` exists:

```bash
pip install -e "./sdk/python[dev]"
algoverse run examples/m5/insertion_shift.py --save rec.avtrace
```

The runtime Python package has **zero third-party dependencies**. Node is
not required to install or use a built wheel. Optional language toolchains
(compilers and debuggers) live on the machine, not in the wheel — see
below.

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
| [`sdk/python/README.md`](sdk/python/README.md) | SDK install |

Older v0.x planning documents under `docs/` (and a retired Next.js
website that may still exist as untracked or main-checkout files) are
historical. Where they conflict with the architecture ADRs, the ADRs win.

## Licence

MIT. See [`LICENSE`](LICENSE).
