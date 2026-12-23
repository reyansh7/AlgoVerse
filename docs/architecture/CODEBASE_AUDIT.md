# Codebase audit

Measured on branch `cursor/rc208-corrective` in December 2026. Each row says what was
measured, what it costs, and what was decided. "Keep" means measured and no change is
justified. Work still open is marked **open**.

## Structure

The four layers and their checks are in [ADR-0018](adr/0018-layer-boundaries-and-contract-checks.md).

| Finding | Evidence | Decision |
|---|---|---|
| No runtime import cycles | TypeScript and Python import graphs | Keep |
| Two type-only cycles | `graphModel.ts` and `layout.ts`; `engine.ts` and `semantics.ts` | Keep: erased at build |
| Engine and Studio boundary held, but unenforced | Studio imports 10 engine modules; the engine imports nothing above it | **Fixed:** `boundary.test.ts` |
| IR contract written three times and drifted | Documented types lacked `FnRef.implicit` | **Fixed:** `contract.test.ts`, `test_ir_schema_current.py` |
| Language-specific checks inside the engine | `graph-evidence.ts`, `recognize.ts` (two), `replay.ts` | **Open:** one table of language traits, so a new language adds a row |
| Adding a language touches several files | adapter module, `adapters/__init__.py`, `judge.py`, CLI suffix map | Keep: flat branches; ADR-0017 is the contract |

## Size and duplication

| Finding | Evidence | Decision |
|---|---|---|
| Large modules | `gdbmi.py` 5,293 lines; `story/profiles.py` 2,707; `engine.ts` 2,593; `monitoring.py` 2,478; `JavaTrace.java` 2,212; `recognize.ts` 2,020; `layout.ts` 1,679; `App.tsx` 1,324 | Deferred: split only after the open correctness fixes, move-only, with identical output before and after |
| Little repeated code | 12-line windows: the two IR type copies, and small blocks between language adapters | Keep: sharing adapter code would couple languages with separate release states |
| Dead Python code: none of substance | 72 of 74 modules reachable from the entry points and lazy public exports. The other two: `corpus.py` (test programs, ships in the package) and a 5-line compatibility shim | Keep |

## Types and errors

| Finding | Evidence | Decision |
|---|---|---|
| Engine tests do not typecheck, and CI does not check them | `tsc -p packages/trace`: test files, plus `Object.hasOwn` against an ES2020 `lib` | **Open:** fix and add the check to CI |
| Python has annotations but no checker | 1,081 of 1,149 functions annotate their return | Deferred: a type checker is a new development dependency (maintainer's call) |
| Broad exception handlers | 130, of which 44 ignore the error; most are in the tracers, which must not disturb the traced program (ADR-0002) | **Open:** not yet reviewed site by site for a swallowed failure that should record a `gap` |

## Dependencies

| Finding | Evidence | Decision |
|---|---|---|
| The Python package has no runtime dependencies | `dependencies = []` | Keep |
| No known advisories | `npm audit --omit=dev` at the root and in `studio/` | Keep |

## Repository

| Finding | Decision |
|---|---|
| Internal reports in the root | **Fixed:** moved to `docs/reports/`. `PROGRESS.md` stays: `CLAUDE.md` names it |
| No line-ending rule, so Windows checkouts differed from CI | **Fixed:** `.gitattributes` |
| A stray debugging script in `studio/` | **Fixed:** removed |
| Legacy stack that ADR-0013 marked for removal is still here: `story/`, `viewer/`, `player-embed`, `packages/react` | **Maintainer's call.** `story/` and `viewer/` still serve the public `visualize()` API, so removing them breaks callers. `packages/react` is only a type re-export and can go |
| Older evidence documents contain local Windows paths | **Maintainer's call:** they are historical records, and git history keeps them either way |
| Large `.webm` evidence files | Keep: removing them would not shrink history |

## What this audit did not cover

Line-by-line review of the tracers and the engine (left to the code and security
reviews of the final candidate), runtime profiling (measured with the benchmarks),
and `legacy/web-app`, which is frozen (ADR-0013).
