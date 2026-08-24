/** Map graph layout coords → viewBox space. */

export function projectGraph(
  nodes: { x?: number; y?: number }[],
  viewW = 560,
  viewH = 380,
  pad = 56,
): { sx: (x: number) => number; sy: (y: number) => number } {
  const xs = nodes.map((n) => n.x ?? 0);
  const ys = nodes.map((n) => n.y ?? 0);
  const minX = Math.min(...xs, 0);
  const maxX = Math.max(...xs, 1);
  const minY = Math.min(...ys, 0);
  const maxY = Math.max(...ys, 1);
  const spanX = Math.max(maxX - minX, 1);
  const spanY = Math.max(maxY - minY, 1);
  return {
    sx: (x) => pad + ((x - minX) / spanX) * (viewW - pad * 2),
    sy: (y) => pad + ((y - minY) / spanY) * (viewH - pad * 2),
  };
}
