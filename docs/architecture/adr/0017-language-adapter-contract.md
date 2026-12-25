# ADR-0017: Language adapter contract and IR v1 conformance (M8)

**Status:** Accepted (contract and suite, 2026-12-02). Implementation of
non-Python adapters is incremental and is **not** claimed by this record.

This record amends ADR-0011 and expands the adapter contract in ADR-0015 §3
into a testable conformance suite. It does not supersede ADR-0012 (a Rust
*extension* for the Python tracer is a different question from a Rust
language adapter).

## Context

M7 shipped a real CLI and a `doctor` that probes nine language toolchains
with honest verified / unverified / missing status. Only the Python IR v1
adapter (`algoverse.tracing`) is shipped. ADR-0011 deferred C++ / Java /
JavaScript SDKs until IR v1 was stable and a language-independent
conformance corpus existed. IR v1 is stable enough to begin that work.

The `architecture/v1` worktree does not contain the legacy `sdk/cpp` or
`sdk/java` trees (those remain on the untouched main checkout). Their v0
examples are **not** IR v1 support and must not be advertised as such.

A toolchain detected by `algoverse doctor` is not a claim of adapter
support. A language is supported only when all three hold on the machine
making the claim:

1. the toolchain was **verified** this run (`doctor`);
2. an IR v1 adapter for that language is **shipped** in the tree;
3. the language-independent conformance suite is **green** for that
   adapter.

## Decision

1. **Contract (MUST).** Every IR v1 adapter:

   - emits IR v1 NDJSON (`schema: algoverse.ir`, `version: 1.0`) with a
     `session` header and a `session.end`;
   - sets `producer.lang`, `producer.adapter`, `producer.runtime`, and
     `capabilities`;
   - uses only producer provenances `observed`, `reconstructed`, or
     `annotated` — never `inferred` (ADR-0003, ADR-0015);
   - encodes values with the IR `Value` union (exact builtins only;
     everything else `opaque`); containers via `obj.new` / `obj.mut`;
   - reports exceptions as `exc.raise` / `exc.handled` / `exc.reraise`
     with an `ExcRef`, or emits a `gap` + `diag` (component `adapter`)
     that says why not;
   - reports limits and failures as `gap` + `diag` and does not stop or
     rewrite the user's program (ADR-0002);
   - delivers the recording as a file and/or through C3
     (`POST /v1/sessions/{id}/events`);
   - never invents IR v1 fields from a v0 recording.

   Semantics, Motion and Studio consume only IR v1, so a new adapter
   needs no change there.

2. **Conformance suite.** The language-independent checker lives in
   `adapters/conformance/` and is run against a small fixture set
   (`add`, `exc`, `list_mut`). Adding an adapter means adding a
   producer and, once it is shipped, a fixture program in that language
   that the checker scores with the same rules. The Python adapter is
   the first (and at this writing the only) implementation under test.

3. **Implementation order**, only with a verified toolchain, and never
   ahead of a green conformance run:

   JavaScript, TypeScript, C, C++, Java, Rust, Go, C#.

   TypeScript may share a JavaScript adapter if the same runtime
   executes both; `tsc` being missing is recorded honestly and is not
   a JS-adapter blocker.

4. **Toolchain evidence** (official laptop, 2026-12-02, Asia/Calcutta,
   clean venv `<home>\Algoverse-m2-staging\m7-verify`, live
   `algoverse doctor` — not a support claim):

   | id | doctor status | notes |
   |---|---|---|
   | python | verified | cpython 3.13.11; adapter shipped; conformance is the M8 baseline |
   | javascript | verified | node v22.13.1; adapter not shipped |
   | typescript | missing | no `tsc` on PATH |
   | c | verified | MinGW gcc 6.3.0 (old; a C adapter must state the dialect it needs) |
   | cpp | verified | MinGW c++ 6.3.0 (same caveat) |
   | java | verified | `java` 26.0.2 succeeded first; that is the runtime, not proof that `javac` is present |
   | rust | missing | no `rustc` |
   | go | verified | go 1.26.7 windows/amd64; adapter not shipped |
   | csharp | unverified | `dotnet.exe` present, no .NET SDK (`dotnet --version` failed) |

   Adapters for rust, typescript (as a `tsc`-compiled input), and C#
   cannot start on this laptop until those toolchains are installed and
   `doctor` reports verified. C and C++ may start, but gcc 6.3 is not a
   modern toolchain and must not be silently assumed to be one.

## Consequences

- `doctor` remains the live probe; this table is a snapshot.
- Legacy v0 C++/Java producers, if ever copied into this tree, stay
  labelled v0 until they pass this suite.
- A partial adapter that cannot observe a required fact emits a `gap`,
  never a fabricated event.

## Alternatives

- Treat `doctor` "verified" as support (rejected: that was the M7 lie
  we refused).
- Retarget v0 traces to IR v1 by renaming fields (rejected: invents
  provenance and breaks C1).
- One mega-adapter with per-language if/else in the semantic engine
  (rejected: ADR-0005, the engine reads IR only).

---

Local paths in this file are redacted: `<repo>` is the checkout, `<home>` the user's home folder.
