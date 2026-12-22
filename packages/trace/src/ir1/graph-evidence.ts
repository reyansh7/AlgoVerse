/**
 * Whether a program uses the rows of a list as neighbour lists. Rows of small
 * numbers prove nothing: queries, buckets and triangles look the same. What
 * makes them edges is that a value taken from a row, or put into one, is then
 * used as a node id.
 */
const INDEX = String.raw`\[(?:[^\[\]]|\[[^\[\]]*\])+\]`;
const ID = String.raw`[A-Za-z_]\w*(?:(?:\.|->)[A-Za-z_]\w*|\[\d\])*`;
/** A member of a record that names its far end: `e.first`, `e[0]`, `e.to`. */
const END = String.raw`(?:\.(?:first|to|node)\b|\[0\])`;
const PUSH = "append|add|push|push_back|emplace_back|emplace|offer|appendleft|addLast|addFirst";
const TAKE = "pop|popleft|poll|remove|removeFirst|removeLast|front|top|pop_front|pop_back";

const literal = (text: string) => text.replace(/[.[\]()*+?^$\\|{}]/g, "\\$&");
/** Whether the work list `name` is later taken from. */
const takenFrom = (name: string, text: string) => new RegExp(String.raw`(?<![\w$])${name}\s*(?:\.|->)\s*(?:${TAKE})\b`).test(text);

/** One row of any of the lists: `adj[u]`, `self.adj[u]`, `graph.get(u)`, `graph.getOrDefault(u, none)`. */
function row(names: string): string {
  return String.raw`(?<![\w$])(?:${names})\s*(?:${INDEX}|(?:\.|->)\s*(?:get|at|getOrDefault)\s*\((?:[^()]|\([^()]*\))*\))`;
}

/** Names a row's values are read into, or written from. */
function exchanged(names: Set<string>, lines: string[]): Set<string> {
  const found = new Set<string>();
  const rows = new Set<string>(); // aliases of one row
  const listed = [...names].join("|");
  for (const line of lines) {
    const alias = new RegExp(String.raw`([A-Za-z_]\w*)\s*=\s*&?\s*${row(listed)}\s*;?\s*$`).exec(line);
    if (alias) rows.add(alias[1]);
  }
  const source = rows.size ? `(?:${row(listed)}|(?<![\\w$.])(?:${[...rows].join("|")})(?![\\w$]))` : row(listed);
  const patterns = [
    // for v in adj[u] / for v, w in sorted(adj[u])
    String.raw`\bfor\s+\(?\s*([A-Za-z_]\w*)\b[^:=]*?\bin\s+(?:(?:sorted|reversed|list)\s*\(\s*)?${source}`,
    // for (auto [v, w] : adj[u]) / for (int[] e : graph.get(u))
    String.raw`\bfor\s*\([^;:]*?(?:\[\s*([A-Za-z_]\w*)[^\]]*\]|\b([A-Za-z_]\w*))\s*:\s*${source}`,
    // v = adj[u][i]
    String.raw`\b([A-Za-z_]\w*)\s*=\s*${source}\s*(?:${INDEX}|(?:\.|->)\s*(?:get|at)\s*\([^()]*\))`,
    // adj[a].append(b) / adj[a].push_back({b, w}) / graph.get(a).add(new int[]{b, w})
    String.raw`${row(listed)}\s*(?:\.|->)\s*(?:append|add|push|push_back|emplace_back|emplace)\s*\(\s*(?:new\s+[\w\[\]<>]+\s*)?[\(\[\{]?\s*(${ID})`,
  ].map((p) => new RegExp(p, "g"));
  for (const line of lines) {
    for (const pattern of patterns) {
      for (const m of line.matchAll(pattern)) {
        const name = m.slice(1).find(Boolean);
        if (name) found.add(name);
      }
    }
  }
  return found;
}

