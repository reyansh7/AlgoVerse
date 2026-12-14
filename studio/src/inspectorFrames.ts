/** Locals to show for a step. A returned implicit module has no frame left, so the
 *  inspector keeps the bindings from the event just before that return. */
export function framesForInspector<T extends { implicit?: boolean }>(
  current: T[],
  previous: T[],
): { frames: T[]; returned: boolean } {
  if (current.some((f) => !f.implicit)) return { frames: current, returned: false };
  const prevHasUser = previous.some((f) => !f.implicit);
  const lostEverything = current.length === 0 && previous.length > 0;
  if (prevHasUser || lostEverything) return { frames: previous, returned: true };
  return { frames: current, returned: false };
}
