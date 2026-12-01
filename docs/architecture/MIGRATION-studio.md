# Studio supersedes player-embed and `/trace`

This is the M6 retirement note for `architecture/v1`. It does not rewrite the
older Learn/Trace plan in `docs/MIGRATION.md`; it records what changed once
Studio could load both IR v1 `.avtrace` files and legacy v0.x JSON.

## For users of the old player

- **IR v1 recordings** (`.avtrace`, NDJSON, optionally gzip): open them in
  Studio (drop, Open, or a standalone HTML export).
- **Legacy v0.x TraceDocument JSON** (`version: "0.1"` / `"0.2"` / `"0.3"`):
  Studio validates the document, reduces it to frames, and draws an array,
  graph, or generic scene. Steps are reconstructed from the saved file.
  Semantic recognition is not applied. No IR v1 events are invented.
- **`packages/player-embed`**: retired on this branch. Do not add new
  call-sites. Existing embeds should switch to Studio or an exported HTML
  replay.
- **Website `/trace`**: superseded by Studio. The route remains as a short
  notice so old links do not 404. Learn is unchanged.
- **`python -m algoverse.viewer`**: still starts the historical Visualization
  Service if that package data is present. The runtime player is Studio
  (`algoverse/_studio`). CLI unification is M7.

## Compatibility that is preserved

- Saved `.avtrace` and v0.x `.json` traces are not rewritten or deleted.
- The v0 schema, reducer, and fixtures in `packages/trace` stay; Studio is a
  consumer of them.
- This retirement is only on `architecture/v1`. `main` and the recovery
  checkpoint are not modified.
