# Verification of the candidate answering the `1166509` QA report

Run by the author of the changes on 2026-12-25. **Nothing here is independent verification**, nothing
is pushed, and CI has not run on these commits.

## Which commit each result belongs to

Product code (`sdk/python/algoverse`, `packages/trace/src`, `studio/src`) is that of `e077df5`.
`a9e7b60` changes only two check scripts and the corpus fixtures; later commits change only documents.
The push will add one more commit (Linux visual snapshot baselines), so CI and the independent review
must verify that later SHA, not these.

## Checks

| Check | Commit | Result |
|---|---|---|
| Python suite, Windows (`tests`, `tests_gate`) | `e077df5` | 1,544 passed, 10 skipped, 6 xfailed |
| Python suite, Linux | `e077df5` | 1,473 passed, 81 skipped, 6 xfailed; 9 failed because the test copy lacked `viewer/dist` and leaked a Windows `tsc`. Rerun of those files: 33 passed, 6 skipped (no Node) |
| Engine tests, Studio tests, root `npm` checks, typecheck, local-path check | `e077df5` | all passed |
| ruff, mypy (Linux, Windows, macOS settings, tests) | `e077df5` | clean |
| Playwright, Windows | `e077df5` | 55 passed, 2 skipped |
| Oracle corpus | `e077df5` | 60/60 |
| Import-time gate | `e077df5` | passed (17.2 ms, limit 200 ms) |
| `test:pycorpus` | `e077df5` | **failed** (also fails at `1166509`; not in CI). Fixed in `a9e7b60`, then passed twice, with schema, replay and engine tests |
| Wheel and sdist: build, offline install, record, open, export | `a9e7b60` | passed, now also requiring the legacy viewer's files |

## The QA matrix, on Linux (`a9e7b60`)

The QA runner's own case discovery and pass rule: traced stdout and exit status equal the native run.

| Set | Runs | Pass | Recorded completely | Said complete with a gap |
|---|---:|---:|---:|---:|
| CP72 | 1,920 | 1,920 (QA at `1166509`: 1,831) | 1,748 (QA: 1,159) | 0 |
| Adversarial (40 families) | 138 | 137 | 102 | 0 |
| Error and path fixtures | 28 | 28 judged by each fixture's expected result | 20 | 0 |

"Said complete with a gap" cannot see the unflagged cases listed under [Open](#open). The QA figures
were measured on another machine, so budget cut-offs are not exactly comparable.

| CP72 by language | Complete, QA at `1166509` | Complete now | Cut off by the budget | Other stated gap |
|---|---:|---:|---:|---:|
| Python | 638 | 638 | 0 | 2 |
| Java | 69 | 601 | 13 | 26 |
| C++ | 452 | 509 | 36 | 95 |

The one adversarial failure is `A24` in C++: a program in several files does not link, because one
source file is traced (L-27). The most common C++ gap after the budget is a return value that was not
observed (39 runs).

**Not run.** The 7 malformed-trace fixtures and the original programs of the historical regressions are
not in the QA archive. The 38 historical regressions were therefore not retested, and no substitute
programs were used. The frozen Stage 3 corpus was not read or run.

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

The long cases are in the [C++](L01_CPP_CENSUS.md) and [Java](L02_JAVA_CENSUS.md) censuses.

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

Built on Linux from `a9e7b60` with the Studio built on Windows. **Not for publishing**: rebuild from the
final SHA. Reproducibility of the build was not checked.

```
a97c1cd06059bdc90c95ff309c11ad27107de3a212c6c8d45286bdd9f2de3989  algoverse-0.2.0b2-py3-none-any.whl
b37352548bd5640210ccfa5d4333bd6268b06e25f7441d0c991c48c8f1047767  algoverse-0.2.0b2.tar.gz
```

## Score, by the QA report's ten categories

A self-assessment by the author, to be replaced by the independent one.

| # | Category | QA | Self | Why |
|---|---|---:|---:|---|
| 1 | Candidate integrity, CI, build | 7.0 | 7.5 | Builds fixed; CI has not run |
| 2 | Observational correctness, reliability | 6.0 | 9.0 | 1,920/1,920; multi-file C++ fails |
| 3 | Completeness and honesty | 5.5 | 7.0 | Listed false completeness fixed; three unflagged cases remain |
| 4 | Recognition and parity | 4.0 | 5.5 | 32 of 72 still draw differently; no new review |
| 5 | Narration, attribution, determinism | 5.5 | 7.0 | Garbage values and misattribution fixed |
| 6 | Studio | 6.5 | 7.0 | Main layout faults fixed; readability limits above |
| 7 | Regressions, robustness, errors | 7.0 | 7.5 | Fixtures pass; historical regressions not retested |
| 8 | Performance | 5.0 | 6.0 | Every run finishes; long ones are cut off |
| 9 | Architecture | 5.5 | 6.5 | Boundaries enforced; `trace_native` is still one function |
| 10 | Security and packaging | 6.0 | 7.5 | Items above |
| | **Total** | **58.0** | **70.5** | |

**By the QA report's hard gates this is still not a GO.**

## Open

**P1, needs the maintainer's decision** (details in the [ledger](QA_1166509_LEDGER.md)):

- L-01: long C++ runs are not recorded completely (58 of the 81 census cases).
- L-02: the 8 Java census cases are still cut off by the budget.
- L-09: minified C++ loses its structure; the recording says so.

**Recordings that say `complete: true` although something is missing.** These break the project's rule
and are not in the 55 findings:

- C and C++ `FILE*` and stream objects are not recorded, and no gap says so.
- A constructor call inside an initialiser list or a second argument can be missed
  (`pick(new T(1), new T(2))` records one call). `1166509` does the same.
- On Windows, a process started by a C or C++ program with `system()` is not detected.

P2 and P3 findings that are partly fixed or open are in the ledger.
