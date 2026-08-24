/**
 * Canonical two-index exchange detection. All renderers and diffs must use this.
 */

export function detectPairSwap<T>(
  prev: readonly T[] | null | undefined,
  next: readonly T[] | null | undefined,
  eq: (a: T, b: T) => boolean = (a, b) => a === b,
): [number, number] | null {
  if (!prev || !next || prev.length !== next.length) return null;
  const diffs: number[] = [];
  for (let i = 0; i < prev.length; i++) {
    if (!eq(prev[i] as T, next[i] as T)) diffs.push(i);
  }
  if (diffs.length !== 2) return null;
  const [a, b] = diffs as [number, number];
  if (eq(prev[a] as T, next[b] as T) && eq(prev[b] as T, next[a] as T)) {
    return [a, b];
  }
  return null;
}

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
