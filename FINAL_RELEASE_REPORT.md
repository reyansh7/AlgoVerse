# Final release report: Algoverse 0.2.0

Date: 2026-12-14. Branch `release/v0.2.0-finalize`, on top of `main` at `ecb785a` (the merge of PR 2).

## Verdict

**GO** to publish 0.2.0 as a beta, supporting Python, Java and C++, with the limitations below.
Three things must happen first, each needing the owner: merge this branch, set up PyPI trusted
publishing, and create the two GitHub environments (see [Release commands](#release-commands)).

| | Windows | Linux | macOS |
|---|---|---|---|
| Python | GO | GO | GO (tests only, not benchmarked) |
| Java | GO | GO | GO (tests only, not benchmarked) |
| C++ | GO, but slow | GO | **not supported** |
| JavaScript, TypeScript, C, Rust, Go, C# | experimental | experimental | experimental |

**Scope of this pass:** Python, C++ and Java only. JavaScript, TypeScript, C, Rust, Go and C# were
not improved; their tests stay green and their behaviour is unchanged. They stay experimental.

## What it is

A CLI and Python SDK that trace a program into one recording format (IR v1), and a local web viewer
(Studio) that replays it. Python is traced in process with `sys.monitoring`; C, C++ and Rust through
GDB; Java through JDI. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and
[LANGUAGE_SUPPORT.md](LANGUAGE_SUPPORT.md).

## Verified commit

Code commit **`cb56982`** (batched GDB commands). Commits after it change documentation only.
The previous code commit was `83d939a`.

| Check | Result |
|---|---|
| GitHub CI on `cb56982` | see [CI status](#ci-status) |
| Trace conformance on `cb56982` | passed |
| Full suite, Windows (local, on `cb56982`) | 840 passed, 8 skipped, 6 expected failures, 0 failed |
| Full suite, Ubuntu (WSL2, local, on `83d939a`, before the batching change) | 766 passed, 83 skipped, 6 expected failures, 0 failed. Not re-run locally on `cb56982`; CI covers Ubuntu. |
| Recorded-values check (`benchmarks/oracle`) | 60 of 60 on Windows, Linux and CI |
| 150-program and 100-program sets | 250 of 250 on Windows and on Linux |
| Studio engine tests (CI) | 86 of 86 |
| Studio Playwright end-to-end (CI) | 43 of 43 |
| Performance gate | import 17.7 ms (limit 30) |
| Wheel and sdist in a clean environment (`scripts/verify_wheel.py`) | passed on Windows and in CI |
| `twine check --strict` | passed |
| README quick start, fresh clone and fresh virtual environment, Windows | passed |
| Exported HTML | no external references found |

CI test counts (tests passed / skipped), measured on `83d939a`. The batching change adds 4 tests
and removes none:

| | 3.11 | 3.12 | 3.13 | 3.14 |
|---|---|---|---|---|
| Ubuntu | 771 / 78 | 808 / 41 | 808 / 41 | 808 / 41 |
| Windows | 768 / 72 | 805 / 35 | 805 / 35 | 805 / 35 |
| macOS | 676 / 173 | 713 / 136 | 713 / 136 | 713 / 136 |

**Skips** are tests whose toolchain or platform is absent: C and C++ on macOS (no usable GDB), the
experimental languages where their tools are not installed, Windows-only cases elsewhere and the
reverse, and on 3.11 the tests that compare the two Python tracing backends. The **6 expected failures** are async
bodies and worker threads, which are documented as not traced.

Not run: the README quick start on Linux or macOS by hand; macOS benchmarks; Studio rendering speed.

## Performance

Median per program over the 150-program set: Python 0.17 s (Windows) and 0.06 s (Linux); Java
1.51 s and 1.1 s; C++ 4.4 to 4.9 s and 1.45 s before this pass.

This pass sent the GDB start-up and breakpoint commands in one batch (each command sent alone costs
about 15 ms on Windows). The recording of the test program was the same before and after, and the full suite, the 250
benchmark programs and the 60 recorded-value checks pass. Three programs that are in neither
benchmark set, warm, median of four runs: Python KMP 0.18 s, Java longest increasing subsequence
1.20 s, C++ Kruskal (43 lines, 395 events) **5.22 s**.

The 3 s target is **met for Python and Java and for small C++ programs (6 lines: 1.1 to 1.3 s),
and missed for C++ on Windows from about 100 steps up**. The remaining cost is one debugger resume
per source line at about 15 ms each; avoiding it would mean skipping lines, which was not done.
Details, memory and method: [PERFORMANCE_REPORT.md](PERFORMANCE_REPORT.md).

## Checked by hand in this pass

Unseen programs (Python KMP, Java longest increasing subsequence, C++ Kruskal) were traced, and the
recorded values were compared with the program's own results, including every state of the C++
union-find array step by step. Studio was driven in a real browser: scrubber and keyboard moves
forward and back give the same state, a narrow (mobile) window lays out correctly, and an exported
HTML file opens with no network access. Screenshots were reviewed by eye, not only asserted.

## Found and fixed in this pass

- **C, C++ and Rust lost every command-line argument when input was redirected or piped.** This is
  the most serious defect found, and the earlier test runs had not caught it.
- **C, C++ and Rust lost output lines that looked like debugger messages** (`=== result ===`,
  `*** stars ***`), on Windows and Linux. The recording was marked incomplete, the output was wrong.
- Studio drew a list cut at 1,000 items as a chart of the whole list, and counted its hidden items
  wrongly.
- A refused argument on Windows ended in a Python traceback.
- `--expected` could reject correct C++ output when a character arrived in two pieces.
- The Windows console pipe could be read by other users.
- A timed-out run was left running on systems without `ps`.
- `algoverse serve --open` never opened the browser.
- Temporary copies of inputs were left behind.
- The legacy viewer would listen on a public address.
- A terminal test raced on macOS and failed on the merged `main`.
- The package did not carry the licence notices of the libraries in Studio.

The fixes for arguments, the pipe, cleanup, `serve --open`, the viewer, the terminal race and the
copy of `--input` have regression tests. The other two temporary files and the licence notices do not
(the notices were checked in the built wheel).

## Security assessment

A read-only review covered the hub, the one-time browser code, Studio, the HTML export, GDB control,
subprocesses and temporary files. It found no release blocker in the supported parts. Algoverse is
**not a sandbox** and does not claim to be.

- `npm audit` for Studio: 0 vulnerabilities. The Python package has no runtime dependencies.
- **The old Next.js web app at the repository root has 20 known vulnerable dependencies (2 critical,
  9 high).** It is not in the package. Do not deploy it; upgrade or remove it.
- A pattern scan of the whole Git history found no keys or tokens. GitHub secret scanning is on.

Accepted risks, described in [SECURITY.md](SECURITY.md): the one-time code is tied to a user on Linux
only; the experimental JavaScript, TypeScript and Go tracers open unauthenticated local ports; a
program can interfere with its own tracer; the legacy viewer takes
recordings from any local process.

Smaller items left open: each traced run keeps a small watcher process until the parent exits (Linux
and macOS); `--timeout` can overrun by up to 15 s under a debugger.

## Known limitations

The full list is in [LANGUAGE_SUPPORT.md](LANGUAGE_SUPPORT.md). The ones most likely to matter:

- C++ named gaps: `std::variant`, `std::multimap`, a class returned by value, pointers to scalars,
  a vector of structs and others. These are reported in the recording.
- Python containers past 1,000 items: the first record holds the first 1,000, marked `trunc`, and the
  recording still says complete. C++ and Java stop at 256 and say incomplete.
- A long-running program can use about 840 MB of memory before the recording limit stops it.
- C, C++ and Rust on Windows refuse an argument with a double quote when input is redirected.
- C++ and Java need a `main`, and read piped input to the end before starting.
- An old GDB (MinGW.org 7.6) records less, and says so.
- Go can record a wrong value after `sort.Ints`; one-line C# methods record no values, without a gap.
- C++ on Windows is slow for programs of about 100 steps or more (5 s for 175 steps); see Performance.
- Studio's final "Finished" step can show a stale line pointer and answer text; Studio does not show
  the program's own output; the Java chart scales bars to the whole run.
- A run killed hard (not by `--timeout`) can leave its temporary directory behind.
- macOS is covered by tests only, not by benchmarks, and C++ is not supported there.

## CI status

`cb56982` (CI run 49370502287): all four Windows jobs, which hold the changed GDB code, passed, and
so did Trace conformance. One job, "Unseen programs java 1/2", failed at its
`actions/download-artifact` step with `ECONNRESET` (a GitHub network error) before any Algoverse code
ran, and the "All 150 programs accounted for" job failed because that shard was missing. Only the
failed jobs were re-run, with no change to code or tests. Result of the re-run: **27 of 27 jobs passed**.

The release dry run (`publish.yml`, target `dry-run`, uploads nothing) is run on the documentation
commit that follows; its result is in the hand-off message, not in this file.

## Release artifacts

`algoverse-0.2.0-py3-none-any.whl` and `algoverse-0.2.0.tar.gz`, built and verified by
`.github/workflows/publish.yml`. The name `algoverse` was free on PyPI and TestPyPI on 2026-12-14.
Release notes: [docs/RELEASE_NOTES_0.2.0.md](docs/RELEASE_NOTES_0.2.0.md).

## Release commands

None of these has been run.

1. On [PyPI](https://pypi.org/manage/account/publishing/) and
   [TestPyPI](https://test.pypi.org/manage/account/publishing/), add a pending trusted publisher:
   project `algoverse`, owner `reyansh7`, repository `AlgoVerse`, workflow `publish.yml`,
   environment `pypi` (on TestPyPI: `testpypi`).
2. In the repository's Settings, create the environments `pypi` (with yourself as required reviewer)
   and `testpypi`. Under Security, turn on private vulnerability reporting.
3. Merge:

```powershell
gh pr create --base main --head release/v0.2.0-finalize --title "Release 0.2.0" --body-file docs/RELEASE_NOTES_0.2.0.md
```

```powershell
gh pr merge release/v0.2.0-finalize --merge
```

4. Rehearse on TestPyPI, and wait for it to pass:

```powershell
gh workflow run publish.yml --ref main -f target=testpypi
```

5. Publish. Pushing the tag runs CI and then uploads to PyPI:

```powershell
git switch main; git pull
```

```powershell
git tag -a v0.2.0 -m "Algoverse 0.2.0"
```

```powershell
git push origin v0.2.0
```

6. Create the GitHub release:

```powershell
gh release create v0.2.0 --verify-tag --title "Algoverse 0.2.0" --notes-file docs/RELEASE_NOTES_0.2.0.md
```

7. After the upload, change the README quick start to `pip install algoverse`.

## Remaining improvements (not blocking)

- Faster C++ tracing on Windows.
- Upgrade or remove the old web app, and remove the legacy viewer.
- Lower memory use for long recordings.
- Harnesses for `Solution`-only C++ and Java files.
- Fix or withdraw the experimental languages' known wrong values.
- Personal file paths appear in some tracked evidence files and in `CLAUDE.md`.
- Unreviewed Rust, Go and C# work remains in a local Git stash.
