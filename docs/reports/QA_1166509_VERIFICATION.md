# Verification of the candidate answering the `1166509` QA report

Run by the author of the changes on 2026-12-25 and 26. **Nothing here is independent verification**, nothing
is pushed, and CI has not run on these commits.

## Which commit each result belongs to

The candidate is `b9b752a`; later commits change only documents. These results are **not from one run on
one commit**:

| Commit | What it adds | What was run on it |
|---|---|---|
| `e077df5` | | parity, before and after timings, screenshots, security review |
| `9bd184f` | a C or C++ line that starts a process on Windows makes the recording incomplete | every check, including the Python and Java figures below |
| `bac52e4`, `9cbe7b6`, `b9b752a` | a one-line method with a braced loop reports its return value; on lines with several loops, or a one-line `do`, a variable is no longer read before it is set, and is named when it cannot be recorded | on `b9b752a`, all the C and C++ checks: tests on Windows and Linux, lint, types, census, oracle corpus, unseen benchmark, the C++ part of the QA matrix, historical regressions, wheel |

The push will add one more commit (Linux visual snapshot baselines), so CI and the independent review
must verify that later SHA, not these.

## Checks

| Check | Result |
|---|---|
| Python suite, Windows (`tests`, `tests_gate`) | 1,555 passed, 10 skipped, 6 xfailed |
| Python suite, Linux | 1,485 passed, 89 skipped, 6 xfailed (no Node, Rust, Go or C# there) |
| Engine tests, Studio tests (1,167), root `npm` checks, typecheck, local-path check | all passed |
| Playwright, Windows | 55 passed, 2 skipped |
| Oracle corpus | 60/60 |
| Import-time gate | passed (17.3 ms, limit 200 ms) |
| Wheel and sdist: build, offline install, record, open, export, legacy viewer files | passed |
| ruff, mypy (Linux, Windows, macOS settings, tests) | clean, again on `b9b752a` |
| C and C++ tests on `b9b752a`, Windows / Linux | 431 passed, 1 skipped / 423 passed, 9 skipped |

## The QA matrix, on Linux

The QA runner's own case discovery and pass rule: traced stdout and exit status equal the native run.

| Set | Runs | Pass | Recorded completely | Said complete with a gap |
|---|---:|---:|---:|---:|
| CP72 | 1,920 | 1,920 (QA at `1166509`: 1,831) | 1,755 (QA: 1,159) | 0 |
| Adversarial (40 families) | 138 | 137 | 102 | 0 |
| Error and path fixtures | 28 | 22 by the pass rule, 28 by each fixture's expected result | 20 | 0 |

The six that fail the pass rule (a syntax error, two compile errors, a missing header, a missing source
file and an unwritable output path) are expected to exit non-zero, and do.

"Complete" means complete within what the adapter records. C++ iterators, function objects and streams,
and Java lambdas, iterators, streams, exceptions and I/O objects, are not recorded as values: the trace
carries a `capture_scope` note, not a gap, as at `1166509`. "Said complete with a gap" also cannot see
the unflagged cases listed under [Open](#open). The QA figures were measured on another machine, so
budget cut-offs are not exactly comparable.

| CP72 by language | Complete, QA at `1166509` | Complete now | Cut off by the budget | Other stated gap |
|---|---:|---:|---:|---:|
| Python | 638 | 638 | 0 | 2 |
| Java | 69 | 601 | 13 | 26 |
| C++ | 452 | 516 | 35 | 89 |

The C++ counts depend on the speed of the machine, because long runs stop at a time budget. Across runs on
`4d24f1b`, `bac52e4` and `b9b752a`, 516 to 518 of the 640 runs and 25 to 26 of the 81 census cases were complete.
One further run of `b9b752a`, on a busy machine, gave 515 and 21; four of the census cases it cut off were then
recorded completely by both `bac52e4` and `b9b752a`, run alternately.

The one adversarial failure is `A24` in C++: a program in several files does not link, because one
source file is traced (L-27). The most common C++ gap after the budget is still a return value that was
not observed (31 runs; 39 before one-line union-find methods reported theirs). The ones left have other causes: from reading
two of the programs, one declares a destructor, which turns off finishing out of a function, and one
returns a struct written as `{a, b, c}`.

## Historical regressions

The QA runner's registry and checks, on the original programs found in the earlier QA bundle: 31 of 38.
The other 7 (`evidence/repro`) are in neither archive and were not run.

| Result | Cases |
|---|---:|
| Fixed by the runner's check | 25 |
| Fixed by the report's follow-up check (every reported graph edge drawn once, no arrow on an undirected self-loop) | 4 |
| Still failing | 2 |

- `D12` LC0212 Java: 50 panels, most of them the short-lived `d` and `dirs` arrays. The QA report
  recorded the same 50 at `1166509` as partly fixed.
- `N-C1` LC0037 C++: the check expects the run to be killed at 45 s with exit 124, which QA saw at
  `1166509`. Now recording stops at its time budget, the program finishes with its own exit status and
  the recording says incomplete. It is still not a complete recording (part of L-01).

**Not run.** The 7 malformed-trace fixtures are not in the QA archive. The frozen Stage 3 corpus was not
read or run.

## Cross-language parity

The QA runner's automated classifier over the 72 problems' typical input, comparing what each language
draws:

| | `1166509` | now |
|---|---:|---:|
| Same scene and structures in all three, step counts differ | 36 | 40 |
| Different | 36 | 32 |

This is not the report's reviewed judgement of 18 problems with incorrect semantics. That review has not
been repeated.

## Performance

150 programs with known answers, one at a time on one idle Linux machine. All pass on both sides.
Each tree ran its own copy of the script, which changed only in typing and redaction.

| Traced seconds, median / max | `1166509` | now |
|---|---:|---:|
| Python (62) | 0.09 / 0.12 | 0.09 / 0.13 |
| C++ (44) | 1.72 / 5.09 | 1.49 / 3.10 |
| Java (44) | 1.14 / 3.24 | 1.14 / 3.19 |

The long cases are in the [C++](L01_CPP_CENSUS.md) and [Java](L02_JAVA_CENSUS.md) censuses. On `9bd184f`
all 81 C++ and 8 Java census cases again exit with the program's output.

## Studio

The three recordings the maintainer showed (CF474F Java and C++, CF786B Python) were opened on the final
build: no page errors, and the panel headers do not overlap. Two readability problems remain:

- CF474F C++: a segment-tree node cuts its struct value off (`{g=1,…`), so it cannot be read.
- CF786B Python: the graph's centre is crowded, edge labels lie close together, and the panel's caption
  is cut off.

Full-width desktop, dark theme only, last step only. No screen-reader or usability testing was done.

## Security

A read-only review by a separate agent found no critical or high issue. Fixed since: the Node inspector
address visible to other local users, a planted viewer cache, an unbounded compressed recording, and
script names read as compiler options. `npm audit --omit=dev` reports no vulnerabilities at the root or
in Studio; the SDK has no runtime dependencies. No secret scan of the Git history was run.

Still open, all low: the wheel build installs the newest `pip`, `build`, `setuptools` and `wheel`;
some workflow actions are pinned by tag; Delve accepts several clients (Go is deferred); the compile
cache does not check who owns a shared `ALGOVERSE_CACHE`; `CLAUDE.md` holds one real home path.

## Artifacts

Built on Linux from `b9b752a` with the Studio built on Windows. **Not for publishing**: rebuild from the
final SHA. Reproducibility of the build was not checked.

```
004cdf115a4c46683a6a8395113792dfc7b28a4e4aa0a673289261eba153560e  algoverse-0.2.0b2-py3-none-any.whl
e9dd993d91362d9a11cc318e1725643c66b773e9861cca0d1fe4ed5e3b0279e0  algoverse-0.2.0b2.tar.gz
```

## Score, by the QA report's ten categories

A self-assessment by the author, to be replaced by the independent one.

| # | Category | QA | Self | Why |
|---|---|---:|---:|---|
| 1 | Candidate integrity, CI, build | 7.0 | 7.5 | Builds fixed; CI has not run |
| 2 | Observational correctness, reliability | 6.0 | 9.0 | 1,920/1,920; multi-file C++ fails |
| 3 | Completeness and honesty | 5.5 | 7.0 | Listed false completeness fixed; unflagged cases remain |
| 4 | Recognition and parity | 4.0 | 5.5 | 32 of 72 still draw differently; no new review |
| 5 | Narration, attribution, determinism | 5.5 | 6.5 | Reported garbage values and misattribution fixed; other cases remain |
| 6 | Studio | 6.5 | 7.0 | Main layout faults fixed; readability limits above |
| 7 | Regressions, robustness, errors | 7.0 | 7.5 | Fixtures pass; 29 of the 31 runnable regressions fixed |
| 8 | Performance | 5.0 | 6.0 | Every run finishes; long ones are cut off |
| 9 | Architecture | 5.5 | 6.5 | Boundaries enforced; `trace_native` is still one function |
| 10 | Security and packaging | 6.0 | 7.5 | Items above |
| | **Total** | **58.0** | **70.0** | |

**By the QA report's hard gates this is still not a GO.**

## Open

**P1, needs the maintainer's decision** (details in the [ledger](QA_1166509_LEDGER.md)):

- L-01: long C++ runs are not recorded completely (56 of the 81 census cases).
- L-02: the 8 Java census cases are still cut off by the budget.
- L-09: minified C++ loses its structure; the recording says so.

**Recordings that say `complete: true` although they are wrong or missing something.** These break the
project's rules, are not in the 55 findings, and `1166509` does the same:

- C++: a constructor with only an initialiser list may not appear as a call. The objects' values are
  recorded. `pick(new T(1), new T(2))` shows one of the two calls, and `P p;` none.
- C++: struct members and array elements that the program has not set are recorded as whatever memory
  held. After `P p; p.x = 1;` the unset `p.y` shows a number such as `32758`.
- C++: in `g = 100; lam(1);`, where `lam` is a lambda, the change `g = 100` is recorded inside the
  lambda's call, not in the caller.

**Also seen during this work, not fixed and not re-run for this report** (Python): `os.abort` leaves no
recording; an interrupt can end with a different exit status; `sys.getrecursionlimit()` reports 50 more
than untraced; `fork` can add a `DeprecationWarning` to the traced program's error output.

**Known limit of the Windows process check.** It reads the source line, so a process started through a
function pointer or a library of the program's own is not seen.

P2 and P3 findings that are partly fixed or open are in the ledger.
