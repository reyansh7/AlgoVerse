# AlgoVerse

Universal execution tracer plus Studio animations. First release targets **Python, C++, Java**.
JS, TS, C, Rust, Go, C# are preserved (keep their tests green) but deferred. Never push or publish without approval.

## Layout
- `sdk/python/algoverse/`: SDK, CLI (`cli.py`), Python tracer (`tracing/`), adapters (`adapters/`;
  `gdbmi.py` = C/C++/Rust, `runtime/JavaTrace.java` = Java)
- `packages/trace/src/ir1/`: Studio engine (recognise, plan steps). No algorithm-name branching.
- `studio/`: Vite UI, built into `sdk/python/algoverse/_studio`
- `docs/architecture/ir-v1/`: IR schema. Current status: `PROGRESS.md` (root); history: `docs/architecture/`

## Run
```bash
export ALGOVERSE_TOOLCHAIN_DIR="C:/Users/reyan/Algoverse-m2-staging/toolchains" ALGOVERSE_OPEN=0
cd sdk/python && python -m pytest -q                       # full, about 10 min; read the summary line
cd packages/trace && npm test                              # engine
node scripts/check-no-algorithm-branching.mjs
python benchmarks/unseen/run.py                             # 150 programs against ground truth
cd studio && npx tsc --noEmit -p .
```

## Rules
- A trace never invents a value. Over a cap: `opaque` value plus a `gap` event.
- A trace that missed code must not say `complete: true`.
  One rule for every adapter: any `gap` means incomplete, except C's documented "no language
  exceptions" note (`unsupported`, scope `events`).
- stdout, stderr and exit status must match the untraced program.
- Gap reasons and scopes are closed enums (see `ir-v1/gen_schema.py`).
