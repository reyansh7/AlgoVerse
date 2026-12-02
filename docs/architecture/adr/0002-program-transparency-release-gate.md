# ADR-0002: Program transparency is the top release gate

**Status:** Accepted (approved 2026-11-29). Gate suite exists; tracer does not pass it.

## Context

Existing tests (159 passing) never compare a traced run with an untraced run.
The M1 gate suite does, and it fails broadly on the current tracer
(`sdk/python/tests_gate/README.md`).

## Decision

1. `sdk/python/tests_gate/` is the release gate. A release (M7) and every
   milestone from M3 onward requires all `transparency`, `honesty` and
   `security` tests to pass on every supported Python version and OS in CI.
   `scope` tests document unsupported shapes with `xfail(strict=True)`.
2. The gate covers: return values (type-exact), identity, in-place mutation,
   aliasing, globals/nonlocals, closures, nested calls, recursion depth,
   exceptions (same object, user frame innermost), handled exceptions,
   generators, async, threads, custom classes, builtins/natives, user
   comparison/repr/property/copy hooks not invoked, no output on the
   program's stdout, and fail-open on internal tracer faults.
3. Assertions are never weakened to pass. A test may change only if the
   contract changes, with an ADR.
4. **Fail open.** Any exception inside the tracer disables tracing for the
   session, restores prior hooks, marks the trace `incomplete` with a `gap`
   event and a diagnostic on stderr/logging, and lets the program continue.
   A tracer-originated exception must never surface in user code. A user
   timeout, when requested, must be enforced or reported, never swallowed.
5. Documented, unavoidable differences: wall-clock timing, thread
   interleavings, `sys.gettrace()`/`sys.monitoring.get_tool()` introspection,
   recursion-limit headroom on 3.11 (settrace frames), and native code that
   is not observable.

## Consequences

- M2 must make the gate pass **for the two M2 workloads** and must not regress
  any currently passing gate test. M3 makes the full suite pass.
- The current `visualize` path cannot pass the gate without removing
  `TraceArray` from the default path (ADR-0013).

## Alternatives

- Rely on unit tests of event output: already 159 passing while behaviour
  changes, so insufficient.
