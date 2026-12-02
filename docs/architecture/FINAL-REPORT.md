# Algoverse FINAL REPORT

**Product:** Algoverse 0.2.0 (prepare, not published)
**Branch:** `architecture/v1` (local only; never pushed)
**Date:** 2026-12-02, Asia/Calcutta (IST)
**Official machine:** HP Omen 16, AMD Ryzen 7 7840HS, Windows, CPython 3.13.11 / 3.11.9
**Unofficial verification:** Linux box, CPython 3.13.5 / 3.11.18
**Worktree:** `C:\Users\reyan\Algoverse-dev`
**Report commit:** this file is committed after the hardening commit; SHAs are listed in §13.

This is a status report, not a claim that every performance target was met or that the package has been published. Each item is marked **completed**, **partial**, **unverified**, or **deferred**.

## 1. M0–M8 status

| Milestone | Verdict | Notes |
|---|---|---|
| M0 recovery / pre-architecture freeze | **completed** | Recovery worktree `C:\Users\reyan\Algoverse-recovery\checkpoint-wt` is untouched at `45be64c` on `recovery/pre-architecture-m0`, porcelain 0. |
| M1 engineering foundations | **completed** | ADRs, IR v1 spec, API spec, gate tests, first baseline ledger. |
| M2 walking skeleton | **completed** | `algoverse.trace`, IR v1 writer, Studio, hub, diagnostics, M2 checkpoint `e7dc4a5`. |
| M3 reconstruction + 3.11 backend | **completed** | Slot-hint diff, object capture, settrace backend, monitoring fidelity, overhead cuts. |
| M4 evidence-only recogniser | **completed** (with a recorded generalisation **partial**) | ADR-0016, corpus, name-independence tests. heldout2 scores are recorded and were **not** retuned: ops 0.876/0.788, structures 0.781/0.862. |
| M5 Studio scenes / paint | **completed** (60 FPS target **partial**) | String/set/map panels, seek-stable packing, honest paint. Official 50k-mark p95 **32.2 ms / ~31.1 FPS** — 60 FPS **not met**. Representative scenes do make 60 FPS. |
| M6 production Studio | **completed** | v0 load, HTML export, a11y, retirement of the Next.js website from the product path (ADR-0007). |
| M7 prepare-not-publish | **completed** | Real CLI (`run`, `open`, `serve`, `export --html`, `inspect`, `doctor`), wheel+sdist with bundled Studio, Trusted Publishing workflow (manual; will not upload unless the dispatcher types `publish`). Import-latency AC met. |
| M8 language adapters | **completed** | All nine languages have a shipped IR v1 adapter, official conformance 6/6 where the toolchain exists, and a Studio still of a real animation (Python is covered by the existing Studio e2e / examples). |

**Not completed, and not hidden:**

- Structure-mode 20× overhead: **not met** (official 45.83×; 50× **is** met).
- 50k Canvas 60 FPS: **not met** (32.2 ms p95).
- heldout2 generalisation: **gap recorded**, recogniser not retuned.
- GitHub Actions have **never run** on the remote (branch not pushed): CI is **unverified on GitHub**, **completed locally** (same commands).
- Line coverage percent: **unverified**.
- PyPI publish: **deferred** (requires explicit approval).

## 2. Architecture

Algoverse is a **producer** of language-independent IR v1 plus a **Studio** that reconstructs scenes from evidence, not from algorithm names (ADR-0009, ADR-0015, ADR-0016, ADR-0017).

- A program is compiled or parsed, then **really executed** under a language tracer (sys.monitoring / settrace, Node inspector, GDB/MI, Delve, JDI, netcoredbg). The adapter does not invent a trace by walking the AST as if it had run.
- Events are NDJSON IR v1 (`.avtrace`): session, source, frames, lines, values, object mutations (often reconstructed from snapshots), exceptions, gaps, diagnostics, session.end. Provenance is the weakest evidence used.
- Studio plans steps from the trace (`packages/trace` IR engine), renders array / graph / tree / table / heap / list / stack / string / set / map / generic scenes, and can export a standalone HTML file with an inlined worker.
- `algoverse doctor` reports toolchain **verified / unverified / missing** independently of whether an adapter is shipped. Support is advertised only when the adapter is shipped **and** conformance passed where the toolchain exists.

## 3. Stack

