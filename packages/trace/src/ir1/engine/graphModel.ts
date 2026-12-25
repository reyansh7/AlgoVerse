/**
 * One reading of a graph, shared by the API (`graphMeta`), the drawing (`layoutGraph`) and the
 * checks on both. Rows of neighbours, a matrix and an edge list are written differently but all
 * become the same thing: a set of vertices and a set of *logical* edges, each with an id, its ends,
 * how many times it was written and its weights. A drawn edge (a self-loop is three segments)
 * names the logical edge it belongs to, so "how many edges" is never a count of drawing pieces.
 *
 * What the recording cannot say is said, not guessed: whether an edge list's links point
 * anywhere, how many loops an undirected row means, whether an unused slot 0 was a vertex.
 */
import type { GraphForm } from "./layout";

export type RawEdge = [string, string, string?];

export interface LogicalEdge {
  /** Directed: `a>b`. Undirected: the two keys in sorted order, `a|b`. A loop is always `a>a`. */
  id: string;
  a: string;
  b: string;
  /** How many times the program wrote it. */
  times: number;
  weights: string[];
}

export interface GraphModel {
  keys: string[];
  labels: Map<string, string>;
  /** True only when some link is written one way and not the other. */
  directed: boolean;
  /** False when nothing in the data can say (an edge list; a graph of nothing but loops). */
  directionKnown: boolean;
  edges: LogicalEdge[];
  /** What the data does not settle, in words, for the panel and the API. */
  uncertain: string[];
}

export interface AdjacencyReading {
  keys: string[];
  labels: Map<string, string>;
  edges: RawEdge[];
  /** Vertices left out of `keys` and why (an unused slot 0). */
  omitted?: string[];
}

export function undirectedId(a: string, b: string): string {
  return a === b ? `${a}>${a}` : [a, b].sort().join("|");
}

/**
 * `known` is what the whole run shows about the graph. A graph is directed or not for the whole run:
 * rows still being filled (one end of a link written, the other not yet) must not make an undirected
 * graph look directed for a moment, nor a directed graph undirected where both ends were written.
 */
export interface KnownDirection { directed: boolean; directionKnown: boolean }

export function interpretGraph(adj: AdjacencyReading, form: GraphForm, known?: KnownDirection): GraphModel {
  // Vertex keys are program values and may contain any character: the ends are kept, never parsed back.
  const pair = (a: string, b: string) => JSON.stringify([a, b]);
  const count = new Map<string, number>();
  const weight = new Map<string, string[]>();
  const ends = new Map<string, [string, string]>();
  for (const [a, b, w] of adj.edges) {
    const k = pair(a, b);
    ends.set(k, [a, b]);
    count.set(k, (count.get(k) ?? 0) + 1);
    if (w !== undefined) weight.set(k, [...(weight.get(k) ?? []), w]);
  }
  const uncertain = [...(adj.omitted ?? [])];
  // An edge list says "u, v" once per edge; nothing in it says whether v may reach u.
  const listed = form === "records";
  const oneWay = [...ends.values()].some(([a, b]) => a !== b && !count.has(pair(b, a)));
  const loops = [...ends.values()].filter(([a, b]) => a === b);
  const links = [...ends.values()].some(([a, b]) => a !== b);
  const final = known && known.directionKnown ? known : undefined;
  const directed = !listed && (final ? final.directed : oneWay);
  const directionKnown = !listed && (final ? true : links);
  if (listed && links) uncertain.push("an edge list does not say whether its links have a direction: drawn without arrowheads");
  if (!listed && !links && loops.length) uncertain.push("only self-loops: nothing says whether the graph is directed");

  const edges: LogicalEdge[] = [];
  const seen = new Set<string>();
  for (const [k, n] of count) {
    const [a, b] = ends.get(k)!;
    if (a === b) {
      edges.push({ id: `${a}>${a}`, a, b, times: n, weights: weight.get(k) ?? [] });
      // In undirected rows a loop may be written once per loop or twice (once for each end).
      if (!directed && !listed && n > 1) uncertain.push(`vertex ${a} lists itself ${n} times: ${n} loops, or ${Math.ceil(n / 2)} if each is written from both ends`);
      continue;
    }
    if (directed) {
      edges.push({ id: `${a}>${b}`, a, b, times: n, weights: weight.get(k) ?? [] });
      continue;
    }
    const id = undirectedId(a, b);
    if (seen.has(id)) continue;
    seen.add(id);
    const back = pair(b, a);
    const other = count.get(back) ?? 0;
    // Rows write each link at both ends; a list writes it once, in whichever order.
    const times = listed ? n + other : Math.max(n, other);
    if (!listed && other && n !== other) uncertain.push(`the link ${a}|${b} is written ${n} and ${other} times in its two rows`);
    edges.push({ id, a: a < b ? a : b, b: a < b ? b : a, times, weights: [...(weight.get(k) ?? []), ...(listed ? weight.get(back) ?? [] : [])].slice(0, times) });
  }
  if (!edges.length && adj.keys.length) uncertain.push(`${adj.keys.length} vertices and no edge: nothing is written between them`);
  return { keys: adj.keys, labels: adj.labels, directed, directionKnown, edges, uncertain };
}
