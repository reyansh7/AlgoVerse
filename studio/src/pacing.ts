/**
 * How long each step plays. A step that changes the drawing gets time to be
 * seen; one that changes nothing passes quickly. No step is skipped.
 */
export const STEP_MS = 1100;
/** Semantic: a step that changes nothing and decides nothing. */
const QUIET_MS = 700;
/** Overview, inside a card: a change, a long card's changes, and a step with none. */
const PART_MS = 420;
const FAST_MS = 120;
const PASS_MS = 30;
/** Overview: the pause on a finished card, and roughly how long one card's changes take together. */
const HOLD_MS = 700;
const CARD_MS = 6000;

/** Steps the reader has to take in even though no value changed. */
const DECIDES = new Set(["compare", "swap", "error", "gap", "done"]);

export interface PacedStep {
  scene?: string;
  tone?: string;
  drew?: boolean;
}

/** Only structure steps record whether they change something; the others keep the full time. */
const changes = (s: PacedStep): boolean => s.scene !== "structures" || !!s.drew || DECIDES.has(s.tone ?? "");

export function semanticDuration(step: PacedStep | undefined): number {
  return !step || changes(step) ? STEP_MS : QUIET_MS;
}

export function overviewDurations(steps: readonly PacedStep[], cards: readonly { from: number; to: number; changes: number }[]): number[] {
  const out = steps.map(semanticDuration);
  for (const card of cards) {
    const part = Math.max(FAST_MS, Math.min(PART_MS, CARD_MS / Math.max(1, card.changes)));
    for (let i = card.from; i <= card.to && i < out.length; i++) out[i] = changes(steps[i]) ? part : PASS_MS;
    if (card.to < out.length) out[card.to] += HOLD_MS;
  }
  return out;
}
