import type { ExecutionEventType } from "./types";

/**
 * FROZEN vocabulary guard (MIGRATION Phase 3).
 *
 * ExecutionEvent is a frozen dialect: any added/removed/renamed member of
 * `ExecutionEventType` fails `tsc --noEmit` (and therefore `next build` /
 * CI) until the change is explicitly reviewed as a dialect decision.
 * New capability belongs on Trace IR — see docs/contracts/TRACE_SPEC.md.
 */
type Expect<T extends true> = T;
type Equal<X, Y> =
  (<T>() => T extends X ? 1 : 2) extends <T>() => T extends Y ? 1 : 2
    ? true
    : false;

type FrozenLearnVocabulary =
  | "setStructure"
  | "compare"
  | "swap"
  | "highlight"
  | "movePointer"
  | "visitNode"
  | "enqueue"
  | "dequeue"
  | "push"
  | "pop"
  | "insertNode"
  | "deleteNode"
  | "updateVariable"
  | "returnValue"
  | "setLine"
  | "describe"
  | "done";

export type ExecutionEventVocabularyIsFrozen = Expect<
  Equal<ExecutionEventType, FrozenLearnVocabulary>
>;
