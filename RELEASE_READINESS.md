# Release readiness: 0.2.0 (2026-12-14)

Scope: **Python, Java and C++.** The other six languages stay in the package as
experimental or beta and were not hardened.

## Verdict: not ready to tag yet

Everything that can be checked on this machine passes. Two things still stand
between this code and a release:

1. **CI has not run on these commits.** They are local only.
2. **macOS has never been run.** CI is the only way to check it here.

Once CI is green, release is reasonable if you accept the three decisions below.

## Decisions for you

| Decision | Detail |
|---|---|
| C++ speed on Windows | Median 5.5 to 6.7 s against a 3 s target. Linux meets it (1.6 s). |
| Go has a known wrong value | A slice changed by `sort.Ints` can show its old order with no gap. Shipping Go as experimental includes this bug. |
| Unfinished Rust, Go and C# work | Held in `git stash` (`stash@{0}`). Unreviewed; do not apply it without a review. |

## Checks on the final code

| Check | Windows | Ubuntu (WSL2) |
|---|---|---|
| SDK tests | 784 run; 1 outdated expectation failed, updated, file re-run 28/28 | 715 passed, 71 skipped (no Node, Rust, .NET) |
| Truth programs | 60/60 | 60/60 |
| Benchmark set, 150 programs | 150/150 | 150/150 |
| Second set, 100 programs | 100/100 | 99/100 (one honest gap: a class returned by value) |
| Engine tests | 332/332 | not run |
| Browser tests | 42/42 | not run |
| Type check, lint, architecture gate, import-time gate | pass | not run |
| Clean install of wheel and sdist | pass | not run |
| Tracer killed mid-run leaves nothing running | C++, Java | Python, C++, Java |

The lint fix came after the Windows suite; it removes one unused import.

## Not done

- macOS, and any CI run.
- Secret scan of the git history (run `gitleaks detect`).
- Security items left open: the hub port can be squatted, the hub token appears in
  process arguments, the Go debugger listens on unauthenticated local TCP.
- Docs still contain `C:\Users\...` paths in places.

## Steps to release

1. Push: `git push origin release/goal-v1`, then open a pull request to `main`.
2. Wait for CI, including the macOS job. Fix anything it finds.
3. On PyPI and TestPyPI, add a pending trusted publisher: project `algoverse`,
   repository `reyansh7/AlgoVerse`, workflow `publish.yml`, environment `pypi`
   (and `testpypi`).
4. On GitHub, create both environments; require a reviewer on `pypi`.
5. Run the Publish workflow with target `testpypi`, then install from TestPyPI.
6. Merge, then tag `v0.2.0` and push the tag.
