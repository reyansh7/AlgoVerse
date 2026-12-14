# AlgoVerse CLI

Run an instrumented Python script, validate the Trace document, and open the
Trace Player.

```text
Python SDK  →  .trace.json  →  parseTrace  →  browser /trace
```

> **Legacy.** This npm CLI feeds the original v0 `.trace.json` pipeline and the
> Next.js Trace Player, which is now archived in `legacy/web-app/` (unsupported,
> with known vulnerable dependencies; see its README). The supported tools are
> the Python package's `algoverse run` / `algoverse open` and Studio.

It does **not** modify the frontend. It only writes a file under
`legacy/web-app/public/traces/` and opens a URL.

---

## Requirements

- Node.js (repo `npm install` completed)
- Python 3 on `PATH` (`python` on Windows, `python3` elsewhere)
- Editable SDK: `pip install -e sdk/python`
- For browser playback you must install and start the archived app yourself
  (`cd legacy/web-app && npm install && npm run dev`, port 3000). It is not
  maintained; use `--no-open` unless you accept that.

---

## Usage

From the **repository root**:

```bash
npm run algoverse -- run examples/bubble.py
npm run algoverse -- run examples/bubble.py --no-open
npm run algoverse -- run examples/bubble.py --out tmp/out.trace.json
npm run algoverse -- run examples/bubble.py --port 3000
node cli/bin/algoverse.js --help
node cli/bin/algoverse.js --version
```

`algoverse` is not installed globally by default. Prefer the npm script above,
or:

```bash
npx algoverse run examples/bubble.py
# optional: npm link -w @algoverse/cli
```

---

## Pipeline

1. Resolve the script path (uses `INIT_CWD` when run via npm workspaces).  
2. Set `PYTHONPATH` to `sdk/python` and `ALGOVERSE_TRACE_OUT` to the output path.  
3. Spawn Python on the script.  
4. Discover the written `.trace.json`.  
5. Validate with `@algoverse/trace` `parseTrace` (requires `metadata.initial.array`).  
6. Unless `--no-open`, copy JSON to `legacy/web-app/public/traces/` and open the player URL.  
7. If the player port does not respond, print a tip pointing at the archive's README.

---

## Flags

| Flag | Meaning |
|------|---------|
| `--out <path>` | Trace output path (required argument) |
| `--port <n>` | Player port (default `3000`) |
| `--no-open` | Validate only; do not open a browser |
| `-h`, `--help` | Help (exit 0) |
| `-V`, `--version` | Version (exit 0) |

---

## Environment

| Variable | Purpose |
|----------|---------|
| `ALGOVERSE_TRACE_OUT` | Default output `.trace.json` path |
| `ALGOVERSE_PLAYER_URL` | Override player base URL (default `http://localhost:3000/trace`) |
| `INIT_CWD` | Set by npm; used so relative script paths resolve from the caller’s cwd |

---

## Troubleshooting

| Symptom | Fix |
|---------|-----|
| `algoverse` not recognized | Use `npm run algoverse -- run …` from repo root |
| `No module named 'algoverse'` | `pip install -e sdk/python` |
| Validation error on `metadata.initial.array` | Pass `metadata={"initial": {"array": […]}}` to `Trace(...)` |
| Browser blank / tip about the archived player | The Next app is archived and not started by default; see `legacy/web-app/README.md`, or use `--no-open` |
| Stale trace in browser | CLI cache-busts with `&t=`; hard-refresh if needed |
