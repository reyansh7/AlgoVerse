# ADR-0012: Rust/PyO3 deferred until profiling justifies it

**Status:** Accepted (approved 2026-11-29).

## Context

M1 laptop baseline (`benchmarks/m1-baseline`): the current settrace + rewrite
tracer captures roughly 24k-46k events/s on list workloads
(254k events/s for `fib(15)` via `InstrumentationSession`) and is ~800-1,100x
slower than untraced code on bubble sort. That cost is dominated by design
choices (per-line `deepcopy`, proxies, string-built events), not by Python as
a language.

## Decision

- No native extension until a profile of the **new** monitoring backend shows
  a hot spot that pure Python cannot meet against the roadmap targets.
- If adopted, the extension is optional with a pure-Python fallback, and
  wheels are built in CI for all supported platforms.

## Consequences

- Pure-Python wheel through M7 unless a later ADR supersedes this.