| Layer | Choice |
|---|---|
| Python SDK | 3.11–3.14 advertised; official 3.13.11 + 3.11.9. Zero runtime third-party deps. MIT. |
| Tracing (Python) | `sys.monitoring` on 3.12+; `settrace` on 3.11. |
| Tracing (other) | Node inspector, gcc/g++ + gdb, Delve, javac + JDI, rustc + gdb, dotnet + netcoredbg. |
| Studio | Vite + React 19.2.4, TypeScript, `packages/trace` engine, Playwright e2e. Bundled into `algoverse/_studio`. |
| CLI | `python -m algoverse` / the `algoverse` script. |
| Packaging | setuptools, wheel + sdist, version 0.2.0. |
| CI (local recipe) | `.github/workflows/ci.yml` — lint, python matrix, studio, e2e, pack, perf-gate. Not executed on GitHub yet. |

## 4. Repo structure (architecture/v1)

```text
sdk/python/algoverse/     SDK, CLI, tracing, adapters, bundled _studio
sdk/python/tests/         Unit and adapter conformance tests
sdk/python/tests_gate/    Release-gate tests (honesty, security, M2/M3, …)
adapters/conformance/     Language-independent IR v1 checker + fixtures
studio/                   Studio source and Playwright e2e
packages/trace/           IR engine, recogniser, replay, schema
docs/architecture/        ADRs, IR v1, API, M7/M8, this report
benchmarks/               M1 baseline, M5 paint, M7 gates
scripts/                  lint.mjs, verify_wheel.py, m8-screenshot.mjs
.github/workflows/        ci.yml, publish.yml (manual), trace-conformance.yml
```

The pre-architecture Next.js website, Node CLI, and `packages/core` / `player-embed` are **not** the product on this branch (ADR-0007, M6 retirement). Legacy v0 documents may still exist under `docs/`; ADRs win if they conflict.

## 5. Public APIs

Documented in `docs/architecture/api.md`:

- `@trace` / `trace(...)` — record a Python function or script into IR v1. `@visualize` is a deprecated alias.
- `algoverse run FILE --save rec.avtrace` — auto-detect language, compile if needed, trace, preserve exit status.
- `algoverse inspect`, `open`, `export --html`, `serve`, `doctor`.
- Headless: `ALGOVERSE_OPEN=0`. Quiet: `ALGOVERSE_QUIET=1`.
- Toolchain discovery: `ALGOVERSE_TOOLCHAIN_DIR` and per-tool overrides (`ALGOVERSE_TSC`, `ALGOVERSE_RUSTC`, `ALGOVERSE_GDB`, `ALGOVERSE_DOTNET`, `ALGOVERSE_NETCOREDBG`, …).

There is no network API required for offline replay of a recording.

## 6. Supported structures (Studio)

Evidence-driven scenes (not name-branched): **array**, **graph**, **tree**, **table / matrix**, **heap**, **linked list**, **stack / queue**, **string**, **set**, **map**, plus a **generic** object/mutation fallback that is never a blank stage. Call-stack and source panes are always available. Recognition is name-independent (identifiers can be renamed). Unseen algorithms get the generic view.

## 7. Verified language matrix

Re-verified 2026-12-02 (IST). Official = laptop. Unofficial = box.