/** Whether `value` is used as a node id anywhere in `text`. `own` are the program's functions. */
function usedAsId(value: string, text: string, own: string): boolean {
  const v = `${literal(value)}${END}?`;
  const uses = [
    String.raw`[\w\])]\s*\[\s*${v}\s*\]`, // seen[v]
    String.raw`(?:\.|->)\s*(?:get|at|getOrDefault|contains|containsKey|count|find)\s*\(\s*${v}\s*[),]`, // seen.contains(v)
    String.raw`(?<![\w.])${v}\s+(?:not\s+)?in\s+[A-Za-z_]`, // v not in seen
    ...(own ? [String.raw`(?<![\w$])(?:${own})\s*\((?:[^()]*,)?\s*${v}\s*[,)]`] : []), // dfs(v)
  ];
  // A loop header's `for v in` is where the value comes from, not a use of it.
  if (uses.some((u) => new RegExp(u).test(text.replace(/\bfor\s+[\w, ()]+\s+in\b/g, "for")))) return true;
  // Put on a work list that is later taken from: the value is visited.
  const pushed = new RegExp(String.raw`([A-Za-z_]\w*)\s*(?:\.|->)\s*(?:${PUSH})\s*\(\s*${v}\s*\)`, "g");
  return [...text.matchAll(pushed)].some((m) => takenFrom(m[1], text));
}

const ownCalls = (calls: Set<string>) => [...calls].filter((c) => /^[A-Za-z_]\w*$/.test(c)).join("|");

/**
 * Whether `lines` (the executed source) use a value exchanged with a row of the
 * lists called `names` as a node id. `calls` are the program's own functions.
 */
export function rowsAreNeighbours(names: Set<string>, lines: string[], calls: Set<string>): boolean {
  if (!names.size) return false;
  const text = lines.join("\n");
  const listed = [...names].join("|");
  // A whole row put on a work list that is taken from: stack.extend(adj[u]).
  const spread = new RegExp(String.raw`([A-Za-z_]\w*)\s*(?:\.|->)\s*(?:extend|addAll)\s*\(\s*${row(listed)}`, "g");
  if ([...text.matchAll(spread)].some((m) => takenFrom(m[1], text))) return true;
  // for a, b in edges: adj[a].append(b) — the row's index and its value are the two ends of one record.
  const built = new RegExp(String.raw`${row(listed)}\s*(?:\.|->)\s*(?:${PUSH})\s*\(\s*[\(\[\{]?\s*([A-Za-z_]\w*)`);
  for (const line of lines) {
    const m = built.exec(line);
    const index = m && /\[\s*([A-Za-z_]\w*)\s*\]\s*(?:\.|->)/.exec(m[0]);
    if (!m || !index) continue;
    const pair = String.raw`(?<![\w$])${index[1]}\s*,\s*${m[1]}(?![\w$])|(?<![\w$])${m[1]}\s*,\s*${index[1]}(?![\w$])`;
    if (new RegExp(String.raw`\bfor\b[^:\n]*?(?:${pair})|(?:${pair})[\w\s,]*=(?!=)`).test(text)) return true;
  }
  const values = exchanged(names, lines);
  for (const value of [...values]) {
    const alias = new RegExp(String.raw`(?<![\w$.\]])([A-Za-z_]\w*)\s*=\s*${literal(value)}${END}?(?![\w\[.(])`, "g");
    for (const m of text.matchAll(alias)) values.add(m[1]);
  }
  const own = ownCalls(calls);
  return [...values].some((value) => usedAsId(value, text, own));
}

/**
 * Whether a row of the lists called `names` is read at a value taken from a work
 * list (`u = q.pop()` … `adj[u]`). Rows that stay empty exchange no values, so
 * this is all that can tie them to a traversal.
 */
