# Algoverse architecture (M1: engineering foundations)

**Milestone M1 status:** documents, contracts, gate tests and a measured
baseline. **The new architecture is not implemented.** The shipped code is
still `algoverse 0.2.0` (`visualize`, settrace + AST rewrite, Trace v0.3,
embedded player). Everything below labelled *proposed* or *specified* is
work for M2+.

| Deliverable | Path |
|---|---|
| Architecture decision records (14) | [`adr/`](adr/README.md) |
| IR v1 protocol spec (prose, JSON Schema, TS types, example) | [`ir-v1/`](ir-v1/README.md) |
| Public Python API spec (`trace`, `Recording`, `run/open/annotate`, CLI, `visualize` migration) | [`api.md`](api.md) |
| Roadmap M2-M8: dependency contracts and acceptance criteria | [`roadmap.md`](roadmap.md) |
| Release-gate tests (transparency, honesty, scope, security) + baseline ledger | [`../../sdk/python/tests_gate/`](../../sdk/python/tests_gate/README.md) |
| Performance baseline of current code on the M1 laptop | [`../../benchmarks/m1-baseline/`](../../benchmarks/m1-baseline/README.md) |

Inputs: the read-only architecture audit (2026-11-29, kept outside the repo)
and the user's approval of 2026-11-29. File:line citations in these documents
were re-checked against this worktree; where the worktree contradicted the
audit, the ADRs say so (ADR-0013, "Differences from the audit").

Older planning documents in `docs/` (`MASTER_SPEC.md`, `ROADMAP.md`,
`TRACE_IR.md`, `INSTRUMENTATION.md`, `contracts/*`, ...) describe the v0.x
design and are not updated in M1. Where they conflict with these ADRs, the
ADRs win.

## Run the M1 checks

```powershell
cd sdk\python
..\..\.venv\Scripts\python.exe -m pytest tests -p no:cacheprovider        # existing suite: 159 passed, 1 skipped
..\..\.venv\Scripts\python.exe -m pytest tests_gate                       # gate: 51 failed, 43 passed, 4 xfailed (expected at M1)
```