| Language | Official toolchain | Official conformance | Box toolchain | Box conformance | Still |
|---|---|---|---|---|---|
| Python | CPython 3.13.11 / 3.11.9 | shipped; covered by the full suite | 3.13.5 / 3.11.18 | same | Studio e2e + examples |
| JavaScript | Node v22.13.1 | 6/6 (previously landed; suite green in the full matrix) | Node v24.22.1 | suite green | `docs/architecture/m8-evidence/javascript-studio.png` (77,746 B), `javascript-visual.avtrace` (32,290 B) |
| TypeScript | tsc 5.9.3 | 6/6 in the full matrix | tsc 5.9.3 | suite green | `typescript-studio.png` (69,490 B), `typescript-visual.avtrace` (32,055 B) |
| C | MinGW gcc 6.3.0 + gdb 7.6.1, `-std=c11` | 6/6 in the full matrix | gcc 14.2.0 + gdb 16.3 | suite green | `c-studio.png` (71,684 B), `c-visual.avtrace` (14,002 B) |
| C++ | MinGW g++ 6.3.0 + gdb 7.6.1, `-std=c++14` | 6/6 in the full matrix | g++ 14.2.0 + gdb 16.3 | suite green | `cpp-studio.png` (69,915 B), `cpp-visual.avtrace` (14,159 B) |
| Go | Go 1.26.7 + Delve 1.27.2 | 6/6 in the full matrix | Go 1.27.3 + Delve 1.27.2 | suite green | `go-studio.png` (53,017 B), `go-visual.avtrace` (11,616 B) |
| Java | Oracle JDK 26.0.2 + jdk.jdi@26.0.2 | **re-run 6/6** on 3.13.11 and 3.11.9 | OpenJDK 25.0.5.1 | **re-run 6/6** on 3.13.5 and 3.11.18 | `java-studio.png` (70,536 B, 80 events), `java-visual.avtrace` (11,923 B). Backend `jdi`. |
| Rust | rustc 1.100.1 (windows-gnu) + gdb 18.1 | **re-run 6/6** on 3.13.11 (11.09s) and 3.11.9 | rustc 1.85.1 + gdb 16.3 | **re-run 6/6** | `rust-studio.png` (65,012 B, 100 events), `rust-visual.avtrace` (13,706 B). Backend `gdb-mi`. |
| C# | .NET SDK 10.0.404 + netcoredbg 3.2.0-1 (9744e1f) | **re-run 6/6** on 3.13.11 and 3.11.9 | same SDK + netcoredbg | **re-run 6/6** | `csharp-studio.png` (66,769 B, 100 events), `csharp-visual.avtrace` (13,853 B). Backend `netcoredbg-mi`. |

Java / Rust / C# visual traces contain real `obj.mut` (20 each) and `frame.enter` for the sort routine; they are not source-level fakes. Stills show mid-sort bars, language-specific source (`sortInPlace` / `sort_in_place` / `sortInPlace`), and the caption “Write 3 at index 1 (was 4)”.

`algoverse doctor` **with** `ALGOVERSE_TOOLCHAIN_DIR` on the official laptop: all nine toolchains **verified**, all nine adapters **shipped**. **Without** that env (clean user+machine PATH): typescript **missing**, rust **missing**, go **unverified** (Go present, Delve missing), csharp **unverified** (PATH `dotnet` host without the SDK / netcoredbg). That is honest.

## 8. Screenshots and recordings

All under `docs/architecture/m8-evidence/` (committed PNG + `.avtrace`; standalone HTML is not committed):

- `javascript-studio.png` / `javascript-visual.avtrace`
- `typescript-studio.png` / `typescript-visual.avtrace`
- `c-studio.png` / `c-visual.avtrace`
- `cpp-studio.png` / `cpp-visual.avtrace`
- `go-studio.png` / `go-visual.avtrace`
- `java-studio.png` / `java-visual.avtrace`
- `rust-studio.png` / `rust-visual.avtrace`
- `csharp-studio.png` / `csharp-visual.avtrace`

Earlier milestone stills remain under `docs/architecture/m2-evidence/` … `m6-evidence/`. Official language stills were captured with `scripts/m8-screenshot.mjs` over loopback HTTP. Exported HTML is a separate path: it plays from `file://` on the main thread when a module worker cannot start. That was checked in Chromium, not inferred from HTTP playback.

## 9. Terminal diagnostic examples

`algoverse run` compiles or syntax-checks first. Confirmed diagnostics include file and line; the program is not executed. Representative output (reproduced 2026-12-02):

```text
algoverse: ERROR SyntaxError: ... invalid syntax ...
algoverse:   File "bad.py", line 1
algoverse:       1 | x =
algoverse:         |    ^
algoverse:   confirmed (observed): syntax error; the file was not imported or executed

algoverse: ERROR compile error: TS1109: Expression expected.
algoverse:   File "bad.ts", line 1
algoverse:   confirmed (observed): the source could not be compiled; it was not imported or executed

algoverse: ERROR compile error: CS1733: Expected expression
algoverse:   File "bad.cs", line 1
algoverse:   confirmed (observed): compile error; the file was not executed
```

The same confirmed-compile-error shape is used for C, C++, Go, Java, and Rust (`confirmed (observed): compile error; the file was not executed`).

## 10. Tests and coverage

