/**
 * Trace document envelope — portable, language-independent unit of work.
 */

import type { TraceEvent, TraceErrorKind, TraceOutcomeStatus, TraceSourceSpan } from "./events";

export const TRACE_VERSION_V01 = "0.1" as const;
export const TRACE_VERSION_V02 = "0.2" as const;
export const TRACE_VERSION_V03 = "0.3" as const;
/** Latest IR version. */
export const TRACE_VERSION = TRACE_VERSION_V03;
/** Accepted document versions (compat). */
export const TRACE_VERSIONS = [
  TRACE_VERSION_V01,
  TRACE_VERSION_V02,
  TRACE_VERSION_V03,
] as const;

export type TraceVersion = (typeof TRACE_VERSIONS)[number];

export interface TraceSourceLocation {
  path?: string;
  line?: number;
  column?: number;
  endLine?: number;
  endColumn?: number;
}

export interface TraceSource {
  path?: string;
  code?: string;
  locations?: TraceSourceLocation[];
}

export interface TraceRuntime {
  name?: string;
  version?: string;
}

export interface TraceGraphNode {
  id: string;
  value?: number | string;
  x?: number;
  y?: number;
}

export interface TraceGraphEdge {
  id: string;
  from: string;
  to: string;
  label?: string;
}

export interface TraceTreeNode {
  id: string;
  value?: number | string;
  left?: string | null;
  right?: string | null;
  children?: string[];
}

export interface TraceInitialState {
  /** v0.1 required; still the primary array bootstrap. */
  array?: (number | string)[];
  list?: { nodes: TraceGraphNode[]; head?: string | null };
  stack?: (number | string)[];
  queue?: (number | string)[];
  map?: Record<string, unknown>;
  tree?: { root?: string | null; nodes: TraceTreeNode[] };
  heap?: (number | string)[];
  graph?: { nodes: TraceGraphNode[]; edges: TraceGraphEdge[]; directed?: boolean };
  trie?: { root?: string | null; nodes: TraceTreeNode[] };
  table?: unknown[][];
  output?: (number | string)[];
  [key: string]: unknown;
}

/**
 * Producer-owned presentation intent. Consumers route views from this —
 * never from algorithm names.
 */
export interface TracePresentation {
  primaryStructure?: string;
  views?: string[];
  roles?: Record<string, string>;
}

export interface TraceMetadata {
  initial: TraceInitialState;
  /** Optional teaching narrative metadata from story producers. */
  story?: Record<string, unknown>;
  /** Optional view routing: primary structure, ordered views, roles. */
  presentation?: TracePresentation;
  [key: string]: unknown;
}

/**
 * How a run terminated (v0.3).
 *
 * Absent means "unknown / not reported", which is what every v0.1 and v0.2
 * document means. Absent does NOT mean success — consumers that need to know
 * must check for presence.
 */
export interface TraceOutcome {
  status: TraceOutcomeStatus;
  error?: {
    kind: TraceErrorKind;
    message: string;
    name?: string;
    source?: TraceSourceSpan;
    /** Index into `events` where the failure was observed. */
    atEvent?: number;
  };
  /** Wall-clock milliseconds of the observed run, when measured. */
  durationMs?: number;
}

/**
 * Canonical AlgoVerse Trace Document.
 *
 * `language` / `algorithm` are metadata only — renderers must ignore them.
 */
export interface TraceDocument {
  version: TraceVersion;
  language: string;
  algorithm: string;
  source?: TraceSource;
  runtime?: TraceRuntime;
  metadata: TraceMetadata;
  events: TraceEvent[];
  /** v0.3: structured termination status. */
  outcome?: TraceOutcome;
}

export interface FrameHighlights {
  nodes: string[];
  edges: string[];
  indices: number[];
  indexKinds?: Record<number, string>;
  sorted?: number[];
}

export interface FrameFocus {
  entity?: string;
  structure?: string;
  index?: number;
}

export interface FrameStructures {
  array?: (number | string)[];
  list?: { nodes: TraceGraphNode[]; head?: string | null };
  stack?: (number | string)[];
  queue?: (number | string)[];
  map?: Record<string, unknown>;
  tree?: { root?: string | null; nodes: TraceTreeNode[] };
  heap?: (number | string)[];
  graph?: { nodes: TraceGraphNode[]; edges: TraceGraphEdge[]; directed?: boolean };
  trie?: { root?: string | null; nodes: TraceTreeNode[] };
  table?: unknown[][];
  /**
   * Generic destination / result region (extracted elements, sorted output,
   * processed nodes as a flat sequence, etc.). Not algorithm-specific.
   */
  output?: (number | string)[];
  [key: string]: unknown;
}

/** One open loop, as reconstructed from loop.enter / loop.iteration (v0.3). */
export interface FrameLoop {
  id: string;
  kind?: string;
  label?: string;
  /** 0-based index of the iteration currently executing; -1 before the first. */
  iteration: number;
}

/** One open lexical scope, as reconstructed from scope.enter/exit (v0.3). */
export interface FrameScope {
  id: string;
  kind?: string;
  name?: string;
}

/**
 * Execution state reconstructed from v0.3 control-flow events.
 *
 * Optional by design: documents that emit no v0.3 events produce frames with
 * `execution` absent, so v0.1/v0.2 traces reduce byte-identically to before.
 */
export interface FrameExecution {
  /** Open loops, outermost first. */
  loops: FrameLoop[];
  /** Open lexical scopes, outermost first. */
  scopes: FrameScope[];
  /** The most recent branch decision, if any. */
  branch?: { taken: boolean; kind?: string; label?: string };
  /** Set once program.end or error is observed. */
  status?: TraceOutcomeStatus;
  error?: { kind: TraceErrorKind; message: string; name?: string };
}

export interface Frame {
  step: number;
  line: number;
  algorithm: string;
  variables: Record<string, unknown>;
  structures: FrameStructures;
  highlights: FrameHighlights;
  focus?: FrameFocus;
  links: Record<string, { from?: string | null; to?: string | null }>;
  operation: string;
  description: string;
  callStack: string[];
  /** v0.3 control-flow state; absent for traces that emit no v0.3 events. */
  execution?: FrameExecution;
}
