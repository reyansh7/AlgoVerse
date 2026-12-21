/**
 * Where each recorded event went. A playback step is a view onto events,
 * never a replacement for them: every event is an anchor, part of a group,
 * metadata, reconstruction, a filtered presentation detail, or unsupported.
 * `dropped` is the remainder. A plan that accounts for the recording has zero.
 */

export interface CoverageEvent { seq: number; k: string }
export interface CoverageStep { seq: number; evidence: number[] }

export interface Coverage {
  total: number;
  anchor: number;
  grouped: number;
  metadata: number;
  reconstruction: number;
  filtered: number;
  unsupported: number;
  dropped: number;
}

const METADATA = new Set(["source", "session.end", "diag", "gap", "lane.start", "lane.end", "checkpoint", "obj.free"]);
// obj.free is lifecycle metadata (destruction observed), not a reconstructed value snap.
const RECONSTRUCTION = new Set(["obj.new", "obj.mut"]);
/** Source-level facts the semantic timeline may leave off the scrubber. */
const FILTERED = new Set(["line", "var.set", "var.del", "compare", "branch", "call.native", "frame.enter", "frame.exit", "frame.resume", "exc.raise", "exc.handled", "exc.reraise", "annotate"]);

export function account(events: CoverageEvent[], steps: CoverageStep[]): Coverage {
  const anchors = new Set<number>();
  const grouped = new Set<number>();
  for (const s of steps) {
    anchors.add(s.seq);
    for (const q of s.evidence) if (q !== s.seq) grouped.add(q);
  }
  const out: Coverage = { total: events.length, anchor: 0, grouped: 0, metadata: 0, reconstruction: 0, filtered: 0, unsupported: 0, dropped: 0 };
  for (const e of events) {
    if (anchors.has(e.seq)) out.anchor++;
    else if (grouped.has(e.seq)) out.grouped++;
    else if (METADATA.has(e.k) || e.k.startsWith("x-")) out.metadata++;
    else if (RECONSTRUCTION.has(e.k)) out.reconstruction++;
    else if (FILTERED.has(e.k)) out.filtered++;
    else if (e.k) out.unsupported++;
    else out.dropped++;
  }
  return out;
}
