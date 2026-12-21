/** Breakpoints are source lines. Continue runs the recorded timeline to the next step on one. */

/** Index of the nearest step after (dir 1) or before (dir -1) `from` whose line is a breakpoint; null if none. */
export function nextBreak(lines: readonly (number | undefined)[], from: number, dir: 1 | -1, bps: ReadonlySet<number>): number | null {
  if (!bps.size) return null;
  for (let i = from + dir; i >= 0 && i < lines.length; i += dir) {
    const line = lines[i];
    if (line !== undefined && bps.has(line)) return i;
  }
  return null;
}

export function toggleBreak(bps: ReadonlySet<number>, line: number): Set<number> {
  const next = new Set(bps);
  if (!next.delete(line)) next.add(line);
  return next;
}

/**
 * A run to a breakpoint that leaves the page of steps held in memory.
 * `bound` is the last global step already searched; `origin` is where to return when nothing is found.
 */
export interface Scan { dir: 1 | -1; bound: number; origin: { first: number; at: number } }

/** The step of this page, if any, that is a breakpoint beyond what the scan has already searched. */
export function scanPage(lines: readonly (number | undefined)[], first: number, scan: Scan, bps: ReadonlySet<number>): number | null {
  const from = scan.dir === 1 ? Math.max(-1, scan.bound - first) : Math.min(lines.length, scan.bound - first);
  return nextBreak(lines, from, scan.dir, bps);
}

/** The scan after a page without a hit: everything this page held is now searched. */
export function scanned(scan: Scan, first: number, length: number): Scan {
  return { ...scan, bound: scan.dir === 1 ? first + length - 1 : first };
}
