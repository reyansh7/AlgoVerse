# Final release report: Algoverse 0.2.0b1 (first beta)

Date: 2026-12-15. Branch `release/v0.2.0-finalize`, on top of `main` at `ecb785a`. Supersedes the
report for the unreleased `0.2.0` (see Git history); that version was never uploaded and is folded
into `0.2.0b1`.

## Verdict

**GO for a beta release of Python, C++ and Java, after the owner-side steps below. No code blocker
is open.** Nothing has been merged, tagged or published.

| | Windows | Linux | macOS |
|---|---|---|---|
| Python | GO | GO | GO (tests only, not benchmarked) |
| Java | GO | GO | GO (tests only, not benchmarked) |
| C++ | GO, but slow | GO | **not supported** |
| JavaScript, TypeScript, C, Rust, Go, C# | experimental | experimental | experimental |

**Blockers that only the owner can clear** (none is a code change):

1. Create the trusted publishers on TestPyPI and PyPI (exact values in
   [docs/RELEASING.md](../RELEASING.md) and [below](#trusted-publisher-configuration)).
2. Create the GitHub environments `testpypi` and `pypi` (checked 2026-12-15: there are none).
3. Enable private vulnerability reporting (disabled today; [SECURITY.md](../../SECURITY.md) tells
   reporters to use it) and Dependabot alerts (disabled today).
4. **Merge to `main` before the real PyPI upload.** The PyPI page links to `docs/SDK.md` and
   `docs/TROUBLESHOOTING.md` on `main`; both return 404 there until the merge. (The TestPyPI rehearsal
   does not need the merge.)

**Scope.** Python, C++ and Java only. The other six languages were not changed in behaviour; their
tests are in the same run and pass.

## What changed in this pass

Each item below was requested, and each has a commit.

| # | Request | Commit | Evidence |
|---|---|---|---|
| 1 | Stale source-line pointer at the Finished step | `d38108c` | Engine fix with a unit test (`finished.pointer.test.ts`) and a browser test (`studio/e2e/m4.spec.ts`). |
| 2 | stdout and stderr in Studio and offline HTML | `8402227` | Recording format: one `x-io` event per stream that produced output, at most 256 KiB each; above the cap the recording carries a `max_bytes` gap and is marked incomplete. Python, C++ and Java adapters; Studio output panel; HTML export. Tests: `test_output_capture*.py`, `OutputPanel.test.ts`, `studio/e2e/output.spec.ts`. |
| 3 | Isolate the vulnerable Next.js app | `6df9bfb` | Moved to `legacy/web-app/` with its lockfile removed on purpose and a README that says why. Root `npm audit`: 20 vulnerabilities before (2 critical, 9 high, 7 moderate, 2 low), **0 after**. Studio audit: 0. The architecture gate still scans the same layers (104 files, 11 layers) and now fails if a scanned layer is missing. |
| 4 | Keep full C++ fidelity | (no code change for speed) | See [C++ fidelity](#c-fidelity). No step is skipped. |
| 5 | PyPI name and beta versioning | `78d4ee3` | `algoverse` returns 404 on pypi.org and test.pypi.org (JSON and simple index), re-checked 2026-12-15 03:44. Version `0.2.0b1` (PEP 440); `test_version_consistency.py` fails if `pyproject.toml`, `__version__` or any adapter's `adapter_version` disagree. |
| 6 | Documentation | `5767fa1`, `12c1e76` | README, [LANGUAGE_SUPPORT.md](../../LANGUAGE_SUPPORT.md), [SECURITY.md](../../SECURITY.md), CHANGELOG, release notes, SDK docs, IR docs, PyPI page. |
| 9 | Rehearsal and publisher setup | this commit | [docs/RELEASING.md](../RELEASING.md). Nothing was uploaded. |

One documentation claim was **wrong and has been corrected** (`12c1e76`): the README, release notes and
PyPI page said `pip` would not pick the beta by default. While `0.2.0b1` is the only version on the
index, a plain `pip install algoverse` does install it (PEP 440; observed in a clean venv). Once a
stable release exists, pip skips betas.

## Evidence

All numbers were measured in this pass unless marked otherwise.

| Check | Result |
|---|---|
| Full Python suite, Windows, local (`tests` and `tests_gate`) | 862 passed, 8 skipped, 6 expected failures, 135 subtests passed, 0 failed (834 s) |
| Same suite in CI on `5767fa1` | Ubuntu 837 / 800 passed (3.12 to 3.14 / 3.11), Windows 835 / 798, macOS 739 / 702; 0 failed in all 12 cells |
| Engine (`packages/trace`) | 339 of 339 |
| Scene 7 of 7, CLI 2 of 2, schemas 36 of 36, trace corpus 21 of 21 | passed (root `npm run test:*`) |
| Studio unit tests | 93 of 93 (`npm test`, local); `studio/src/*.test.ts` 21 of 21 |
| Studio type check | clean |
| Studio Playwright end-to-end | **46 of 46**, locally and in CI |
| Architecture gate | 104 files clean across 11 layers, 2 documented allowlist entries |
| `benchmarks/unseen` | 150 of 150 (Python 62, C++ 44, Java 44) |
| `benchmarks/fresh` | 100 of 100 (Python 33, C++ 33, Java 34) |
| `benchmarks/oracle` | 60 of 60 recorded values match ground truth |
| `npm audit` | root 0, Studio 0 |
| GitHub CI on `5767fa1` | **27 of 27 jobs passed**; Trace conformance passed |
| Secret and PII scan of the 5 pushed commits (38,357 added lines) | no keys, tokens, private keys, JWTs or personal paths; 4 hits were fictional sample e-mails in a test program |

Notes on those numbers:

- The local Windows count is higher than CI's Windows count (862 against 835): CI skips 27 more tests
  than this machine, which has every language toolchain installed. The skips were not itemised per
  test for CI.
- **Skips (8 locally), by the reason pytest prints:** four need a POSIX terminal, one is the opt-in
  10-minute soak, one needs shell-script fakes, one is about Windows job objects and one about POSIX
  signal exit status. The **6 expected failures** are async bodies and worker threads, documented as
  not traced. The single warning is a `dateutil` deprecation inside a dependency of the tests.
- The first local e2e run reported 15 failures. All 15 were `ffmpeg` missing from this shell's
  Playwright cache (a tool problem, not a product one). With the user-level cache they pass:
  **46 of 46**. Nothing was weakened or skipped.
- CI after `5767fa1` has not been run for the later commits (`12c1e76` and the documentation commit that
  carries this report). They change Markdown only, except that `sdk/python/README.md` is the PyPI page
  and is therefore inside the sdist. Their CI result is in the hand-off message.

### Wheel and sdist, clean environments

`python scripts/verify_wheel.py --outside <temp>` builds both files, strips Node from `PATH`, installs
into a new venv outside the checkout with `--no-index`, and runs `doctor`, `run --save`, `inspect`,
`export --html` and `open --no-browser`. It passed (`VERIFY OK`, `doctor exit 0`) on the final sources,
with `PYTHONPATH` unset (a first run of a side test was invalid for that reason, and was redone).

| File | Bytes | SHA-256 |
|---|---|---|
| `algoverse-0.2.0b1-py3-none-any.whl` | 535,785 | `30093f71e7a2e51793fbab1ca90c36aef5eff297ca0dd67f7f67b5e6c32f387d` |
| `algoverse-0.2.0b1.tar.gz` | 588,345 | `e52d375d17743553d10ce3f25d8972be77b0c0c37f14dc3ec2105033da53846c` |

These hashes are for the local build of `12c1e76`; CI builds its own files (sdists are not
byte-reproducible across machines, and the upload uses CI's files, not these).

- `twine check --strict`: passed for both.
- Metadata: version `0.2.0b1`, `Development Status :: 4 - Beta`, Python 3.11 or newer, MIT, **no
  runtime dependencies** (only a `dev` extra).
- Contents: 87 files in the wheel including the bundled Studio (`index.html` and 5 assets) and
  `runtime/JavaTrace.java`. No `legacy`, `node_modules`, tests or `.env`. A scan of every file in both
  archives found no secret patterns and no personal paths.
- The sdist also installs into its own clean venv: `algoverse --version` prints `0.2.0b1`, `doctor`
  reports the packaged Studio, Python is `verified`.
- The Studio bundle built from source has the same file names (`index-CQaK-JB-.js`, `index-BQgnx7Uh.css`)
  in this working tree and in a clean export, which is a reproducibility signal.

### C++ fidelity

The question was whether capturing output costs C++ any steps. Five programs were traced with the code
before and after the change (`gdbmi.py` differs by 21 added lines, all for capture):

- Kruskal (394 events), matrix spiral (63) and backtracking permutations (1,721) are **identical event
  for event** once the per-run timestamps and session ids are removed. Each recording gains one `x-io`
  event (stdout; these programs print nothing to stderr) and its event count rises by one. Line events are unchanged in all five (for example 171 / 171
  and 865 / 865).
- The other two differ only in **uninitialised memory**, which also differs between two runs of the old
  code: a never-written `int` reads 32758 or 32759 across runs of either build, and a heap value read
  9862848 in one old run and 11960000 in another. The tracer records what is in memory.

C++ on Windows is as slow as before (about 5 s for 394 events, about 36 s for 1,721). It was not sped up
by skipping steps. Details: [PERFORMANCE_REPORT.md](PERFORMANCE_REPORT.md).

## Security assessment

[SECURITY.md](../../SECURITY.md) is current. Algoverse is **not a sandbox** and says so: it runs the program
you give it with your privileges.

- Python package: no runtime dependencies. Studio and root `npm audit`: 0 vulnerabilities.
- The vulnerable Next.js application is archived in `legacy/web-app/`, outside the package and outside
  Studio. It still contains the old vulnerable dependency versions in its manifest, its lockfile is
  removed, and its README says not to deploy it. It is not published and nothing builds it.
- GitHub secret scanning and push protection are enabled. A pattern scan of every pushed commit in this
  pass found nothing.
- Accepted risks stay as documented: the one-time browser code is tied to a user on Linux only; the
  experimental JavaScript, TypeScript and Go tracers open local ports; a program can interfere with its
  own tracer; output capture means a traced program's output is stored in the recording and in exported
  HTML (do not share recordings of programs that print secrets).

## Known limitations

Full list: [LANGUAGE_SUPPORT.md](../../LANGUAGE_SUPPORT.md). The ones most likely to matter:

- C++ on Windows is slow from about 100 steps up. macOS C++ is not supported.
- C++ named gaps (`std::variant`, `std::multimap`, a class returned by value, pointers to scalars, a
  vector of structs, others) are reported in the recording.
- Python containers past 1,000 items are cut at the first 1,000 and marked `trunc`; C++ and Java stop at
  256 and say incomplete.
- A long-running program can use most of a gigabyte before the recording limit stops it.
- Output over 256 KiB per stream is cut and the recording is marked incomplete.
- Windows C, C++ and Rust refuse a command-line argument containing a double quote when input is
  redirected.
- The archived web app has 78 tests, of which 2 golden-file tests fail; they were not regenerated.
- macOS is covered by tests only, not by benchmarks.
- One Studio item remains from the earlier report: the Java chart scales bars to the whole run.
  (The stale Finished-step pointer and the missing program output are fixed in this pass.)

## Other findings (not blocking)

- CI does not run the 21 `studio/src/*.test.ts` tests (they pass locally).
- Root scripts `build:packages`, `copy:embed` and `check:embed-drift` refer to the retired
  `packages/player-embed`. They were stale before this pass and were left alone.
- Personal file paths appear in some tracked evidence files and in `CLAUDE.md`.
- The Playwright suite rewrites tracked images in `docs/architecture/m6-evidence/` every time it runs, and
  the benchmarks rewrite `benchmarks/unseen/results.json`. These are left as working-tree changes
  and were not committed.
- A TestPyPI file name can be uploaded once. Changing anything after the rehearsal means either
  accepting that or moving to `0.2.0b2` everywhere.

## Trusted publisher configuration

For the owner to complete by hand. Both are pending publishers (the project does not exist yet).

| Field | TestPyPI ([form](https://test.pypi.org/manage/account/publishing/)) | PyPI ([form](https://pypi.org/manage/account/publishing/)) |
|---|---|---|
| PyPI Project Name | `algoverse` | `algoverse` |
| Owner | `reyansh7` | `reyansh7` |
| Repository name | `AlgoVerse` | `AlgoVerse` |
| Workflow name | `publish.yml` | `publish.yml` |
| Environment name | `testpypi` | `pypi` |

GitHub (Settings, Environments): `testpypi` with no rules; `pypi` with the owner as required reviewer
and a deployment-tag rule `v*`. Settings, Code security: private vulnerability reporting on, Dependabot
alerts on.

## Release sequence (every step waits for its own approval)

1. Owner: the manual setup above.
2. Rehearsal, from the branch, no merge needed:
   `gh workflow run publish.yml --ref release/v0.2.0-finalize -f target=testpypi`, then
   `pip install --index-url https://test.pypi.org/simple/ algoverse==0.2.0b1` in a clean venv.
3. Merge `release/v0.2.0-finalize` into `main`.
4. Tag the merge commit `v0.2.0b1` and push the tag (CI, then the `pypi` reviewer approves, then upload).
5. `gh release create v0.2.0b1 --verify-tag --prerelease ...`

The exact commands are in [docs/RELEASING.md](../RELEASING.md). A `dry-run` dispatch builds and
verifies the files and uploads nothing.
