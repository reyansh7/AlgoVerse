/**
 * Generic complete-binary-tree layout from a dense index vector.
 * Used by heap (and any array-backed hierarchical view) — not algorithm-specific.
 */

export interface IndexTreeNode {
  index: number;
  value: number | string;
  depth: number;
  parentIndex: number | null;
  leftIndex: number | null;
  rightIndex: number | null;
}

export interface IndexTreePoint {
  cx: number;
  cy: number;
}

export function parentIndex(i: number): number | null {
  return i <= 0 ? null : Math.floor((i - 1) / 2);
}

export function leftChildIndex(i: number, n: number): number | null {
  const c = 2 * i + 1;
  return c < n ? c : null;
}

export function rightChildIndex(i: number, n: number): number | null {
  const c = 2 * i + 2;
  return c < n ? c : null;
}

/** Build parent/child metadata for indices `[0..n)`. */
export function indexTreeFromVector(
  values: readonly (number | string)[],
): IndexTreeNode[] {
  const n = values.length;
  return values.map((value, index) => ({
    index,
    value,
    depth: index === 0 ? 0 : Math.floor(Math.log2(index + 1)),
    parentIndex: parentIndex(index),
    leftIndex: leftChildIndex(index, n),
    rightIndex: rightChildIndex(index, n),
  }));
}

/**
 * Place nodes on a level-order grid inside a viewBox.
 * Column within each depth is stable for identity-preserving SVG.
 */
export function layoutIndexTree(
  values: readonly (number | string)[],
  viewW = 640,
  viewH = 360,
  padX = 40,
  padY = 36,
): { nodes: IndexTreeNode[]; positions: Map<number, IndexTreePoint> } {
  const nodes = indexTreeFromVector(values);
  const positions = new Map<number, IndexTreePoint>();
  if (!nodes.length) return { nodes, positions };

  const maxDepth = nodes.reduce((m, n) => Math.max(m, n.depth), 0);
  const usableW = viewW - padX * 2;
  const usableH = viewH - padY * 2;

  const byDepth = new Map<number, IndexTreeNode[]>();
  for (const node of nodes) {
    const row = byDepth.get(node.depth) ?? [];
    row.push(node);
    byDepth.set(node.depth, row);
  }

  for (const [depth, row] of byDepth) {
    row.forEach((node, col) => {
      const cx =
        row.length <= 1
          ? viewW / 2
          : padX + (col / Math.max(row.length - 1, 1)) * usableW;
      const cy =
        maxDepth === 0
          ? padY + usableH * 0.2
          : padY + (depth / maxDepth) * usableH;
      positions.set(node.index, { cx, cy });
    });
  }

  return { nodes, positions };
}
