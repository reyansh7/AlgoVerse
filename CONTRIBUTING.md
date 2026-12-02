# Contributing

Algoverse traces a program into IR v1 and replays that recording in Studio. A change should keep those two pieces on the same recording.

## Setup

```bash
cd studio && npm ci && npm run build
pip install -e "./sdk/python[dev]"
algoverse doctor
```

`npm run build` copies Studio into `sdk/python/algoverse/_studio`. That directory is gitignored. A wheel built without it has no Studio.

## Checks

```bash
cd studio && npm test
pytest sdk/python/tests
algoverse run examples/m5/insertion_shift.py --no-open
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
