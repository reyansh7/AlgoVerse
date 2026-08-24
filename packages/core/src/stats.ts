/**
 * Runtime observed stats — collected during reduce, never inferred from
 * declared Big-O. Keep visually and structurally separate from complexity labels.
 */

export interface ExecutionStats {
  comparisons: number;
  swaps: number;
  assignments: number;
  accesses: number;
  calls: number;
  returns: number;
  maxDepth: number;
  /** Wall-clock span from first to last event timestamp (emitter units). */
  duration: number;
  eventCount: number;
}

export const EMPTY_STATS: ExecutionStats = {
  comparisons: 0,
  swaps: 0,
  assignments: 0,
  accesses: 0,
  calls: 0,
  returns: 0,
  maxDepth: 0,
  duration: 0,
  eventCount: 0,
};

export function emptyStats(): ExecutionStats {
  return { ...EMPTY_STATS };
}