| Suite | Official laptop | Box (unofficial) |
|---|---|---|
| `pytest tests tests_gate` 3.13 | **500 passed, 1 skipped, 6 xfailed**, 135 subtests, 186.93s (3.13.11) | same counts, 137.45s (3.13.5) |
| `pytest tests tests_gate` 3.11 | **466 passed, 35 skipped, 6 xfailed**, 135 subtests, 174.28s (3.11.9) | same counts, 139.67s (3.11.18) |
| Java / Rust / C# adapters alone | re-run 18/18 on each interpreter | re-run 18/18 on each interpreter |
| `ruff check` (E9/F) | pass (ruff installed into `.venv` as the declared dev extra) | pass (ruff 0.17.6) |
| Architecture gate (`scripts/lint.mjs`) | pass (2 pre-existing allowlisted exceptions) | pass |
| Studio `tsc --noEmit` | pass | pass (box copy of Studio) |
| Studio `npm test` | **52/52** | not re-run as official |
| Playwright e2e (`PW_CHANNEL=chrome`) | **32/32** after a test fix (see below) | not re-run (no Chrome channel here as official) |
| M7 import gate | **10.56–11.86 ms**, PASS vs 30 ms | not the official AC |

The 34 extra 3.11 skips are tests that require CPython 3.12+ `sys.monitoring`. The 6 xfailed tests are pre-existing expected failures, not new regressions.

Playwright first run this pass was 30 passed / 2 failed: `m5 string` and `m5 map` still expected generic-stage / old captions, but the product shows specialised string and map panels (the point of 91263ed). The e2e checks were updated to assert those panels and current sentences; the two tests then passed, and the full 32 were re-run green. This is a test alignment, not a weakened assertion.

**Line coverage percent: unverified.** pytest-cov is not in the official dev extra run. Test *counts* above are the verified testing evidence.

## 11. Security and dependency / licence audit

- Runtime Python dependencies: **none** (`pyproject.toml` `dependencies = []`). Stdlib only (ADR-0009).
- Package licence: MIT (`LICENSE`).
- Shipped Studio bundle: React 19.2.4 / react-dom 19.2.4 (MIT) plus Algoverse MIT code. Audit: `docs/architecture/licenses.md`.
- Build/test-only tools (Vite, TypeScript, Playwright, ruff, pytest, Hypothesis, jsonschema) are **not** in the wheel; older notes in `docs/architecture/m2-licenses.md`.
- No GPL/AGPL package is shipped in the wheel.
- External toolchains (gcc, gdb, JDK, Go, Delve, rustc, .NET SDK, netcoredbg, Node, tsc) are **not vendored**. netcoredbg is MIT; vsdbg is not used. See the new “External toolchains” section of `licenses.md`.
- Hub / viewer security tests in `tests_gate` (`test_security_hub.py`, `test_security_viewer.py`) are part of the 500-passed official suite.
- The wheel clean-install ran with Node stripped from `PATH` and offline `pip` (`--no-index --find-links`).
- No secrets were added to the repository. `DOTNET_CLI_TELEMETRY_OPTOUT=1` is set by the C# adapter.

## 12. Benchmarks vs M1 / M2 / M3

Official laptop figures unless noted. **Re-measured this pass:** import overhead only. Structure and 50k paint are the previously recorded official numbers (the Python tracer and Studio paint path were not changed in the language-adapter slices).

| Metric | Earlier (M1/M2/M3 era) | After later work | This hardening pass | Target | Verdict |
|---|---|---|---|---|---|
| `import algoverse` / `from algoverse import trace` overhead | M1/M2: 143+ ms class (import 212.30, bare 69.16) | 18.59 ms after 00fda90; M7 gate **13.32 ms** | **10.56–11.86 ms** median | < 30 ms | **met** (PASS) |
| Structure-mode n=200 | M3 first cuts ~216 ms then 79 ms (same 59,924 events, different day) | 7-run median **55.44 ms / 45.83×**, 19,914 events (ef66973) | not re-run | 20× (stretch); 50× gate | **50× met; 20× not met** |
| 50k Canvas paint p95 | n/a at M1 | official **32.2 ms / ~31.1 FPS** (91263ed) | not re-run | 16.7 ms / 60 FPS | **not met** (honest) |
| Studio gzip bundle | — | **88,731** bytes (M5 follow-up) | unchanged this pass | — | recorded |
| heldout2 | n/a | ops 0.876/0.788, structures 0.781/0.862 (f3fa7df) | not retuned | generalisation | **gap recorded** |

