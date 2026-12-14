# Archived: legacy Next.js web app

**Status: archived. Not built, not tested in CI, not supported, not shipped.**

This directory holds the original AlgoVerse Next.js "Trace Player / Playground"
(App Router, Monaco editor, GSAP). It was replaced by **Studio** (`studio/`,
Vite + React), which is bundled into the Python package and opened with
`algoverse open`. The code is kept for reference and history only.

## Why it is isolated

Measured with `npm audit` on the last committed lockfile of this app:

| Severity | Advisories |
|----------|-----------:|
| critical | 2 |
| high | 9 |
| moderate | 7 |
| low | 2 |
| **total** | **20** |

They come from this app's pinned dependency set (`next@16.2.12`,
`monaco-editor`, `eslint-config-next`, and their transitive packages such as
`sharp`, `dompurify`, `postcss`, `cross-spawn`). None of them are dependencies
of the Python package (`algoverse` on PyPI), of Studio, or of the SDKs.

What was done:

- The app was moved here with `git mv`, so file history is preserved.
- Its `package-lock.json` was **removed from the tree** (it remains in git
  history) so the vulnerable resolution is no longer committed or installed by
  default. The repository root `package.json` no longer lists Next, React,
  Monaco, Tailwind or any other app dependency.
- Nothing here is included in the wheel or sdist, and CI does not install or
  build it.

## Known state (not fixed, by design)

- `npm run test:src` ran 78 tests before archiving: **76 passed, 2 failed**
  (`golden replay pipeline`: `graph-bfs.trace.json` and `tree-insert.trace.json`
  no longer match their committed goldens). The goldens were not regenerated to
  hide this.
- No end-to-end or build verification was done after the move.

## If you must run it

You do so at your own risk, on a machine you control, and never exposed to a
network or untrusted traces:

```bash
cd legacy/web-app
npm install        # resolves fresh; expect to bump next and others first
npm run dev        # http://localhost:3000/trace
```

Do **not** deploy it. Treat it as unmaintained code with known vulnerabilities.
To recover the old pinned lockfile: `git log --diff-filter=D -- package-lock.json`
then `git show <commit>^:package-lock.json`.

## What still points here

- `packages/trace/conformance/corpus/legacy__web-app__public__*` goldens and the
  `scripts/check-schemas.mjs` / `scripts/check-trace-corpus.mjs` checks read the
  sample traces in `public/samples` and `public/traces/e2e`.
- `scripts/check-no-algorithm-branching.mjs` still scans this app's renderer,
  engine and panel layers.
- The legacy npm `cli/` writes traces into `public/traces` here.
