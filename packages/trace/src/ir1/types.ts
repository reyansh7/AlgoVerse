/**
 * Algoverse Execution IR v1.0 — TypeScript types (adopted from docs/architecture/ir-v1/ir-v1.ts in M2).
 * Normative prose: docs/architecture/ir-v1/README.md. Line schema: avtrace-v1.schema.json.
 * The declarations are identical to docs/architecture/ir-v1/ir-v1.ts; contract.test.ts fails on drift.
 */

export type Provenance = "observed" | "reconstructed" | "inferred" | "annotated";
/** Producers never emit "inferred" (spec §4). */
export type ProducerProvenance = Exclude<Provenance, "inferred">;

export interface Loc { f: number; l: number; c?: number; el?: number; ec?: number }

export type Value =
  | { t: "none" }
  | { t: "bool"; v: boolean }
  | { t: "int"; v: number } | { t: "int"; s: string }
  | { t: "float"; v: number } | { t: "float"; s: "nan" | "inf" | "-inf" }
  | { t: "str"; v: string; len?: number; trunc?: boolean }
  | { t: "bytes"; b64: string; len?: number; trunc?: boolean }
  | { t: "ref"; oid: number }
  | { t: "opaque"; type: string; oid?: number }
  | { t: "redacted" };

export type ObjKind = "list" | "tuple" | "dict" | "set" | "frozenset" | "str" | "bytes" | "object" | "opaque";
export interface TypeRef { name: string; module?: string; kind: ObjKind }
export interface Snapshot {
  kind: Exclude<ObjKind, "str" | "bytes">;
  items?: Value[];
  entries?: [Value, Value][];
  attrs?: Record<string, Value>;
  len: number;
  trunc?: boolean;
  unordered?: boolean;
}
export interface FnRef { name: string; qualname?: string; fid?: number; line?: number; implicit?: boolean }
export interface NamedValue { name: string; v: Value; /** instance receiver; set by the producer, never inferred from the name */ receiver?: boolean }
/** Product module that raised a diagnostic (ADR-0015). */
export type DiagComponent = "trace" | "adapter" | "hub" | "semantics" | "motion" | "studio" | "cli" | "core";

export interface ExcRef { type: string; module?: string; oid?: number; args?: Value[] }

interface Envelope<K extends string, P extends Provenance = ProducerProvenance> {
  seq: number;
  k: K;
  t: number;
  p: P;
  lane?: number;
  fr?: number;
  loc?: Loc;
  x?: Record<string, unknown>;
}

export interface SessionHeader {
  seq: 0;
  k: "session";
  p?: Exclude<Provenance, "inferred">;
  schema: "algoverse.ir";
  version: `1.${number}`;
  session: string;
  created: string;
  producer: { lang: string; runtime: string; adapter: string; adapter_version: string; backend: string; capabilities?: string[] };
  clock: { unit: "ns"; kind: "monotonic" };
  requires?: string[];
  options?: Record<string, unknown>;
  limits?: Record<string, unknown>;
  entry?: string;
}

