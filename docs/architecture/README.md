# Algoverse architecture (M0–M8)

**Status (2026-12-02, Asia/Calcutta):** milestones M0 through M8 are
implemented on `architecture/v1`. Nine IR v1 language adapters are
shipped and conformance-verified where the toolchain exists. The package
is **0.2.0 prepare-not-publish**: the branch is local only, and nothing
has been uploaded to PyPI.

The authoritative close-out is
[`FINAL-REPORT.md`](FINAL-REPORT.md). Work log: [`PROGRESS.md`](PROGRESS.md).

| Deliverable | Path |
|---|---|
| Architecture decision records | [`adr/`](adr/README.md) |
| IR v1 protocol (prose, JSON Schema, TS types) | [`ir-v1/`](ir-v1/README.md) |
| Public Python API | [`api.md`](api.md) |
| Roadmap M2–M8 | [`roadmap.md`](roadmap.md) |
| M7 CLI and packaging | [`m7.md`](m7.md) |
| M8 language adapters | [`m8.md`](m8.md) |
| Shipped-dependency licences | [`licenses.md`](licenses.md) |
| CI / local lint | [`ci.md`](ci.md) |
| Studio stills and traces | [`m8-evidence/`](m8-evidence/) |
| Release-gate tests | [`../../sdk/python/tests_gate/`](../../sdk/python/tests_gate/README.md) |

Older v0.x documents under `docs/` (`MASTER_SPEC.md`, `ROADMAP.md`,
`TRACE_IR.md`, …) describe the pre-architecture design. Where they
conflict with these ADRs, the ADRs win.
