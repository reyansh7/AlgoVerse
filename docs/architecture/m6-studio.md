# M6 — Production Studio

Studio is the single viewer (ADR-0007). This milestone productises the shell
already built in M2–M5: live status, timeline, code sync, inspector,
explanation line, themes, and reduced motion stay; the gaps below are now
closed.

## What is in this milestone

- **Open** a local `.avtrace` (IR v1 NDJSON, optionally gzip) or a legacy
  **v0.x JSON** TraceDocument, from the Open button, drag-and-drop, or a
  standalone HTML export (`window.__AV_TRACE__`).
- **Worker reset** on every new file so a second drop does not append to the
  previous `IrStream`.
- **Legacy v0.x replay** uses `parseTrace` + `reduceTrace`. Frames become an
  `Analysis` the existing array / graph / generic stages already draw. Every
  step is stamped `p: "reconstructed"`. Semantic recognition (C5) is **not**
  run and no IR v1 events are invented. Non-array, non-graph v0 documents
  fall back to the generic inspector.
- **Fullscreen / focus mode** (`f`, Escape to leave): hides the code panel and
  inspector and requests the Fullscreen API when the browser allows it.
- **HTML export** (`e`): a single file with inlined CSS, JS, worker, and
  trace; no hub. Blob URLs for the module worker are created when the file is
  opened, so the export stays portable.
- **Keyboard-only** operation, a help dialog with a focus trap, skip link,
  and `:focus-visible` outlines. Shortcuts: Space, ← →, Home End, o, e, f,
  i, t, ?, Esc.
- **Responsive at 360 px**: the 360 px *minimum column* that overflowed a
  360 px viewport is gone; the layout stacks at 720 px.
- **Diagnostics** tab: confirmed errors (corrupt stream, recorded exception,
  gaps, parse problems) are labelled separately from inferred explanations
  (faults). A legacy v0 file is a *note*, not a program warning.
- **Bundle budget**: initial gzip (the `index-*.js` + `index-*.css` assets,
  not the lazy worker) must stay ≤ 300 KB. Enforced by `studio/scripts/check-dist.mjs`.
- **Visual evidence**: `docs/architecture/m6-evidence/` (light/dark ×
  desktop/mobile, 360 px, export replay). Playwright baselines live next to
  `studio/e2e/m6.spec.ts` and allow a 3 % pixel ratio for font differences
  across machines.

## Retirement (architecture/v1 only)

After v0 load works, the following are retired **on this branch**. They are
not deleted from `main`, the original checkout, or the recovery archive.

| Path | Disposition |
| --- | --- |
| `packages/player-embed` | Removed from this branch. Studio loads v0.x JSON and IR v1. |
| `src/app/trace` (`/trace`) | Replaced with a short retirement page that points at Studio. Learn and the rest of the website are untouched. |
| `algoverse-viewer` / `viewer/dist` | Still packaged. Launching the old Visualization Service is a compatibility path; Studio is the player. Retargeting the CLI is M7. |

See `docs/architecture/MIGRATION-studio.md`.

## Honest limitations

- v0 replay is reduced frames, not a live IR v1 recording. Compare / swap
  tones come from the document's `operation` field and from array deltas;
  frontiers and visited sets are not invented for graph documents.
- HTML export requires a production build of Studio (so the module script
  and worker exist). Opening the exported file in a browser that blocks
  module workers from `blob:` may need a local static server.
- Visual snapshot baselines are generated on the build OS; a 3 % pixel
  ratio is allowed so laptop and box fonts can differ slightly.
- axe-core is a devDependency (MPL-2.0) only, if installed. E2E still
  asserts labelled controls when the package is absent.
