# Contributing

Algoverse traces a program into IR v1 and replays that recording in Studio. A change should keep those two pieces on the same recording.

## Setup

```bash
cd studio
npm ci
npm run build
cd ..
pip install -e "./sdk/python[dev]"
algoverse doctor
```

`npm run build` copies Studio into `sdk/python/algoverse/_studio`. That directory is gitignored. A wheel built without it has no Studio.

To build and install a wheel from source instead of an editable install (needs Node 22.12 or newer
for Studio only; Vite's engine requirement):

```bash
cd studio && npm ci && npm run build && cd ..
python -m pip wheel ./sdk/python --no-deps -w dist
python -m pip install dist/algoverse-0.2.0b2-py3-none-any.whl
```

## Checks

Run each from the repository root.

```bash
cd sdk/python && python -m pytest -q tests tests_gate   # about 10 minutes
cd packages/trace && npm test
cd studio && npx tsc --noEmit -p . && npm test && npx playwright test
node scripts/check-no-algorithm-branching.mjs
python benchmarks/unseen/run.py                         # needs jsonschema and the toolchains
```

## Where a change goes

| Area | Directory |
|---|---|
| Python tracing | `sdk/python/algoverse/tracing` |
| Another language | `sdk/python/algoverse/adapters` |
| Stdin and expected output | `sdk/python/algoverse/judge.py` and `cli.py` |
| What a recording means | `packages/trace/src/ir1` |
| Studio | `studio/src` |

A new language adapter compiles or launches the real toolchain, writes IR v1, preserves the program's exit status, and is reported missing by `algoverse doctor` when the toolchain is absent. Do not mark a language supported until a real program has been traced.

## Pull requests

Keep a request to one change. Say how you ran it. Do not commit `dist/`, `sdk/python/algoverse/_studio/`, or a secret.
