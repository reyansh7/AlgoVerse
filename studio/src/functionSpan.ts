const DEF = /^\s*(async\s+)?def\s/;
const OTHER_DEF = /^\s*(?:public|private|protected|static|\s)*(?:fn|func|function)\s/;

/**
 * The function that contains `focus`, including its decorators, as [first line, last line] (1-based).
 * A line in a callee replaces the entry function. Code outside any function (module level, or a
 * language this does not parse) shows the whole file, so the focused line is always inside the span.
 */
export function functionSpan(lines: string[], focus?: number): readonly [number, number] {
  const whole = [1, lines.length] as const;
  if (!focus || !lines.length) return whole;
  // A call is attributed to its decorator line; the function it belongs to is the next def.
  while (focus < lines.length && lines[focus - 1]?.trim().startsWith("@")) focus++;
  for (let q = Math.min(lines.length, focus) - 1; q >= 0; q--) {
    if (!DEF.test(lines[q]) && !OTHER_DEF.test(lines[q])) continue;
    let start = q + 1;
    while (start > 1 && lines[start - 2]?.trim().startsWith("@")) start--;
    const indent = lines[q].match(/^\s*/)?.[0].length ?? 0;
    let end = q + 1;
    for (let r = end; r < lines.length; r++) {
      const l = lines[r];
      if (!l.trim()) continue;
      if ((l.match(/^\s*/)?.[0].length ?? 0) <= indent) break;
      end = r + 1;
    }
    // The nearest def above is only the answer when it really contains the line; otherwise try the one outside it.
    if (focus >= start && focus <= end) return [start, end] as const;
  }
  return whole;
}

/** The source line to mark at step `i`: its own line, else the last line an earlier step executed. */
export function currentLine(lines: readonly (number | undefined)[], i: number): number | undefined {
  for (let q = Math.min(i, lines.length - 1); q >= 0; q--) if (lines[q] !== undefined) return lines[q];
  return undefined;
}