M7 `benchmarks/m7/gate.py` official ceiling is 30 ms for import; `--ci` uses a 200 ms band for shared runners and must not be read as the product AC.

## 13. Commit hashes (local `architecture/v1`, never pushed)

| SHA | What |
|---|---|
| e7dc4a5 | M2 checkpoint |
| e36cb08 | M4 recogniser |
| 91263ed | M5 follow-ups (string/set/map panels, honest paint) |
| 34232e3 / e0ae0b8 | M6 Studio + follow-up |
| 75a56f5 / 487f132 | Legacy 50 gate fixes |
| c7e437c / ef66973 / c61817e / 00fda90 / 9c41429 | Import + structure 50× |
| ac278dd / f3fa7df | heldout2 labelled and scored once |
| 350809f / 80c9871 / 1c98a29 | CI, diagnostics, robustness |
| 2645931 | M7 prepare-not-publish |
| 1dc1fa4 | M8 adapter contract |
| a4a7203 | JavaScript adapter |
| d1c8239 | TypeScript adapter |
| 37da6be | C adapter |
| d5196d7 | C++ adapter |
| d651909 | Go adapter |
| 858fc68 | Java adapter |
| a51e5a9 | Rust adapter |
| 2ea8d63 | C# adapter (pre-hardening HEAD; wheel re-verified here) |
| *(hardening commit)* | e2e string/map alignment, doctor docstring, README / licences / PROGRESS / CHANGELOG |
| *(this report)* | `docs/architecture/FINAL-REPORT.md` |

Full table: `docs/architecture/PROGRESS.md`. Preservation at C# land and again after these commits: main checkout `C:\Users\reyan\OneDrive\Desktop\Projects\AlgoVerse` remains **7ced33d**, porcelain **206**, index SHA256 `D8106C306EE9E4F1A246058A1BC551EEFD7A51FC9B52E9D99361AD09F65F814F`. Recovery remains **45be64c**, porcelain 0.

## 14. Wheel clean-install proof

Re-run 2026-12-02 on the official laptop at HEAD **2ea8d63**:

```text
python scripts/verify_wheel.py --outside C:\Users\reyan\Algoverse-m2-staging\m8-wheel-verify
VERIFY OK
  C:\Users\reyan\Algoverse-m2-staging\m8-wheel-verify\dist\algoverse-0.2.0-py3-none-any.whl   (341,505 bytes)
  C:\Users\reyan\Algoverse-m2-staging\m8-wheel-verify\dist\algoverse-0.2.0.tar.gz            (337,470 bytes)
```

The script built the wheel in a venv **outside** the checkout, installed it offline into a second venv with Node/npm stripped from `PATH`, and ran `algoverse doctor` (exit 0), `algoverse run add.py --save` (printed `42`), `inspect`, `export --html`, and `open --no-browser`. Studio is packaged in the wheel (`algoverse/_studio`). Subsequent hardening commits do not change packaged adapter code other than a `doctor` docstring; the wheel contents for tracing are those of 2ea8d63.

## 15. Run instructions

```powershell
cd C:\Users\reyan\Algoverse-dev
$env:PYTHONPATH = "C:\Users\reyan\Algoverse-dev\sdk\python"
$env:ALGOVERSE_TOOLCHAIN_DIR = "C:\Users\reyan\Algoverse-m2-staging\toolchains"
.\.venv\Scripts\python.exe -m algoverse doctor
.\.venv\Scripts\python.exe -m algoverse run adapters\conformance\fixtures\csharp\visual.cs --save rec.avtrace
.\.venv\Scripts\python.exe -m algoverse export rec.avtrace --html -o rec.html
.\.venv\Scripts\python.exe -m algoverse open rec.avtrace
```

From a clean wheel install (no checkout, no Node):

```text
pip install algoverse-0.2.0-py3-none-any.whl
algoverse doctor
algoverse run program.py --save rec.avtrace
algoverse open rec.avtrace
```

## 16. Optional toolchains installed this project (tell the owner)

All **user-level**, outside the checkout, **no admin**, PATH not permanently modified. Directory: `C:\Users\reyan\Algoverse-m2-staging\toolchains` (box: `/workspace/algoverse-toolchains`).

