/**
 * Generic presentation intent — producer-owned, Player consumes without
 * inspecting algorithm names.
 */

export type PresentationRole =
  | "active"
  | "destination"
  | "storage"
  | "secondary"
  | string;

export interface TracePresentation {
  /** Structure key that owns the primary stage (e.g. "heap", "array", "graph"). */
  primaryStructure?: string;
  /** Ordered view keys to show (e.g. ["heap", "array", "output"]). */
  views?: string[];
  /** Optional role per structure key. */
  roles?: Record<string, PresentationRole>;
}

export function presentationFromMetadata(
  metadata: Record<string, unknown> | null | undefined,
): TracePresentation | null {
  if (!metadata || typeof metadata !== "object") return null;
  const raw = metadata.presentation;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const p = raw as Record<string, unknown>;
  const out: TracePresentation = {};
  if (typeof p.primaryStructure === "string" && p.primaryStructure) {
    out.primaryStructure = p.primaryStructure;
  }
  if (Array.isArray(p.views)) {
    out.views = p.views.filter((v): v is string => typeof v === "string");
  }
  if (p.roles && typeof p.roles === "object" && !Array.isArray(p.roles)) {
    out.roles = { ...(p.roles as Record<string, PresentationRole>) };
  }
  return out.primaryStructure || out.views?.length || out.roles
    ? out
    : null;
}

/** Resolve which structure key should own the main stage. */
export function resolvePrimaryStructure(
  structures: Record<string, unknown>,
  presentation: TracePresentation | null | undefined,
): string | null {
  const primary = presentation?.primaryStructure;
  if (primary && structures[primary] !== undefined && structures[primary] !== null) {
    return primary;
  }
  if (presentation?.views?.length) {
    for (const key of presentation.views) {
      if (structures[key] !== undefined && structures[key] !== null) return key;
    }
  }
  // Default presence order — structural views before dense array storage.
  const order = [
    "graph",
    "trie",
    "tree",
    "heap",
    "linkedList",
    "list",
    "table",
    "queue",
    "stack",
    "hashmap",
    "map",
    "array",
    "output",
  ];
  for (const key of order) {
    if (structures[key] !== undefined && structures[key] !== null) return key;
  }
  return null;
}
