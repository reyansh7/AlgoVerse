/**
 * Parse / stringify / validate TraceDocument JSON.
 * Accepts Trace IR v0.1 and v0.2.
 */

import { TRACE_EVENT_TYPES, type TraceEvent, type TraceEventType } from "./events";
import {
  TRACE_VERSIONS,
  type TraceDocument,
  type TraceVersion,
} from "./schema";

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

function assertEvent(raw: unknown, path: string): TraceEvent {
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
  }

  return raw as unknown as TraceEvent;
}

function hasBootstrap(initial: Record<string, unknown>, version: TraceVersion): boolean {
  if (version === "0.1") {
    return Array.isArray(initial.array);
  }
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

  const events = raw.events.map((e, i) => assertEvent(e, `events[${i}]`));

  const meta = isObject(raw.metadata) ? raw.metadata : undefined;
  const initial = meta && isObject(meta.initial) ? meta.initial : undefined;
  if (!initial || !hasBootstrap(initial, ver)) {
    throw new TraceValidationError(
      ver === "0.1"
        ? 'v0.1 requires metadata.initial.array — see docs/TRACE.md'
        : "v0.2 requires metadata.initial with at least one structure key (array|list|stack|queue|map|tree|heap|graph|trie|table) — see docs/TRACE_IR.md",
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
