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
