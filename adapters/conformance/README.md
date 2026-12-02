# Adapter conformance (M8)

Language-independent checks for IR v1 producers. See
[ADR-0017](../../docs/architecture/adr/0017-language-adapter-contract.md).

```text
python adapters/conformance/check.py --trace recording.avtrace --fixture add
```

A fixture program lives in `fixtures/<lang>/`. The checker never runs the
program; a language driver (today: the Python test in
`sdk/python/tests/test_adapter_conformance.py`) traces the fixture and
points the checker at the recording.

Exit status 0 means the recording satisfies the contract and the fixture
expectations. Failures are printed one per line, prefixed `error:`.
Warnings (`warn:`) do not fail the run.

Only the Python adapter is shipped and scored today. Other languages
are skipped until an adapter is shipped *and* `algoverse doctor` verifies
the toolchain.

JavaScript fixtures live in `fixtures/javascript/` and are traced with
`algoverse run --save` (Node inspector). The Python adapter remains the
reference implementation in `fixtures/python/`.
