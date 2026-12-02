/**
 * Decide whether a dropped or opened file is a legacy v0.x TraceDocument
 * (one JSON object) or an IR v1 NDJSON stream (one event per line).
 *
 * Detection is structural: a single JSON object with a 0.x `version` and an
 * `events` array is v0. Pretty-printed JSON is accepted. An NDJSON stream
 * whose first line is a `{` object is not one JSON value, so it stays IR v1.
 * Recognition (C5) is not applied to v0 documents.
 */
export type ClassifiedTrace =
  | { kind: "v0"; json: string }
  | { kind: "ir1"; lines: string[] }
  | { kind: "empty" };

export function classifyTrace(text: string): ClassifiedTrace {
  const trimmed = text.replace(/^\uFEFF/, "");
  const t = trimmed.trim();
  if (!t) return { kind: "empty" };
  if (t.startsWith("{")) {
    try {
      const obj = JSON.parse(t) as unknown;
      if (obj && typeof obj === "object" && !Array.isArray(obj)) {
        const rec = obj as Record<string, unknown>;
        if (typeof rec.version === "string" && /^0\.\d+/.test(rec.version) && Array.isArray(rec.events)) {
          return { kind: "v0", json: t };
        }
      }
    } catch {
      /* whole file is not one JSON value: treat as NDJSON */
    }
  }
  return { kind: "ir1", lines: trimmed.replace(/\r\n/g, "\n").split("\n") };
}
