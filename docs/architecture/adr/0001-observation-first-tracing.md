# ADR-0001: Observation-first tracing

**Status:** Accepted (approved 2026-11-29). Not implemented.

## Context

The existing tracer changes the program it observes. Evidence in this worktree:

- `@visualize` replaces the caller's list with a `TraceArray` copy
  (`sdk/python/algoverse/instrument/visualize.py:271-285`, `instrument/structures/array.py:70`).
- The AST rewrite re-executes the function against a *copy* of its globals
  (`instrument/rewrite.py:572-581`), so global writes are lost.
- `_emit_assign_diffs` writes deep copies of changed JSON-like locals back into
  `frame.f_locals` (`instrument/session.py:494-498`, copies made at
  `session.py:165-175`). On 3.13, `f_locals` is a write-through proxy (PEP 667),
  so this rebinds user locals to new objects and breaks aliasing even on the
  non-`TraceArray` path. New finding in M1; see `tests_gate` ledger.
- `sys.settrace` is installed per call (`session.py:289-312`) and only the
  decorated function's code objects are traced (`session.py:296, 403`).

The M1 gate suite has 51 failing tests on this code; 33 of them are
differences between a traced and an untraced run of the same program.

`sys.monitoring` (PEP 669) exists from Python 3.12. It offers tool ids 0-5,
per-code-object local events, and `DISABLE` per location. `BRANCH_LEFT` /
`BRANCH_RIGHT` replace the deprecated `BRANCH` from 3.14; 3.15 allows "other"
events (RAISE, PY_UNWIND, ...) per code object
([docs](https://docs.python.org/3/library/sys.monitoring.html), read 2026-11-29).

## Decision

1. The default backend on CPython >= 3.12 is `sys.monitoring` with its own
   tool id. Events: `PY_START`, `PY_RETURN`, `PY_YIELD`, `PY_RESUME`,
   `PY_UNWIND`, `RAISE`, `EXCEPTION_HANDLED`, `LINE`, `CALL`/`C_RETURN` for
   selected natives, and branch events (`BRANCH` on 3.12-3.13,
   `BRANCH_LEFT/RIGHT` on 3.14+). Local events are enabled only on code
   objects in scope; other locations return `DISABLE`.
2. CPython 3.11 uses a `sys.settrace` + `threading.settrace` backend that emits
   the same IR, with documented lower fidelity and higher overhead.
3. The tracer never wraps, proxies, copies or rebinds user objects, never
   writes to `f_locals`/`f_globals`, and never calls user-defined dunder
   methods, properties or `__repr__`. Values are read with type checks on
   exact built-in types; anything else is recorded as an opaque reference.
4. Container mutations are **reconstructed** by shallow diffing watched
   built-in containers at line/return boundaries (provenance `reconstructed`)
   or **observed** exactly where a native call event identifies them.
5. An optional, narrowly scoped AST "lens" may be enabled per function to
   capture comparison operands and subscript reads/writes. It must compile
   into the function's **real** globals and closure and must pass the full
   transparency suite before it can be on by default. Off by default.
6. Backends implement one internal interface; the backend in use is recorded
   in the IR session header.

## Consequences

- No more `TraceArray`/`TracedValue` on the default path. "Compare" events
  come only from the lens or branch evidence, never from paired reads.
- Helper functions and callees in user files are in scope by default
  (`scope="function"` = decorated function + user-file callees).
- 3.11 traces are allowed to be coarser; the IR marks capability differences.
- Overhead targets must be re-measured on 3.12+; the M1 baseline is the
  settrace + rewrite design (see `benchmarks/m1-baseline`).

## Alternatives

- **Keep settrace + full AST rewrite (today):** semantics-changing (R2, R3, R11), slow.
- **Bytecode patching:** fragile across CPython versions; no gain over monitoring.
- **Proxies everywhere:** change `type()`, `isinstance`, C-API acceptance
  (`heapq.heapify` rejects `TraceArray`, measured), identity and `json`.
