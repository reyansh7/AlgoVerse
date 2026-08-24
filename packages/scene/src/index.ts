/**
 * Framework-free scene + timeline — the seam that lets a 3D renderer land later.
 */

export type {
  SceneNodeKind,
  SceneNode,
  SceneEdge,
  SceneGraph,
  TimelineTrackProperty,
  AnimationPhaseId,
  TimelineTrack,
  TimelineSpec,
  Renderer,
} from "./types";

export {
  indexTreeFromVector,
  layoutIndexTree,
  parentIndex,
  leftChildIndex,
  rightChildIndex,
} from "./indexLayout";
export type { IndexTreeNode, IndexTreePoint } from "./indexLayout";

export { projectGraph } from "./projectGraph";
export { sceneFromExecution } from "./fromExecution";
export { timelineFromPlan } from "./fromPlan";
