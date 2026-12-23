/** Messages between the Studio UI thread and the semantics worker (ADR-0005). */
import type { Analysis } from "@ir1/semantics";
import type { FrameState, ObjState } from "@ir1/replay";
import type { IrEvent, SessionHeader } from "@ir1/types";
import type { Scene as EngineScene } from "@ir1/engine/marks";

export type ToWorker =
  /** `ver`: the last snapshot version the page has seen, so that a new worker numbers after it. */
  | { type: "reset"; ver?: number }
  | { type: "lines"; lines: string[] }
  | { type: "v0"; json: string }
  | { type: "state"; id: number; seq: number; evidence?: number[] }
  | { type: "events"; id: number; from: number; to: number }
  | { type: "scenes"; id: number; ver: number; steps: number[]; pinned?: string[] }
  | { type: "grain"; grain: "semantic" | "detailed" | "raw" }
  /** Plan another page of a recording with more steps than one plan holds. */
  | { type: "page"; from: number | "end" };

export interface DiagView {
  level: string;
  code: string;
  message: string;
  hint?: string;
  category?: string;
  certainty?: string;
}

/** What the program wrote to one stream, as recorded in an `x-io` event. */
export interface OutputView {
  stream: "stdout" | "stderr";
  text: string;
  bytes: number;
  truncated?: boolean;
  lossy?: boolean;
}

export interface Snapshot {
  /** increments per analysis; engine scenes are only valid for the version they were drawn from */
  ver: number;
  analysis: Analysis;
  header: SessionHeader | null;
  sources: { fid: number; path: string; text?: string }[];
  received: number;
  /** the stream is over; whether the recording covers the run is analysis.complete */
  ended: boolean;
  corrupt: boolean;
  problems: string[];
  diags?: DiagView[];
  output?: OutputView[];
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
  | { type: "ready" }
  /** work started or ended: see analyst.ts */
  | { type: "busy"; on: boolean }
  | { type: "snapshot"; snap: Snapshot }
  | { type: "state"; id: number; state: StateView }
  | { type: "events"; id: number; events: IrEvent[] }
  | { type: "scenes"; id: number; ver: number; scenes: [number, EngineScene][] }
  | { type: "error"; message: string };
