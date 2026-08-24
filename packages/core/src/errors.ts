/**
 * Typed error hierarchy for @algoverse/core.
 * TraceValidationError remains in @algoverse/trace and is re-exported for compatibility.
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
