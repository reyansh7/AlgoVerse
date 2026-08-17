/**
 * Stable visual identities for array bars across swaps and writes.
 *
 * Bars are keyed by identity, not by the current index, so a swapped value
 * keeps its DOM node and travels to its new slot.
 */

export type ArrayValue = number | string;

/** Detect an exact two-index exchange between consecutive array snapshots. */
export function detectSwap(
  prev?: readonly ArrayValue[] | null,
  curr?: readonly ArrayValue[] | null,
): [number, number] | null {
  if (!prev || !curr || prev.length !== curr.length) return null;
  const diffs: number[] = [];
  for (let i = 0; i < prev.length; i++) {
    if (prev[i] !== curr[i]) diffs.push(i);
  }
  if (diffs.length !== 2) return null;
  const [a, b] = diffs as [number, number];
  if (prev[a] === curr[b] && prev[b] === curr[a]) return [a, b];
  return null;
}

/**
 * Advance bar identities for the next array snapshot.
 *
 * - Swap: exchange identity tokens at the two slots (values travel).
 * - Write / length change / scrub reset: rebuild or keep slot identities.
 */
export function nextBarIdentities(
  previousIds: readonly string[],
  prevArray: readonly ArrayValue[] | null | undefined,
  nextArray: readonly ArrayValue[],
  opts?: { reset?: boolean },
): string[] {
  const n = nextArray.length;
  if (n === 0) return [];

  if (opts?.reset || previousIds.length !== n || !prevArray || prevArray.length !== n) {
    return Array.from({ length: n }, (_, i) => `bar-${i}`);
  }

  const swap = detectSwap(prevArray, nextArray);
  if (swap) {
    const ids = previousIds.slice();
    const [a, b] = swap;
    const tmp = ids[a]!;
    ids[a] = ids[b]!;
    ids[b] = tmp;
    return ids;
  }

  // Non-swap writes keep the slot's identity (value updates in place).
  return previousIds.slice();
}
