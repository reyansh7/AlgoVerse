# Contract: CLI (`algoverse`)

**Status:** Authoritative contract · evidence: `cli/src/{run,serve,index}.ts`, CI workflows.
**Package:** `@algoverse/cli` (workspace `cli/`), bin `algoverse`.

---

## 1. Command surface (current)

```
algoverse run <script.py> [--out <path>] [--port <n>] [--no-open]
algoverse trace <script.py> [--out <path>] [--port <n>] [--no-open]
algoverse inspect <trace.json>
algoverse verify <trace.json>
algoverse play <trace.json> [--port <n>]
algoverse -h | --help
algoverse -V | --version
```

- `run` and `trace` are aliases: execute a Python script, discover the written
  `.trace.json`, validate it, optionally open the player.
- `inspect` prints version, event counts, type histogram, outcome, and source
  of a saved document. It does not execute the original program.
- `verify` validates the document and checks that `reduceTrace` and
  `TraceReplay` reconstruct the same frames (every frame for short traces;
  endpoints plus a sample for long ones).
- `play` opens a **saved** trace in the player without re-running source.
- Default output path: `<script-dir>/<script-basename>.trace.json`,
  overridable via `--out` or `ALGOVERSE_TRACE_OUT`.
- `--port` (default 3000) selects the player port used for URL construction.
- `--no-open` validates only and prints the trace location.

### Known npm-on-Windows quirk

`npm run algoverse -- run x.py --no-open` may drop the trailing flag because
npm intercepts `--no-*` flags after `--` on some versions. Direct invocation
is reliable and is the supported form for scripts:

```
node cli/bin/algoverse.js run examples/bubble.py --no-open
```

The CLI itself parses `--no-open` correctly; this is documented as an npm UX
limitation, not a CLI bug.

## 2. Python pipeline (implemented)

1. Spawn `python` (win) / `python3` (else) with:
   - `PYTHONPATH` prefixed with `sdk/python`,
   - `ALGOVERSE_TRACE_OUT` set to the resolved output path,
   - cwd = script directory.
2. Discover the trace: exact expected path, else newest `*.trace.json` in the
   script directory modified since launch.
3. Validate via `parseTrace` (`@algoverse/trace`); validation errors print the
   validator's path-carrying message plus a bootstrap hint.
4. Unless `--no-open`: copy JSON to `public/traces/<name>.json` and open
   `http://localhost:<port>/trace?src=/traces/<name>&t=<cachebust>`.
   - `ALGOVERSE_PLAYER_URL` overrides the base URL and disables the
     port-probe tip.
   - Browser open is per-platform (`cmd /c start` / `open` / `xdg-open`);
     a missing opener logs the URL instead of failing silently.

## 3. Multi-language roadmap (contract, not yet implemented)

`algoverse run main.cpp` and `algoverse run Main.java` will follow the same
pipeline: extension-based language detection → `@visualize` directive scan →
toolchain discovery → compile+execute with timeout/output capture → validate
trace → serve → open. Until that phase lands, C++/Java examples are built by
their dedicated scripts and exercised in `trace-conformance.yml`.

## 4. Directive policy (decided)

A source file **without** the `@visualize` directive is refused with an error
naming the language-appropriate comment form. Rationale: explicit user intent;
the directive never changes program semantics — it only activates tracing.

## 5. Serving strategy (decided)

The embedded stdlib viewer service shipped with the Python SDK
(`algoverse-viewer`, default port 3210, `--port` configurable) is the
canonical localhost experience for all languages. The Next.js dev server is an
optional target via `ALGOVERSE_PLAYER_URL`. Users never need Node installed to
view their traces.

## 6. Portability rules

- No hardcoded toolchain paths. Discovery order: environment variable
  (`JAVA_HOME`) → `PATH`. Machine-specific fallbacks are forbidden.
- Path separators and list separators (`;` vs `:`) must be platform-aware.
- Generated artifacts (compiled binaries, class files, emitted traces outside
  fixtures/samples) are gitignored; see `.gitignore`.

## 7. Exit codes & failure behavior

| Situation | Behavior |
|-----------|----------|
| Unknown command / bad flag | Print help, exit 1 |
| Missing script file | Error naming the path, exit 1 |
| Language runtime missing | Error with install guidance, exit 1 |
| Script exits non-zero | Propagate failure, exit non-zero |
| Trace not produced | Error describing expected path, exit 1 |
| Invalid trace | Validator message + hint, exit 1 |
| Player unreachable | Non-fatal tip printed; browser still opened |

## 8. Testing expectations

CLI integration tests cover inspect/verify against committed fixtures
(`cli/src/cli.test.ts`, `npm run test:cli`). The golden Python `run` path is
verified in CI via examples and the Python SDK suite. Multi-language `run`
(C++/Java) remains on the conformance workflow rather than this CLI.
