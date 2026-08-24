/**
 * @algoverse/core — framework-free execution state, animation, errors, stats.
 */

export {
  AlgoVerseError,
  ExecutionError,
  VisualizationError,
  AnimationError,
  RendererError,
  ConfigurationError,
  ValidationError,
} from "./errors";

export { detectPairSwap, swapIdentities, freshIdentities } from "./swap";

export { emptyStats, EMPTY_STATS } from "./stats";
export type { ExecutionStats } from "./stats";

export {
  defineAlgorithm,
  registerAlgorithm,
  registerVisualizer,
  registerTheme,
  registerRenderer,
  getAlgorithm,
  getTheme as getRegisteredTheme,
  getRenderer,
  listAlgorithms,
} from "./plugins";
export type {
  DefinedAlgorithm,
  AlgorithmContext,
  RendererPlugin,
  ThemeTokens,
} from "./plugins";

export { THEMES, DEFAULT_THEME, getTheme } from "./theme";
export type { Theme, ThemeName } from "./theme";

export type {
  HighlightKind,
  Highlights,
  Structures,
  PresentationIntent,
  ExecutionState,
  Timeline,
  ProblemCategory,
  TestCase,
  ProblemDefinition,
  AlgorithmAdapter,
  SavedExecution,
} from "./types/execution";
export type {
  TreeNode,
  ListNode,
  GraphNode,
  GraphEdge,
  GraphData,
  LinkedListData,
} from "./types/structures";

export { diffStates } from "./animation/diff";
export type { StateDiff } from "./animation/diff";
export {
  planAnimation,
  planPhaseWeight,
  phaseDurationSec,
} from "./animation/orchestrator";
export type {
  AnimationPlan,
  AnimationPhase,
  AnimationPhaseId,
} from "./animation/orchestrator";

export { BASE_STEP_MS, stepIntervalMs, clampStep } from "./scheduler";
