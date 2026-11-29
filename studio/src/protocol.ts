/** Messages between the Studio UI thread and the semantics worker (ADR-0005). */
import type { Analysis } from "@ir1/semantics";
import type { FrameState, ObjState } from "@ir1/replay";
import type { IrEvent, SessionHeader } from "@ir1/types";

export type ToWorker =
  | { type: "lines"; lines: string[] }
  | { type: "state"; id: number; seq: number; evidence?: number[] }
  | { type: "events"; id: number; from: number; to: number };

export interface Snapshot {
  analysis: Analysis;
  header: SessionHeader | null;
  sources: { fid: number; path: string; text?: string }[];
  received: number;
  complete: boolean;
  corrupt: boolean;
  problems: string[];
}

export interface StateView {
  seq: number;
  evidence: IrEvent[];
  frames: FrameState[];
  objects: [number, ObjState][];
  /** frames are from the last event before the function returned */
  returned?: boolean;
}

export type FromWorker =
  | { type: "snapshot"; snap: Snapshot }
  | { type: "state"; id: number; state: StateView }
  | { type: "events"; id: number; events: IrEvent[] };
