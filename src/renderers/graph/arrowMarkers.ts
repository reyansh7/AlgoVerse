/** Marker ids for directed graph edges — undirected edges use no marker. */
export function directedArrowMarkerId(
  active: boolean,
  settled: boolean,
): string {
  if (active) return "url(#directed-arrow-active)";
  if (settled) return "url(#directed-arrow-visited)";
  return "url(#directed-arrow-idle)";
}
