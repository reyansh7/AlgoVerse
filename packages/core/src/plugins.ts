/**
 * Public authoring API + plugin registry.
 * Algorithms stay framework-free: execute() records events, never paints.
 */

import { ConfigurationError } from "./errors";

export interface AlgorithmContext {
  /** Emit a human description for the current step. */
  describe(text: string): void;
}

export interface DefinedAlgorithm<TInput = unknown, TOutput = unknown> {
  id: string;
  name: string;
  category: string;
  inputSchema?: unknown;
  execute: (ctx: AlgorithmContext, input: TInput) => TOutput;
}

export type VisualizerFn = (...args: unknown[]) => unknown;
export type ThemeTokens = Record<string, string>;
export type RendererPlugin = {
  id: string;
  mount: (el: unknown) => void;
  update?: (el: unknown, scene: unknown) => void;
  dispose?: (el: unknown) => void;
};

const algorithms = new Map<string, DefinedAlgorithm>();
const visualizers = new Map<string, VisualizerFn>();
const themes = new Map<string, ThemeTokens>();
const renderers = new Map<string, RendererPlugin>();

export function defineAlgorithm<TInput, TOutput>(
  spec: DefinedAlgorithm<TInput, TOutput>,
): DefinedAlgorithm<TInput, TOutput> {
  if (!spec.id) throw new ConfigurationError("defineAlgorithm requires id");
  registerAlgorithm(spec as DefinedAlgorithm);
  return spec;
}

export function registerAlgorithm(spec: DefinedAlgorithm): void {
  algorithms.set(spec.id, spec);
}

export function registerVisualizer(id: string, fn: VisualizerFn): void {
  visualizers.set(id, fn);
}

export function registerTheme(id: string, tokens: ThemeTokens): void {
  themes.set(id, tokens);
}

export function registerRenderer(plugin: RendererPlugin): void {
  renderers.set(plugin.id, plugin);
}

export function getAlgorithm(id: string): DefinedAlgorithm | undefined {
  return algorithms.get(id);
}

export function getTheme(id: string): ThemeTokens | undefined {
  return themes.get(id);
}

export function getRenderer(id: string): RendererPlugin | undefined {
  return renderers.get(id);
}

export function listAlgorithms(): DefinedAlgorithm[] {
  return [...algorithms.values()];
}
