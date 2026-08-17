/**
 * Stable identity helpers for structure renderers (generalized from array barIdentity).
 */

export function detectPairSwap<T>(
  prev: T[] | null | undefined,
  next: T[] | null | undefined,
  eq: (a: T, b: T) => boolean = (a, b) => a === b,
): [number, number] | null {
  if (!prev || !next || prev.length !== next.length) return null;
  const diffs: number[] = [];
  for (let i = 0; i < prev.length; i++) {
    if (!eq(prev[i]!, next[i]!)) diffs.push(i);
  }
  if (diffs.length !== 2) return null;
  const [a, b] = diffs;
  if (eq(prev[a]!, next[b]!) && eq(prev[b]!, next[a]!)) return [a, b];
  return null;
}

/** Remap identity keys across a 2-element swap. */
export function swapIdentities(
  ids: string[],
  swap: [number, number] | null,
): string[] {
  if (!swap) return ids.slice();
  const next = ids.slice();
  const [a, b] = swap;
  const tmp = next[a]!;
  next[a] = next[b]!;
  next[b] = tmp;
  return next;
}

export function freshIdentities(n: number, prefix = "e"): string[] {
  return Array.from({ length: n }, (_, i) => `${prefix}-${i}`);
}
