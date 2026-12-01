# M6 evidence

Screenshots from the production Studio build (`studio/dist`), served
statically (no Vite). Chromium via `PW_CHANNEL=chrome`,
`motion=reduce`, `autoplay=0`. Box Linux, 2026-12-02.

| File | What |
| --- | --- |
| `v0-bubble-dark-desktop.png` | Legacy v0.1 `bubble.trace.json`, step 1, inspector Diagnostics open. Four-bar array `[5, 1, 4, 2]`. Steps are reconstructed; C5 recognition is not applied (note in the Diagnostics tab). |
| `bubble-dark-desktop.png` / `bubble-light-desktop.png` | Same file at the last step, 1440×900, both themes. Sorted `[1, 2, 4, 5]`. |
| `bubble-dark-mobile.png` / `bubble-light-mobile.png` | 390×844, last step. Layout stacks; bars stay visible. |
| `v0-bubble-dark-360.png` | 360×640, first step. No horizontal overflow. Bars, sentence and transport stay in view. |
| `ir1-open-dark-desktop.png` | An IR v1 `.avtrace` opened from the toolbar (not a v0 document). |
| `export-replay.png` | Standalone HTML export served as a static file and booted via `window.__AV_TRACE__`. Same v0 bubble, first step. |
| `export-bubble.html` | The exported file itself (portable: worker blob URLs are created at open time). |
| `axe.json` | axe-core 4.14 violations at the dark loaded state (empty array = none serious or critical). |

Playwright pixel baselines (3 % ratio, Linux): `studio/e2e/m6.spec.ts-snapshots/`.

Known limitations recorded in `docs/architecture/m6-studio.md`.