export function rowsAreWalked(names: Set<string>, lines: string[]): boolean {
  if (!names.size) return false;
  const text = lines.join("\n");
  const listed = [...names].join("|");
  const at = new RegExp(String.raw`(?<![\w$])(?:${listed})\s*(?:\[\s*([A-Za-z_]\w*)\s*\]|(?:\.|->)\s*(?:get|at)\s*\(\s*([A-Za-z_]\w*)\s*\))`, "g");
  return [...text.matchAll(at)].some((m) => {
    const index = m[1] ?? m[2];
    return new RegExp(String.raw`(?<![\w$.])${index}(?![\w$])[^=\n;]*=(?!=)[^\n;]*(?:(?:\.|->)\s*(?:${TAKE})\b|\bheappop\b)`).test(text);
  });
}

/**
 * Whether a list of records is read as edges: the two leading fields of a record
 * meet in one table, or both go to the program's own functions.
 */
export function recordsAreEdges(names: Set<string>, lines: string[], calls: Set<string>): boolean {
  if (!names.size) return false;
  const text = lines.join("\n");
  const listed = [...names].join("|");
  const source = String.raw`(?:enumerate\s*\(\s*)?(?<![\w$])(?:${listed})(?![\w$])`;
  const first = new Set<string>(), second = new Set<string>();
  const record = (name: string) => {
    for (const m of ["[0]", ".first"]) first.add(name + m);
    for (const m of ["[1]", ".second"]) second.add(name + m);
  };
  const two = (a: string, b: string) => { first.add(a); second.add(b); };
  for (const m of text.matchAll(new RegExp(String.raw`\bfor\s*\(?[^\n:]*?\[\s*(\w+)\s*,\s*(\w+)[\w\s,]*\]\s*:\s*${source}`, "g"))) two(m[1], m[2]);
  for (const m of text.matchAll(new RegExp(String.raw`\bfor\s+\(?\s*(\w+)\s*,\s*(\w+)[\w\s,]*\)?\s+in\s+${source}`, "g"))) two(m[1], m[2]);
  for (const m of text.matchAll(new RegExp(String.raw`(?<![\w$])(\w+)\s*,\s*(\w+)(?:\s*,\s*\w+)*\s*=\s*${source}\s*\[`, "g"))) two(m[1], m[2]);
  for (const m of text.matchAll(new RegExp(String.raw`\bfor\s*\([^\n;:]*?\b(\w+)\s*:\s*${source}|\bfor\s+(\w+)\s+in\s+${source}|(?<![\w$])(\w+)\s*=\s*${source}\s*\[[^\]]*\](?!\s*\[)`, "g"))) record(m[1] ?? m[2] ?? m[3]);
  for (const side of [first, second]) {
    for (const value of [...side]) {
      for (const m of text.matchAll(new RegExp(String.raw`(?<![\w$.\]])([A-Za-z_]\w*)\s*=\s*${literal(value)}(?![\w\[.(])`, "g"))) side.add(m[1]);
    }
  }
  const own = ownCalls(calls);
  const tables = (value: string) => new Set([...text.matchAll(new RegExp(String.raw`([A-Za-z_]\w*)\s*\[\s*${literal(value)}\s*\]`, "g"))].map((m) => m[1]));
  const called = (value: string) => !!own && new RegExp(String.raw`(?<![\w$])(?:${own})\s*\((?:[^()]*,)?\s*${literal(value)}\s*[,)]`).test(text);
  for (const a of first) {
    for (const b of second) {
      const at = tables(a), bt = tables(b);
      if ([...at].some((t) => bt.has(t))) return true; // dist[u] and dist[v]
      const stored = String.raw`\[\s*${literal(a)}\s*\]\s*=\s*${literal(b)}(?![\w\[])|\[\s*${literal(b)}\s*\]\s*=\s*${literal(a)}(?![\w\[])`;
      if (new RegExp(stored).test(text)) return true; // parent[v] = u
      const linked = String.raw`\[\s*(?:${literal(a)}|${literal(b)})\s*\]\s*(?:\.|->)\s*(?:${PUSH})\s*\(`;
      if (new RegExp(linked).test(text)) return true; // adj[u].append(...)
      if (called(a) && called(b)) return true; // find(u), find(v)
    }
  }
  return false;
}
