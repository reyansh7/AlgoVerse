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

/** Which earlier event to take frames from. A run ends with events that follow
 *  the last return, so one event back can already have no frame at all. */
export function inspectorLookback(at: (seq: number) => { k: string } | undefined, seq: number, framed: boolean): number {
  if (!framed) for (let q = seq; q > 1; q--) if (at(q)?.k === "frame.exit") return q - 1;
  return seq - 1;
}
