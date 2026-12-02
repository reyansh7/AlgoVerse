/**
 * TypeScript Trace recorder — mirrors the Python SDK surface.
 *
 * Pass `metadata: { initial: { array: [...] } }` for structure bootstrap.
 * `assign` is variables-only and never seeds structures.
 */

import { minVersionForEvent, type TraceEvent } from "./events";
import {
  TRACE_VERSION_V01,
  type TraceDocument,
  type TraceRuntime,
  type TraceSource,
  type TraceVersion,
} from "./schema";
import { serializeTrace } from "./serializer";

export class TraceRecorder {
  private events: TraceEvent[] = [];
  private t = 0;
  private readonly algorithm: string;
  private readonly language: string;
  private readonly version: TraceVersion;
  private source?: TraceSource;
  private runtime?: TraceRuntime;
  private metadata: TraceDocument["metadata"];

  constructor(opts: {
    algorithm: string;
    language?: string;
    source?: TraceSource;
    runtime?: TraceRuntime;
    /**
     * Floor for the emitted version. The recorder raises this automatically if
     * the events it recorded need a newer IR, so it can never emit a document
     * whose header understates its own contents.
     */
    version?: TraceVersion;
    metadata: TraceDocument["metadata"];
  }) {
    this.algorithm = opts.algorithm;
    this.language = opts.language ?? "typescript";
    this.source = opts.source;
    this.runtime = opts.runtime;
    this.version = opts.version ?? TRACE_VERSION_V01;
    this.metadata = opts.metadata;
  }

  private nextTs(): number {
    this.t += 1;
    return this.t;
  }

  assign(
    name: string,
    value: unknown,
    opts?: { line?: number; description?: string },
  ): this {
    this.events.push({
      type: "assign",
      timestamp: this.nextTs(),
      line: opts?.line,
      description: opts?.description,
      data: { name, value },
    });
    return this;
  }

  write(
    i: number,
    value: unknown,
    opts?: { line?: number; description?: string; phase?: string },
  ): this {
    this.events.push({
      type: "write",
      timestamp: this.nextTs(),
      line: opts?.line,
      description: opts?.description,
      data: { i, value, phase: opts?.phase },
    });
    return this;
  }

  compare(
    i: number,
    j: number,
    opts?: {
      values?: unknown[];
      line?: number;
      description?: string;
      kinds?: Record<string, string>;
      phase?: string;
    },
  ): this {
    this.events.push({
      type: "compare",
      timestamp: this.nextTs(),
      line: opts?.line,
      description: opts?.description,
      data: { i, j, values: opts?.values, kinds: opts?.kinds, phase: opts?.phase },
    });
    return this;
  }

  swap(
    i: number,
    j: number,
    opts?: { line?: number; description?: string; phase?: string },
  ): this {
    this.events.push({
      type: "swap",
      timestamp: this.nextTs(),
      line: opts?.line,
      description: opts?.description,
      data: { i, j, phase: opts?.phase },
    });
    return this;
  }

  call(
    frame: string,
    opts?: {
      args?: Record<string, unknown>;
      line?: number;
      description?: string;
      phase?: string;
    },
  ): this {
    this.events.push({
      type: "call",
      timestamp: this.nextTs(),
      line: opts?.line,
      description: opts?.description,
      data: { frame, args: opts?.args, phase: opts?.phase },
    });
    return this;
  }

  return(
    frame: string,
    opts?: { value?: unknown; line?: number; description?: string; phase?: string },
  ): this {
    this.events.push({
      type: "return",
      timestamp: this.nextTs(),
      line: opts?.line,
      description: opts?.description,
      data: { frame, value: opts?.value, phase: opts?.phase },
    });
    return this;
  }

  line(line: number, opts?: { description?: string }): this {
    this.events.push({
      type: "line",
      timestamp: this.nextTs(),
      line,
      description: opts?.description,
      data: { line },
    });
    return this;
  }

  highlight(opts: {
    indices?: number[];
    kinds?: Record<string, string>;
    sorted?: number[];
    clear?: boolean;
    nodes?: string[];
    edges?: string[];
    line?: number;
    description?: string;
    phase?: string;
  }): this {
    this.events.push({
      type: "highlight",
      timestamp: this.nextTs(),
      line: opts.line,
      description: opts.description,
      data: {
        indices: opts.indices,
        kinds: opts.kinds,
        sorted: opts.sorted,
        clear: opts.clear,
        nodes: opts.nodes,
        edges: opts.edges,
        phase: opts.phase,
      },
    });
    return this;
  }

  node(opts: {
    op: "create" | "update" | "delete";
    id: string;
    structure?: string;
    value?: unknown;
    parent?: string | null;
    line?: number;
    description?: string;
    phase?: string;
  }): this {
    this.events.push({
      type: "node",
      timestamp: this.nextTs(),
      line: opts.line,
      description: opts.description,
      data: {
        op: opts.op,
        id: opts.id,
        structure: opts.structure,
        value: opts.value,
        parent: opts.parent,
        phase: opts.phase,
      },
    });
    return this;
  }

  edge(opts: {
    op: "create" | "update" | "delete";
    id: string;
    from: string;
    to: string;
    structure?: string;
    label?: string;
    line?: number;
    description?: string;
    phase?: string;
  }): this {
    this.events.push({
      type: "edge",
      timestamp: this.nextTs(),
      line: opts.line,
      description: opts.description,
      data: {
        op: opts.op,
        id: opts.id,
        from: opts.from,
        to: opts.to,
        structure: opts.structure,
        label: opts.label,
        phase: opts.phase,
      },
    });
    return this;
  }

  link(opts: {
    name: string;
    from?: string | null;
    to?: string | null;
    line?: number;
    description?: string;
    phase?: string;
  }): this {
    this.events.push({
      type: "link",
      timestamp: this.nextTs(),
      line: opts.line,
      description: opts.description,
      data: {
        name: opts.name,
        from: opts.from,
        to: opts.to,
        phase: opts.phase,
      },
    });
    return this;
  }

  focus(opts: {
    entity?: string;
    structure?: string;
    index?: number;
    line?: number;
    description?: string;
    phase?: string;
  }): this {
    this.events.push({
      type: "focus",
      timestamp: this.nextTs(),
      line: opts.line,
      description: opts.description,
      data: {
        entity: opts.entity,
        structure: opts.structure,
        index: opts.index,
        phase: opts.phase,
      },
    });
    return this;
  }

  struct(
    name: string,
    value: unknown,
    opts?: { line?: number; description?: string; phase?: string },
  ): this {
    this.events.push({
      type: "struct",
      timestamp: this.nextTs(),
      line: opts?.line,
      description: opts?.description,
      data: { name, value, phase: opts?.phase },
    });
    return this;
  }

  /**
   * The declared floor, raised to whatever the recorded events actually need.
   *
   * Emitting e.g. a `struct` event under a v0.1 header would make older
   * readers drop it with no signal, so the header follows the payload.
   */
  private effectiveVersion(): TraceVersion {
    let v: TraceVersion = this.version;
    for (const e of this.events) {
      const need = minVersionForEvent(e.type);
      if (need > v) v = need;
    }
    return v;
  }

  toDocument(): TraceDocument {
    return {
      version: this.effectiveVersion(),
      language: this.language,
      algorithm: this.algorithm,
      source: this.source,
      runtime: this.runtime,
      metadata: this.metadata,
      events: [...this.events],
    };
  }

  toJSON(pretty = true): string {
    return serializeTrace(this.toDocument(), pretty);
  }

  getEvents(): TraceEvent[] {
    return [...this.events];
  }
}
