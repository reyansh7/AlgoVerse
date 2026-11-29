/** IR v1 consumer side: reader, replay, semantics, animation compiler. */
export * from "./types";
export { IrStream, type SourceFile } from "./stream";
export { Replay, apply, emptyState, cloneState, valueKey, numeric, display, type State, type ObjState, type FrameState } from "./replay";
export { analyse, type Analysis, type Step, type ArrayStep, type GraphStep, type GenericStep, type SceneKind, type Tone, type ArrayMeta, type GraphMeta, type StepProvenance } from "./semantics";
export { findFault, type Fault } from "./fault";
export { Timeline, frameAt, stepIndexAt, interpolateArray, ease, layoutGraph, type Scene, type ArrayScene, type GraphScene, type Frame, type ArrayFrame, type GraphFrame, type BarFrame, type NodeRole, type Point } from "./scene";