- TypeScript **5.9.3** (local npm)
- Delve **1.27.2** (`go install`)
- rustup **stable-x86_64-pc-windows-gnu**, rustc **1.100.1**, plus portable **w64devkit 2.11.0 / GDB 18.1** (MinGW gdb 7.6.1 is 32-bit and cannot load rustc’s x86_64 PE)
- Official `dotnet-install` LTS: SDK **10.0.404**, runtime **10.0.15**
- Samsung **netcoredbg 3.2.0-1092** (MIT, 3.2.0-1 / 9744e1f)

Do not prepend `w64devkit\bin` to `PATH` ahead of rustup’s gnu linker, or `rustc` may fail to link. The Rust adapter finds 64-bit gdb via `ALGOVERSE_TOOLCHAIN_DIR` without that PATH entry. JDK 26.0.2 was already on the laptop; no Java install was required. vsdbg was not installed or used.

## 17. Limitations (honest)

- Structure-mode 20× overhead is **not met** (45.83× official).
- 50k-mark Canvas 60 FPS is **not met** (32.2 ms p95 official).
- heldout2 generalisation gap is **recorded**, not papered over; do not retune on heldout sets.
- C has no language exceptions; the `exc` fixture documents that gap.
- Advertised C/C++ standards on the official laptop are **C11** and **C++14** (gcc 6.3 rejects C17 / C++20). GDB 7.6.1 has no `-catch-throw` MI command; the C++ adapter falls back to the CLI form.
- On Windows, rustc gnu linking fails if a foreign `x86_64-w64-mingw32-gcc` (for example w64devkit) is first on `PATH`.
- netcoredbg `-exec-finish` does not emit `function-finished` / return-value; C# integer returns are harvested with `-var-create` on the `return` expression. `int[]` pretty-prints as `{int[N]}` (`.Length` is not evaluable).
- Without `ALGOVERSE_TOOLCHAIN_DIR`, optional languages are missing or unverified on a default laptop PATH.
- CI workflows have not run on GitHub.
- Line coverage percent is unverified.
- AST lens stays off (standing rule).
- The package is **not published**.

## 18. Release readiness

**Ready as a local 0.2.0 prepare-not-publish artefact.** Not ready to publish until Reyansh explicitly approves a push/tag/upload.

Already in place: MIT licence, changelog, doctor, wheel+sdist, offline clean-install proof, Trusted Publishing workflow that is dry-run by default, nine shipped adapters, honest doctor, documented limitations.

Not in place for a public release: a pushed `architecture/v1` (or a release branch), a GitHub Actions green run, a PyPI project trusted-publisher confirmation, a decision about the 20× / 60 FPS / heldout2 gaps (ship with documented misses, or defer), and an explicit “publish” approval.

## 19. Exact steps before publishing

Do **not** do these until Reyansh says so. No step below has been performed.

1. Confirm the three documented performance/semantic gaps are acceptable for 0.2.0 (structure 20×, 50k 60 FPS, heldout2) or defer the upload.
2. Push `architecture/v1` to the origin (or a chosen release branch). This is the first time remotes would see this history.
3. Let `.github/workflows/ci.yml` run on GitHub; fix anything the Ubuntu/Windows/macOS matrix finds that local Windows + the Linux box did not.
4. Tag `v0.2.0` only after CI is green and this report still matches HEAD.
5. Re-run `python scripts/verify_wheel.py --outside <dir-outside-checkout>` on the tagged commit; keep the wheel and sdist as release artefacts.
6. Configure PyPI Trusted Publishing for the repository (the workflow already exists). Do a dry-run first.
7. Dispatch `.github/workflows/publish.yml` only with the confirmation word `publish`. Never use a password upload as a workaround.
8. After upload, install the published wheel in a fresh venv (no Node), run `algoverse doctor` and a Python `algoverse run` smoke, and check the PyPI landing page (licence, README, version).

## 20. Preservation

Main checkout and recovery were not written to during this work. Last check (and repeated after the commits that add this file):

- Main: `C:\Users\reyan\OneDrive\Desktop\Projects\AlgoVerse`, HEAD `7ced33d`, porcelain **206**, index SHA256 `D8106C306EE9E4F1A246058A1BC551EEFD7A51FC9B52E9D99361AD09F65F814F`.
- Recovery: `C:\Users\reyan\Algoverse-recovery\checkpoint-wt`, HEAD `45be64c`, branch `recovery/pre-architecture-m0`, porcelain 0.
- Worktree: `## architecture/v1` (no upstream), no push.