export type IrEvent =
  | (Envelope<"source"> & { fid: number; path: string; sha256: string; lang: string; text?: string })
  | (Envelope<"session.end"> & { outcome: "return" | "exception" | "timeout" | "cancelled" | "tracer_error" | "detached"; complete: boolean; events: number; dropped: number })
  | (Envelope<"lane.start"> & { lane: number; kind: "main" | "thread" | "task"; name: string; native?: unknown })
  | (Envelope<"lane.end"> & { lane: number })
  | (Envelope<"frame.enter"> & { fr: number; lane: number; parent?: number; fn: FnRef; args?: NamedValue[] })
  | (Envelope<"frame.exit"> & { fr: number; how: "return" | "unwind" | "yield"; v?: Value })
  | (Envelope<"frame.resume"> & { fr: number; how: "next" | "send" | "throw" })
  | (Envelope<"line"> & { fr: number; loc: Loc })
  | (Envelope<"branch"> & { fr: number; loc: Loc; dir: "taken" | "not_taken" | "left" | "right" })
  | (Envelope<"var.set"> & { scope: "local" | "global" | "nonlocal" | "cell"; name: string; v: Value })
  | (Envelope<"var.del"> & { scope: "local" | "global" | "nonlocal" | "cell"; name: string })
  | (Envelope<"obj.new"> & { oid: number; gen: number; type: TypeRef; snap: Snapshot })
  | (Envelope<"obj.mut"> & {
      oid: number;
      op: "set" | "insert" | "delete" | "append" | "extend" | "pop" | "clear" | "reorder" | "swap" | "attr.set" | "attr.del" | "replace";
      path?: (number | Value)[]; v?: Value; old?: Value; n?: number; perm?: number[]; snap?: Snapshot;
    })
  | (Envelope<"obj.free"> & { oid: number; gen: number })
  | (Envelope<"call.native"> & { fr: number; fn: string; self?: Value; args: Value[]; v?: Value })
  | (Envelope<"compare", "observed"> & { fr: number; loc: Loc; op: "<" | "<=" | ">" | ">=" | "==" | "!=" | "is" | "is not" | "in" | "not in"; l: Value; r: Value; result: boolean })
  | (Envelope<"exc.raise" | "exc.handled" | "exc.reraise"> & { fr: number; exc: ExcRef })
  | (Envelope<"annotate", "annotated"> & { label: string; targets?: unknown[]; data?: unknown })
  | (Envelope<"checkpoint"> & {
      objects: { oid: number; gen: number; type: TypeRef; snap: Snapshot }[];
      lanes: { lane: number; frames: { fr: number; fn: FnRef; locals: NamedValue[] }[] }[];
      globals?: NamedValue[];
    })
  | (Envelope<"gap"> & {
      reason: "max_events" | "max_bytes" | "backpressure" | "tracer_error" | "unsupported" | "timeout" | "redacted" | "detached";
      scope: "events" | "values" | "objects" | "lanes";
      from_seq?: number; dropped_events?: number; detail?: string;
    })
  | (Envelope<"diag"> & { level: "info" | "warning" | "error"; code: string; message: string; component?: DiagComponent; hint?: string; exc?: ExcRef; data?: Record<string, unknown> })
  | (Envelope<`x-${string}`> & Record<string, unknown>);

export type AvtraceLine = SessionHeader | IrEvent;

/**
 * C5 semantic op stream. Semantic ops live in the consumer (ADR-0005) and are
 * never written back as producer events. Frozen at v1 by ADR-0016: changes
 * are additive only (new optional fields, new op kinds).
 */
export interface SemanticOp {
  /** One of SemanticOpKind, or an `x-` extension. Kept `string` for compatibility. */
  op: string;
  /** Never "observed": a semantic op is always an interpretation of evidence. */
  p: "inferred" | "annotated";
  confidence: number; // [0, 1]
  evidence: number[]; // seq ids of the IR events that support the op
  targets: { oid: number; path?: (number | Value)[] }[];
  // ---- v1 additions (ADR-0016), all optional for older consumers ----
  /** Weakest provenance among the evidence events (and replayed operands). Never stronger than the evidence. */
  basis?: "observed" | "reconstructed";
  /** seq of the event the op is anchored to (for timeline placement). */
  seq?: number;
  fr?: number;
  fid?: number;
  line?: number;
  /** Structure kind the first target was recognised as, if any. */
  structure?: SemanticStructureKind;
  /** One-line human explanation of the evidence rule that fired. */
  why?: string;
}

/** Op kinds recognised by the v1 engine (ADR-0016). */
export type SemanticOpKind =
  | "swap" | "compare" | "read" | "write" | "push" | "pop" | "enqueue" | "dequeue"
  | "insert" | "delete" | "link" | "unlink" | "visit" | "relax" | "cell_update";

/** Structure kinds recognised by the v1 engine (ADR-0016). */
export type SemanticStructureKind =
  | "array" | "string" | "matrix" | "map" | "set" | "linked_list" | "stack" | "queue"
  | "tree" | "heap" | "graph" | "call_tree";

/** Numeric version comparison (spec §11). Never compare versions as strings. */
export function compareVersion(a: string, b: string): number {
  const [am, an] = a.split(".").map(Number);
  const [bm, bn] = b.split(".").map(Number);
  return am !== bm ? am - bm : an - bn;
}
