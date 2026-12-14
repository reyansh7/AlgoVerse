import type { Timeline } from "@/core/types/execution";
import type { ReferenceSolution } from "@/problems/types";
import { learnEventsToTrace } from "@/engine/trace/learn-to-trace";
import { reduceTrace } from "@/core/trace";
import { frameToExecutionState } from "@/engine/state";
import { createId } from "@/lib/id";
import { buildTimelineFromEvents } from "../timeline/build";

/** Run a curated reference solution — never user code. */
export function runSolution(
  solution: ReferenceSolution,
  input: unknown,
): Timeline {
  const events = solution.execute(input);
  try {
    const doc = learnEventsToTrace(events, { algorithm: solution.id });
    const frames = reduceTrace(doc);
    const states = frames
      .map((frame) => frameToExecutionState(frame))
      .filter((s): s is NonNullable<typeof s> => s != null);
    if (states.length) {
      return {
        id: createId("timeline"),
        algorithmId: solution.id,
        input,
        states,
        createdAt: Date.now(),
      };
    }
  } catch {
    // Fall back to the deprecated 17-kind Learn reducer.
  }
  return buildTimelineFromEvents(solution.id, input, events);
}
