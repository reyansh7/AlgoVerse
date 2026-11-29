# Contributing to AlgoVerse

**Architecture authority:** [`docs/MASTER_SPEC.md`](docs/MASTER_SPEC.md) · contracts in [`docs/contracts/`](docs/contracts/).

## Principles

1. Renderers consume **frames**, never algorithms or languages.
2. `@algoverse/trace` has **zero React**.
3. The Trace event vocabulary is frozen at the 13 types defined in
   [`TRACE_SPEC.md`](docs/contracts/TRACE_SPEC.md); new types require a wire-version decision.
4. Prefer adapters over deleting Learn / Playground code.
5. Do not add new Playground snapshot-only adapters — emit Trace instead.
6. One canonical reducer; no private copies in players/embeds.

## Setup

```bash
npm install
pip install -e sdk/python
npm run test:trace
npm run test:python
npm run dev
# other terminal — smoke the CLI golden path:
npm run algoverse -- run examples/bubble.py --no-open
```

## Packages

| Package | Change when… |
|---------|----------------|
| `packages/trace` | Schema, reduce, player, validation |
| `sdk/python` | Python emitter API |
| `cli` | `algoverse run` UX |
| `src/renderers` | Visualization of frames |
| `src/app/trace` | Web Trace Player UI |
| `src/problems` | Learn website catalog |

## Checklist for Trace changes

- [ ] Update `packages/trace/schema/*.json` if the envelope changes (bump carefully)
- [ ] Add/adjust unit tests in `packages/trace/src/*.test.ts`
- [ ] Run `npm run test:schemas` — schema and validator must not diverge
- [ ] Keep Python SDK event methods in sync
- [ ] Update `docs/TRACE.md` / [`docs/contracts/TRACE_SPEC.md`](docs/contracts/TRACE_SPEC.md)

## Checklist for renderer changes

- [ ] No algorithm-specific branches
- [ ] Works with frames from `reduceTrace` / golden fixture
- [ ] Update `docs/FRAMES.md` if the contract changes
