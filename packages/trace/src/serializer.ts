/**
 * Parse / stringify / validate TraceDocument JSON.
 * Accepts Trace IR v0.1, v0.2 and v0.3.
 */

import {
  TRACE_EVENT_TYPES,
  minVersionForEvent,
  type TraceEvent,
  type TraceEventType,
  type TraceErrorKind,
  type TraceOutcomeStatus,
  type TraceSourceSpan,
} from "./events";
import {
  TRACE_VERSIONS,
  type TraceDocument,
  type TraceOutcome,
  type TraceVersion,
} from "./schema";

const OUTCOME_STATUSES: readonly TraceOutcomeStatus[] = [
  "success",
  "syntax_error",
  "compile_error",
  "runtime_error",
  "timeout",
  "memory_limit",
  "recursion_limit",
  "cancelled",
];

const ERROR_KINDS: readonly TraceErrorKind[] = [
  "syntax_error",
  "compile_error",
  "runtime_error",
  "timeout",
  "memory_limit",
  "recursion_limit",
  "cancelled",
];

export class TraceValidationError extends Error {
  constructor(
    message: string,
    public readonly path: string = "",
  ) {
    super(path ? `${path}: ${message}` : message);
    this.name = "TraceValidationError";
  }
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

const STRUCTURE_KEYS = [
  "array",
  "list",
  "stack",
  "queue",
  "map",
  "tree",
  "heap",
  "graph",
  "trie",
  "table",
  "output",
] as const;

/**
 * Validate an optional `event.source` span.
 *
 * The type has existed since v0.2 but was never checked, so no producer could
 * rely on it being well-formed. Validating it is a prerequisite for column-
 * accurate source mapping from AST-based instrumentation.
 */
function assertSourceSpan(raw: unknown, path: string): void {
  if (!isObject(raw)) {
    throw new TraceValidationError(
      "optional source must be an object { path?, line?, column?, endLine?, endColumn? }",
      path,
    );
  }
  if (raw.path !== undefined && typeof raw.path !== "string") {
    throw new TraceValidationError("source.path must be a string", `${path}.path`);
  }
  for (const key of ["line", "column", "endLine", "endColumn"] as const) {
    const v = raw[key];
    if (v === undefined) continue;
    if (typeof v !== "number" || !Number.isInteger(v) || v < 0) {
      throw new TraceValidationError(
        `source.${key} must be a non-negative integer`,
        `${path}.${key}`,
      );
    }
  }
  const { line, endLine, column, endColumn } = raw as Record<string, number | undefined>;
  if (line !== undefined && endLine !== undefined && endLine < line) {
    throw new TraceValidationError(
      "source.endLine must not precede source.line",
      `${path}.endLine`,
    );
  }
  if (
    line !== undefined &&
    endLine === line &&
    column !== undefined &&
    endColumn !== undefined &&
    endColumn < column
  ) {
    throw new TraceValidationError(
      "source.endColumn must not precede source.column on the same line",
      `${path}.endColumn`,
    );
  }
}

function assertEvent(raw: unknown, path: string, version: TraceVersion): TraceEvent {
  if (!isObject(raw)) {
    throw new TraceValidationError(
      "event must be an object — each events[] item needs type, timestamp, and data",
      path,
    );
  }
  const type = raw.type;
  if (typeof type !== "string" || !TRACE_EVENT_TYPES.includes(type as TraceEventType)) {
    throw new TraceValidationError(
      `type must be one of: ${TRACE_EVENT_TYPES.join(", ")}`,
      `${path}.type`,
    );
  }
  // A document must declare a version high enough to express its own contents.
  // Without this a v0.3 producer could ship control-flow events under
  // version "0.2", and an older reader would drop them without any signal.
  const required = minVersionForEvent(type as TraceEventType);
  if (required > version) {
    throw new TraceValidationError(
      `event type "${type}" was introduced in Trace IR v${required} but the document declares version ${version} — raise the document version`,
      `${path}.type`,
    );
  }
  if (typeof raw.timestamp !== "number" || !Number.isFinite(raw.timestamp)) {
    throw new TraceValidationError(
      "timestamp must be a finite number (emitter clock)",
      `${path}.timestamp`,
    );
  }
  if (raw.line !== undefined && typeof raw.line !== "number") {
    throw new TraceValidationError("optional line must be a number (1-based)", `${path}.line`);
  }
  if (raw.description !== undefined && typeof raw.description !== "string") {
    throw new TraceValidationError("optional description must be a string", `${path}.description`);
  }
  if (raw.source !== undefined) {
    assertSourceSpan(raw.source, `${path}.source`);
  }
  if (!isObject(raw.data)) {
    throw new TraceValidationError("data must be an object", `${path}.data`);
  }

  const data = raw.data;
  switch (type as TraceEventType) {
    case "assign":
      if (typeof data.name !== "string") {
        throw new TraceValidationError(
          'assign requires data.name (string)',
          `${path}.data.name`,
        );
      }
      if (!("value" in data)) {
        throw new TraceValidationError("assign requires data.value", `${path}.data.value`);
      }
      break;
    case "write":
      if (typeof data.i !== "number" || !("value" in data)) {
        throw new TraceValidationError(
          "write requires numeric data.i and data.value",
          `${path}.data`,
        );
      }
      break;
    case "compare":
    case "swap":
      if (typeof data.i !== "number" || typeof data.j !== "number") {
        throw new TraceValidationError(
          `${type} requires numeric data.i and data.j`,
          `${path}.data`,
        );
      }
      break;
    case "call":
    case "return":
      if (typeof data.frame !== "string") {
        throw new TraceValidationError(
          `${type} requires data.frame (string)`,
          `${path}.data.frame`,
        );
      }
      break;
    case "line":
      if (typeof data.line !== "number") {
        throw new TraceValidationError(
          "line event requires data.line",
          `${path}.data.line`,
        );
      }
      break;
    case "highlight":
      break;
    case "node":
      if (typeof data.id !== "string" || typeof data.op !== "string") {
        throw new TraceValidationError(
          "node requires data.op and data.id",
          `${path}.data`,
        );
      }
      break;
    case "edge":
      if (
        typeof data.id !== "string" ||
        typeof data.op !== "string" ||
        typeof data.from !== "string" ||
        typeof data.to !== "string"
      ) {
        throw new TraceValidationError(
          "edge requires data.op, data.id, data.from, data.to",
          `${path}.data`,
        );
      }
      break;
    case "link":
      if (typeof data.name !== "string") {
        throw new TraceValidationError("link requires data.name", `${path}.data.name`);
      }
      break;
    case "focus":
      break;
    case "struct":
      if (typeof data.name !== "string" || !("value" in data)) {
        throw new TraceValidationError(
          "struct requires data.name and data.value",
          `${path}.data`,
        );
      }
      break;

    /* ------------------------------------------------------------- v0.3 --- */
    case "program.start":
    case "program.end":
      break;
    case "branch":
      if (typeof data.taken !== "boolean") {
        throw new TraceValidationError(
          "branch requires data.taken (boolean) — the observed outcome, never an assumed one",
          `${path}.data.taken`,
        );
      }
      break;
    case "loop.enter":
    case "loop.exit":
      if (typeof data.id !== "string" || !data.id) {
        throw new TraceValidationError(
          `${type} requires data.id (string) identifying the syntactic loop`,
          `${path}.data.id`,
        );
      }
      break;
    case "loop.iteration":
      if (typeof data.id !== "string" || !data.id) {
        throw new TraceValidationError(
          "loop.iteration requires data.id (string)",
          `${path}.data.id`,
        );
      }
      if (typeof data.n !== "number" || !Number.isInteger(data.n) || data.n < 0) {
        throw new TraceValidationError(
          "loop.iteration requires data.n (non-negative integer, 0-based)",
          `${path}.data.n`,
        );
      }
      break;
    case "break":
    case "continue":
      if (data.loopId !== undefined && typeof data.loopId !== "string") {
        throw new TraceValidationError(
          `${type} data.loopId must be a string when present`,
          `${path}.data.loopId`,
        );
      }
      break;
    case "scope.enter":
    case "scope.exit":
      if (typeof data.id !== "string" || !data.id) {
        throw new TraceValidationError(
          `${type} requires data.id (string) identifying the scope instance`,
          `${path}.data.id`,
        );
      }
      break;
    case "variable.read":
    case "variable.delete":
      if (typeof data.name !== "string" || !data.name) {
        throw new TraceValidationError(
          `${type} requires data.name (string)`,
          `${path}.data.name`,
        );
      }
      break;
    case "index.read":
      if (typeof data.i !== "number") {
        throw new TraceValidationError("index.read requires numeric data.i", `${path}.data.i`);
      }
      break;
    case "semantic":
      if (typeof data.op !== "string" || !data.op) {
        throw new TraceValidationError(
          "semantic requires data.op (non-empty string label)",
          `${path}.data.op`,
        );
      }
      if (data.targets !== undefined && !Array.isArray(data.targets)) {
        throw new TraceValidationError(
          "semantic data.targets must be an array of indices or ids",
          `${path}.data.targets`,
        );
      }
      break;
    case "error":
      if (typeof data.kind !== "string" || !ERROR_KINDS.includes(data.kind as TraceErrorKind)) {
        throw new TraceValidationError(
          `error requires data.kind — one of: ${ERROR_KINDS.join(", ")}`,
          `${path}.data.kind`,
        );
      }
      if (typeof data.message !== "string") {
        throw new TraceValidationError(
          "error requires data.message (string)",
          `${path}.data.message`,
        );
      }
      break;
  }

  return raw as unknown as TraceEvent;
}

/** Validate the optional v0.3 `outcome` envelope. */
function assertOutcome(raw: unknown, path: string): TraceOutcome {
  if (!isObject(raw)) {
    throw new TraceValidationError("outcome must be an object", path);
  }
  const status = raw.status;
  if (typeof status !== "string" || !OUTCOME_STATUSES.includes(status as TraceOutcomeStatus)) {
    throw new TraceValidationError(
      `outcome.status must be one of: ${OUTCOME_STATUSES.join(", ")}`,
      `${path}.status`,
    );
  }
  const outcome: TraceOutcome = { status: status as TraceOutcomeStatus };

  if (raw.durationMs !== undefined) {
    if (typeof raw.durationMs !== "number" || !Number.isFinite(raw.durationMs) || raw.durationMs < 0) {
      throw new TraceValidationError(
        "outcome.durationMs must be a non-negative finite number",
        `${path}.durationMs`,
      );
    }
    outcome.durationMs = raw.durationMs;
  }

  if (raw.error !== undefined) {
    const err = raw.error;
    if (!isObject(err)) {
      throw new TraceValidationError("outcome.error must be an object", `${path}.error`);
    }
    if (typeof err.kind !== "string" || !ERROR_KINDS.includes(err.kind as TraceErrorKind)) {
      throw new TraceValidationError(
        `outcome.error.kind must be one of: ${ERROR_KINDS.join(", ")}`,
        `${path}.error.kind`,
      );
    }
    if (typeof err.message !== "string") {
      throw new TraceValidationError(
        "outcome.error.message must be a string",
        `${path}.error.message`,
      );
    }
    if (err.source !== undefined) assertSourceSpan(err.source, `${path}.error.source`);
    if (
      err.atEvent !== undefined &&
      (typeof err.atEvent !== "number" || !Number.isInteger(err.atEvent) || err.atEvent < 0)
    ) {
      throw new TraceValidationError(
        "outcome.error.atEvent must be a non-negative integer index into events[]",
        `${path}.error.atEvent`,
      );
    }
    outcome.error = {
      kind: err.kind as TraceErrorKind,
      message: err.message,
      name: typeof err.name === "string" ? err.name : undefined,
      source: err.source as TraceSourceSpan | undefined,
      atEvent: err.atEvent as number | undefined,
    };
  }

  if (outcome.status !== "success" && !outcome.error) {
    throw new TraceValidationError(
      `outcome.status "${outcome.status}" requires outcome.error describing the failure`,
      `${path}.error`,
    );
  }

  return outcome;
}

function hasBootstrap(initial: Record<string, unknown>, version: TraceVersion): boolean {
  if (version === "0.1") {
    return Array.isArray(initial.array);
  }
  // v0.3 relaxation: a program may legitimately touch no visualizable
  // structure at all (`x = 10; if x > 5: x += 2`). Requiring a structure key
  // would force such traces to fabricate an empty array they never had, so
  // v0.3 requires only that `initial` be present.
  if (version === "0.3") return true;
  return STRUCTURE_KEYS.some((k) => initial[k] !== undefined);
}

/**
 * Validate an unknown JSON value as a TraceDocument.
 * Throws TraceValidationError on failure.
 */
export function validateTrace(raw: unknown): TraceDocument {
  if (!isObject(raw)) {
    throw new TraceValidationError(
      "trace must be a JSON object with version, language, algorithm, metadata, and events",
    );
  }
  const version = raw.version;
  if (typeof version !== "string" || !(TRACE_VERSIONS as readonly string[]).includes(version)) {
    throw new TraceValidationError(
      `version must be one of ${TRACE_VERSIONS.join(", ")} (got ${JSON.stringify(version)}) — see docs/TRACE_IR.md`,
      "version",
    );
  }
  const ver = version as TraceVersion;
  if (typeof raw.language !== "string" || !raw.language) {
    throw new TraceValidationError(
      "language must be a non-empty string (metadata only; renderers ignore it)",
      "language",
    );
  }
  if (typeof raw.algorithm !== "string" || !raw.algorithm) {
    throw new TraceValidationError(
      'algorithm must be a non-empty string id, e.g. "bubble_sort"',
      "algorithm",
    );
  }
  if (!Array.isArray(raw.events)) {
    throw new TraceValidationError("events must be an array of Trace events", "events");
  }

  const events = raw.events.map((e, i) => assertEvent(e, `events[${i}]`, ver));

  const meta = isObject(raw.metadata) ? raw.metadata : undefined;
  const initial = meta && isObject(meta.initial) ? meta.initial : undefined;
  if (!initial || !hasBootstrap(initial, ver)) {
    throw new TraceValidationError(
      ver === "0.1"
        ? "v0.1 requires metadata.initial.array — see docs/TRACE.md"
        : ver === "0.2"
          ? "v0.2 requires metadata.initial with at least one structure key (array|list|stack|queue|map|tree|heap|graph|trie|table) — see docs/TRACE_IR.md"
          : "v0.3 requires metadata.initial to be an object (it may be empty) — see docs/TRACE_IR.md",
      "metadata.initial",
    );
  }

  const doc: TraceDocument = {
    version: ver,
    language: raw.language,
    algorithm: raw.algorithm,
    metadata: meta as TraceDocument["metadata"],
    events,
  };

  if (isObject(raw.source)) {
    const locationsRaw = raw.source.locations;
    const locations = Array.isArray(locationsRaw)
      ? locationsRaw
          .filter(isObject)
          .map((loc) => ({
            path: typeof loc.path === "string" ? loc.path : undefined,
            line: typeof loc.line === "number" ? loc.line : undefined,
            column: typeof loc.column === "number" ? loc.column : undefined,
            endLine: typeof loc.endLine === "number" ? loc.endLine : undefined,
            endColumn: typeof loc.endColumn === "number" ? loc.endColumn : undefined,
          }))
      : undefined;
    doc.source = {
      path: typeof raw.source.path === "string" ? raw.source.path : undefined,
      code: typeof raw.source.code === "string" ? raw.source.code : undefined,
      locations,
    };
  }
  if (isObject(raw.runtime)) {
    doc.runtime = {
      name: typeof raw.runtime.name === "string" ? raw.runtime.name : undefined,
      version: typeof raw.runtime.version === "string" ? raw.runtime.version : undefined,
    };
  }
  if (raw.outcome !== undefined) {
    if (ver !== "0.3") {
      throw new TraceValidationError(
        `outcome was introduced in Trace IR v0.3 but the document declares version ${ver}`,
        "outcome",
      );
    }
    doc.outcome = assertOutcome(raw.outcome, "outcome");
  }

  return doc;
}

/** Parse a JSON string into a validated TraceDocument. */
export function parseTrace(json: string): TraceDocument {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch (e) {
    throw new TraceValidationError(
      `invalid JSON: ${e instanceof Error ? e.message : String(e)} — expected a TraceDocument object`,
    );
  }
  return validateTrace(raw);
}

/** Serialize a TraceDocument to pretty JSON. */
export function serializeTrace(doc: TraceDocument, pretty = true): string {
  return pretty ? JSON.stringify(doc, null, 2) : JSON.stringify(doc);
}
