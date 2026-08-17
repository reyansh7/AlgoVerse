import type { GraphData, LinkedListData, TreeNode } from "@/core/types/structures";

/** Trace IR tree: flat `{ root, nodes[] }` with left/right id refs. */
export interface TraceTreeShape {
  root?: string | null;
  nodes?: Array<{
    id: string;
    value?: number | string;
    left?: string | null;
    right?: string | null;
    children?: string[];
  }>;
}

/** Trace IR graph: nodes use `value`; edges may use `label` as weight text. */
export interface TraceGraphShape {
  nodes?: Array<{
    id: string;
    value?: number | string;
    label?: number | string;
    x?: number;
    y?: number;
  }>;
  edges?: Array<{
    id: string;
    from: string;
    to: string;
    label?: string | number;
    weight?: number;
    directed?: boolean;
  }>;
  directed?: boolean;
}

/**
 * Convert Trace flat tree → nested Learn TreeNode for TreeRenderer.
 * Already-nested trees (left/right as objects) pass through.
 */
export function adaptTraceTree(raw: unknown): TreeNode | null {
  if (raw == null) return null;
  if (typeof raw !== "object") return null;

  // Nested Learn shape already.
  if (
    "id" in raw &&
    "value" in raw &&
    !("nodes" in raw) &&
    !("root" in raw)
  ) {
    return raw as TreeNode;
  }

  const shape = raw as TraceTreeShape;
  if (!Array.isArray(shape.nodes)) return null;

  const byId = new Map<string, TreeNode>();
  for (const n of shape.nodes) {
    if (!n?.id) continue;
    byId.set(n.id, {
      id: n.id,
      value: n.value ?? n.id,
      left: null,
      right: null,
    });
  }

  for (const n of shape.nodes) {
    if (!n?.id) continue;
    const node = byId.get(n.id);
    if (!node) continue;
    if (n.left && byId.has(n.left)) node.left = byId.get(n.left)!;
    if (n.right && byId.has(n.right)) node.right = byId.get(n.right)!;
    // Ternary+ children: attach first unused child as left/right when missing.
    if (Array.isArray(n.children)) {
      for (const cid of n.children) {
        const child = byId.get(cid);
        if (!child) continue;
        if (!node.left) node.left = child;
        else if (!node.right) node.right = child;
      }
    }
  }

  const rootId = shape.root ?? shape.nodes[0]?.id ?? null;
  if (!rootId) return null;
  return byId.get(rootId) ?? null;
}

/** Trace graph → Learn GraphData (`value` → `label`, edge label → weight). */
export function adaptTraceGraph(raw: unknown): GraphData | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const shape = raw as TraceGraphShape;
  if (!Array.isArray(shape.nodes)) return undefined;

  const directed = Boolean(shape.directed);
  return {
    nodes: shape.nodes.map((n, i) => ({
      id: n.id,
      label: n.label ?? n.value ?? n.id,
      x: n.x ?? Math.cos((i / Math.max(shape.nodes!.length, 1)) * Math.PI * 2) * 120,
      y: n.y ?? Math.sin((i / Math.max(shape.nodes!.length, 1)) * Math.PI * 2) * 120,
    })),
    edges: (shape.edges ?? []).map((e) => {
      const weight =
        typeof e.weight === "number"
          ? e.weight
          : e.label !== undefined && e.label !== "" && !Number.isNaN(Number(e.label))
            ? Number(e.label)
            : undefined;
      return {
        id: e.id,
        from: e.from,
        to: e.to,
        weight,
        directed: e.directed ?? directed,
      };
    }),
  };
}

/** Trace list `{ head, nodes }` → LinkedListData (ids + next refs). */
export function adaptTraceList(raw: unknown): LinkedListData | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const shape = raw as {
    head?: string | null;
    nodes?: Array<{
      id: string;
      value?: number | string;
      next?: string | null;
    }>;
  };
  if (!Array.isArray(shape.nodes)) return undefined;
  return {
    head: shape.head ?? shape.nodes[0]?.id ?? null,
    nodes: shape.nodes.map((n) => ({
      id: n.id,
      value: n.value ?? n.id,
      next: n.next ?? null,
    })),
  };
}
