# Shipped-dependency licence audit (M7)

Checked on 2026-12-02 (Asia/Calcutta). This is an audit of what **ships in
the 0.2.0 wheel and sdist**, not of every build-time tool.

## Runtime Python

The `algoverse` package declares `dependencies = []`. The tracer, IR writer,
hub, CLI, HTML export, and doctor use the standard library only (ADR-0009).
No third-party Python package is imported at runtime.

The package itself is MIT (`LICENSE`).

## Shipped Studio (`algoverse/_studio`)

The wheel includes the built Studio (HTML, CSS, JS, worker). Third-party
code that is bundled into those files:

| Package | Role in the bundle | SPDX | Source checked |
|---|---|---|---|
| react 19.2.4 / react-dom 19.2.4 | Studio UI | MIT | https://raw.githubusercontent.com/facebook/react/main/LICENSE |
| Algoverse Studio + `packages/trace` IR engine | application code compiled into `index-*.js` / `worker-*.js` | MIT | this repository's `LICENSE` |

Vite, TypeScript, tsx, Playwright, ruff, pytest, Hypothesis, and jsonschema
are **build or test only** and are not installed with the wheel. Their
licences were recorded in `docs/architecture/m2-licenses.md` (2026-11-29).

No GPL, AGPL, or similarly copyleft dependency is shipped in the wheel.
If a future Studio dependency would be bundled, this file must be updated
before a release is prepared.

## Corpus and examples

`corpus/` includes programs from TheAlgorithms/Python at pin
`30507bbe41397065728167fb09aa820f9fce8dc7`, MIT. See
`corpus/LICENSE-TheAlgorithms.md`. Those files are not installed by the
wheel (they live in the repository, not in the `algoverse` package).

## External toolchains (not shipped)

Language adapters other than Python shell out to compilers and debuggers
installed on the machine. None of the following is vendored in the
wheel or sdist:

| Tool | Used for | Typical SPDX | Notes |
|---|---|---|---|
| Node.js | JavaScript / TypeScript tracing | MIT | User-installed |
| TypeScript `tsc` | TypeScript emit + source maps | Apache-2.0 | User-level npm install |
| gcc / g++ / gdb | C, C++, Rust (gdb) | GPL-3.0-or-later | System or user-level; not redistributed |
| javac / jdk.jdi | Java | GPL-2.0-with-classpath-exception (OpenJDK / Oracle JDK) | User-installed JDK |
| Go / Delve (`dlv`) | Go | BSD-3-Clause / MIT | User-level `go install` for Delve |
| rustc (rustup) | Rust | MIT OR Apache-2.0 | User-level rustup |
| .NET SDK | C# compile | MIT | Official `dotnet-install`, user-level |
| Samsung netcoredbg | C# tracing | MIT | User-level; vsdbg is not used |

A PATH `dotnet` host without the SDK, or rustc without a 64-bit gdb on
Windows, is reported unverified or missing. Detecting a toolchain is not
a claim that the wheel redistributes it.
