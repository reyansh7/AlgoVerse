# Release readiness: 0.2.0 (2026-12-14)

Scope: **Python, Java and C++.** The other six languages stay in the package as
experimental or beta and were not hardened.

## Verdict: NO-GO until CI, including macOS, is green

Everything that can be checked on this machine passes. Two things still stand
between this code and a release:

1. **CI has not run on these commits.** They are local only.
2. **macOS has never been run.** CI is the only way to check it here.

It becomes GO when CI passes on all its jobs and you accept the three decisions
below. Studio screenshots are in `docs/architecture/final-evidence/`.

## Decisions for you

| Decision | Detail |
|---|---|
| C++ speed on Windows | Median 5.5 to 6.7 s against a 3 s target. Linux meets it (1.6 s). |
| Go has a known wrong value | A slice changed by `sort.Ints` can show its old order with no gap. Shipping Go as experimental includes this bug. |
| Unfinished Rust, Go and C# work | Held in `git stash` (`stash@{0}`). Unreviewed; do not apply it without a review. |

## Checks on the final code

| Check | Windows | Ubuntu (WSL2) |
|---|---|---|
| SDK tests | 773 passed, 6 skipped, 0 failed | 717 passed, 71 skipped (no Node, Rust, .NET), 0 failed |
| Truth programs | 60/60 | 60/60 |
| Benchmark set, 150 programs | 150/150 | 150/150 |
| Second set, 100 programs | 100/100 | 99/100 (one honest gap: a class returned by value) |
| Engine tests | 332/332 | not run |
| Browser tests | 42/42 | not run |
| Type check, lint, architecture gate, import-time gate | pass | not run |
| Clean install of wheel and sdist | pass | not run |
| Tracer killed mid-run leaves nothing running | C++, Java | Python, C++, Java |

## Not done

- macOS, and any CI run.
- Secret scan of the git history (run `gitleaks detect`).
- Security items left open: the hub port can be squatted; the hub token appears in
  process arguments; the Go debugger listens on unauthenticated local TCP; a
  function name is passed unquoted to GDB's `-break-insert`; `.cmd` files are
  accepted as tool candidates; the old viewer trusts whatever answers on its fixed
  port.
- Docs still contain `C:\Users\...` paths in places.

## Steps to release

The name `algoverse` was not taken on PyPI on 2026-12-14.

1. Push: `git push origin release/goal-v1`, then open a pull request to `main`.
2. Wait for CI, including the macOS job. Fix anything it finds.
3. On PyPI and TestPyPI, add a pending trusted publisher: project `algoverse`,
   repository `reyansh7/AlgoVerse`, workflow `publish.yml`, environment `pypi`
   (and `testpypi`).
4. On GitHub, create both environments; require a reviewer on `pypi`.
5. Run the Publish workflow with target `testpypi`, then install from TestPyPI.
6. Merge, then tag `v0.2.0` and push the tag.
