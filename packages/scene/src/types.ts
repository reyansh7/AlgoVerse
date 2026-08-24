/**
 * Framework-free scene + timeline — the seam that lets a 3D renderer land later.
 * React/GSAP/DOM consume these objects; they never live in algorithms.
 */

export type SceneNodeKind =
  | "bar"
  | "cell"
  | "node"
  | "label"
  | "pointer"
  | "output";

export interface SceneNode {
  id: string;
  kind: SceneNodeKind;
  value?: number | string | null;
  label?: string;
  visualState?: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface SceneEdge {
  id: string;
  from: string;
  to: string;
  label?: string;
  visualState?: string;
}

export interface SceneGraph {
  nodes: SceneNode[];
  edges: SceneEdge[];
  width: number;
  height: number;
  structure: string;
}

export type TimelineTrackProperty = "x" | "y" | "opacity" | "scale" | "fill";

export type AnimationPhaseId = "anticipate" | "highlight" | "action" | "settle";

export interface TimelineTrack {
  target: string;
  property: TimelineTrackProperty;
  from: number | string;
  to: number | string;
  phase: AnimationPhaseId;
  duration: number;
  delay: number;
  easing: string;
}

export interface TimelineSpec {
  tracks: TimelineTrack[];
  duration: number;
}

export interface Renderer {
  mount(host: unknown): void;
  update(scene: SceneGraph, timeline?: TimelineSpec | null): void;
  dispose(): void;
}
