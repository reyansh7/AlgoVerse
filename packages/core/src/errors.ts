/**
 * Typed error hierarchy for @algoverse/core.
 * Trace validation errors live in @algoverse/trace (TraceValidationError) —
 * they are NOT re-exported here; import them from @algoverse/trace directly.
 */

export class AlgoVerseError extends Error {
  readonly code: string;
  constructor(message: string, code = "ALGOVERSE") {
    super(message);
    this.name = "AlgoVerseError";
    this.code = code;
  }
}

export class ExecutionError extends AlgoVerseError {
  constructor(message: string) {
    super(message, "EXECUTION");
    this.name = "ExecutionError";
  }
}

export class VisualizationError extends AlgoVerseError {
  constructor(message: string) {
    super(message, "VISUALIZATION");
    this.name = "VisualizationError";
  }
}

export class AnimationError extends AlgoVerseError {
  constructor(message: string) {
    super(message, "ANIMATION");
    this.name = "AnimationError";
  }
}

export class RendererError extends AlgoVerseError {
  constructor(message: string) {
    super(message, "RENDERER");
    this.name = "RendererError";
  }
}

export class ConfigurationError extends AlgoVerseError {
  constructor(message: string) {
    super(message, "CONFIGURATION");
    this.name = "ConfigurationError";
  }
}

export class ValidationError extends AlgoVerseError {
  constructor(message: string, readonly path: string = "") {
    super(path ? `${path}: ${message}` : message, "VALIDATION");
    this.name = "ValidationError";
  }
}
