import type { TraceEvent } from "@/core/trace";
import {
  MOMENT_LABELS,
  type MomentKind,
} from "@/lib/visual-language";

export interface ExecutionMoment {
  id: string;
  kind: MomentKind;
  label: string;
  start: number;
  end: number;
  phase?: string;
}

/**
 * Phase label from Trace fields only — never sniff algorithm-specific narration.
 * Producers set `data.phase`; consumers must not regex algorithm names.
 */
function eventPhase(event: TraceEvent): string | undefined {
  const data = event.data as { phase?: unknown };
  if (typeof data?.phase === "string" && data.phase.trim()) {
    return data.phase.trim();
  }
  return undefined;
}

function classifyEvent(
  event: TraceEvent,
  index: number,
  events: TraceEvent[],
): MomentKind {
  const isTrailing =
    index >= Math.max(0, events.length - 3) ||
    (event.type === "return" && index > events.length * 0.7);

  if (event.type === "return" && isTrailing) return "complete";
  if (event.type === "highlight") {
    const sorted = event.data.sorted?.length ?? 0;
    const n = Object.keys(event.data.kinds ?? {}).length;
    if (sorted > 0 && index > events.length * 0.85) return "complete";
    if (
      event.data.kinds &&
      Object.values(event.data.kinds).every((k) => k === "sorted") &&
      n > 0
    ) {
      return index > events.length * 0.7 ? "complete" : "focus";
    }
    return "focus";
  }
  if (event.type === "focus") return "focus";
  if (event.type === "compare") return "decision";
  if (
    event.type === "swap" ||
    event.type === "write" ||
    event.type === "node" ||
    event.type === "edge" ||
    event.type === "struct" ||
    event.type === "link"
  ) {
    return "mutation";
  }
  if (event.type === "call" || event.type === "return") return "scope";
  if (event.type === "assign") {
    const earlierBusy = events
      .slice(0, index)
      .some((e) =>
        e.type === "compare" ||
        e.type === "swap" ||
        e.type === "highlight" ||
        e.type === "write" ||
        e.type === "node" ||
        e.type === "struct",
      );
    return earlierBusy ? "mutation" : "init";
  }
  if (event.type === "line") {
    for (let j = index - 1; j >= 0; j--) {
      const prev = events[j]!;
      if (prev.type === "line") continue;
      return classifyEvent(prev, j, events);
    }
    return "init";
  }
  return "init";
}

function momentLabel(
  kind: MomentKind,
  first: TraceEvent,
  phase?: string,
): string {
  if (phase) return phase.length <= 48 ? phase : `${phase.slice(0, 45)}…`;
  const authored =
    typeof first.description === "string" ? first.description.trim() : "";
  if (authored && authored.length <= 42) return authored;
  return MOMENT_LABELS[kind];
}

/**
 * Group Trace events into phase/event-type moments.
 * Playback still advances one event per step; this is UI chaptering only.
 * Algorithm-agnostic: uses `data.phase` and event types only.
 */
export function buildMoments(events: TraceEvent[]): ExecutionMoment[] {
  if (!events.length) return [];

  const kinds = events.map((e, i) => classifyEvent(e, i, events));
  const phases = events.map((e) => eventPhase(e));

  const firstBusy = kinds.findIndex((k) =>
    k === "decision" || k === "mutation" || k === "focus",
  );
  if (firstBusy > 0) {
    for (let i = 0; i < firstBusy; i++) {
      if (kinds[i] === "scope" || kinds[i] === "init" || kinds[i] === "mutation") {
        kinds[i] = "init";
      }
    }
  }

  const moments: ExecutionMoment[] = [];
  let start = 0;
  for (let i = 1; i <= events.length; i++) {
    const sameKind = i < events.length && kinds[i] === kinds[start];
    const shouldSplit = phases[start] || (i < events.length && phases[i])
      ? i < events.length && (phases[i] ?? "") !== (phases[start] ?? "")
      : !sameKind;

    if (i < events.length && !shouldSplit) {
      continue;
    }

    const kind = kinds[start]!;
    const first = events[start]!;
    const phase = phases[start];
    moments.push({
      id: `m-${start}-${i - 1}`,
      kind,
      label: momentLabel(kind, first, phase),
      start,
      end: i - 1,
      phase,
    });
    start = i;
  }

  return moments;
}

/** Find the moment containing a step index. */
export function momentAt(
  moments: ExecutionMoment[],
  step: number,
): ExecutionMoment | null {
  for (const m of moments) {
    if (step >= m.start && step <= m.end) return m;
  }
  return null;
}
