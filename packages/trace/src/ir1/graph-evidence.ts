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

// A recording can be handed to anyone: its names are text, never pattern, and its source cannot make
// these searches run long. What is left out is evidence not found, so nothing is drawn on its account.
const MAX_LINE = 400, MAX_TEXT = 100_000, MAX_NAMES = 32, MAX_VALUES = 64, MAX_SIDE = 16;
/** The source these searches read: one space where there were many, within the limits above. */
function bounded(lines: string[]): string[] {
  const out: string[] = [];
  let total = 0;
  for (const raw of lines) {
    if (raw.length > 4 * MAX_LINE) continue;
    const line = raw.replace(/[^\S\n]+/g, " ").trimEnd();
    if (line.length > MAX_LINE) continue;
    if ((total += line.length + 1) > MAX_TEXT) break;
    out.push(line);
  }
  return out;
}
const some = (items: Iterable<string>, most: number) => [...new Set(items)].slice(0, most);
/** `a|b`, each name matched as written; empty when there is no name to look for. */
const oneOf = (names: Iterable<string>) => some([...names].filter((n) => n && n.length <= 100), MAX_NAMES).map(literal).join("|");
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
  const listed = oneOf(names);
  for (const line of lines) {
    const alias = new RegExp(String.raw`([A-Za-z_]\w*)\s*=\s*&?\s*${row(listed)}\s*;?\s*$`).exec(line);
    if (alias) rows.add(alias[1]);
  }
  const source = rows.size ? `(?:${row(listed)}|(?<![\\w$.])(?:${oneOf(rows)})(?![\\w$]))` : row(listed);
  const patterns = [
    // for v in adj[u] / for v, w in sorted(adj[u])
    String.raw`\bfor\s+\(?\s*([A-Za-z_]\w*)\b[^:=]*?\bin\s+(?:(?:sorted|reversed|list)\s*\(\s*)?${source}`,
    // for (auto [v, w] : adj[u]) / for (int[] e : graph.get(u))
    String.raw`\bfor\s*\([^;:]{0,120}?(?:\[\s*([A-Za-z_]\w*)(?!\w)[^\]]{0,120}\]|\b([A-Za-z_]\w*))\s*:\s*${source}`,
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

/** Whether `value` is used as a node id in `text`. `plain` is `text` without its loop headers, `own` the program's functions. */
function usedAsId(value: string, text: string, plain: string, own: Set<string>): boolean {
  const v = `${literal(value)}${END}?`;
  const uses = [
    String.raw`[\w\])]\s*\[\s*${v}\s*\]`, // seen[v]
    String.raw`(?:\.|->)\s*(?:get|at|getOrDefault|contains|containsKey|count|find)\s*\(\s*${v}\s*[),]`, // seen.contains(v)
    String.raw`(?<![\w.])${v}\s+(?:not\s+)?in\s+[A-Za-z_]`, // v not in seen
  ];
  if (uses.some((u) => new RegExp(u).test(plain)) || handsTo(v, plain, own)) return true; // dfs(v)
  // Put on a work list that is later taken from: the value is visited.
  const pushed = new RegExp(String.raw`([A-Za-z_]\w*)\s*(?:\.|->)\s*(?:${PUSH})\s*\(\s*${v}\s*\)`, "g");
  return some([...text.matchAll(pushed)].map((m) => m[1]), MAX_SIDE).some((list) => takenFrom(list, text));
}

/** Whether `text` hands `value` to one of the program's own functions. */
function handsTo(value: string, text: string, own: Set<string>): boolean {
  // Any call, then asked by name: a list of the program's functions in the pattern would have to be cut short.
  for (const m of text.matchAll(new RegExp(String.raw`(?<![\w$])([A-Za-z_]\w*)\s*\((?:[^()]*,)?\s*${value}\s*[,)]`, "g"))) if (own.has(m[1])) return true;
  return false;
}

/**
 * Whether `lines` (the executed source) use a value exchanged with a row of the
 * lists called `names` as a node id. `calls` are the program's own functions.
 */
export function rowsAreNeighbours(names: Set<string>, lines: string[], calls: Set<string>): boolean {
  const listed = oneOf(names);
  if (!listed) return false;
  lines = bounded(lines);
  const text = lines.join("\n");
  // A whole row put on a work list that is taken from: stack.extend(adj[u]).
  const spread = new RegExp(String.raw`([A-Za-z_]\w*)\s*(?:\.|->)\s*(?:extend|addAll)\s*\(\s*${row(listed)}`, "g");
  if (some([...text.matchAll(spread)].map((m) => m[1]), MAX_SIDE).some((list) => takenFrom(list, text))) return true;
  // for a, b in edges: adj[a].append(b) — the row's index and its value are the two ends of one record.
  const built = new RegExp(String.raw`${row(listed)}\s*(?:\.|->)\s*(?:${PUSH})\s*\(\s*[\(\[\{]?\s*([A-Za-z_]\w*)`);
  const tried = new Set<string>();
  for (const line of lines) {
    const m = built.exec(line);
    const index = m && /\[\s*([A-Za-z_]\w*)\s*\]\s*(?:\.|->)/.exec(m[0]);
    if (!m || !index) continue;
    const pair = String.raw`(?<![\w$])${index[1]}\s*,\s*${m[1]}(?![\w$])|(?<![\w$])${m[1]}\s*,\s*${index[1]}(?![\w$])`;
    if (tried.size >= MAX_SIDE || tried.has(pair)) continue;
    tried.add(pair);
    if (new RegExp(String.raw`\bfor\b[^:\n]{0,120}?(?:${pair})|(?:${pair})[\w ,]{0,80}=(?!=)`).test(text)) return true;
  }
  const values = exchanged(names, lines);
  for (const value of some(values, MAX_VALUES)) {
    const alias = new RegExp(String.raw`(?<![\w$.\]])([A-Za-z_]\w*)\s*=\s*${literal(value)}${END}?(?![\w\[.(])`, "g");
    for (const m of text.matchAll(alias)) values.add(m[1]);
  }
  // A loop header's `for v in` is where the value comes from, not a use of it.
  const plain = text.replace(/\bfor\s+[\w, ()]+\s+in\b/g, "for");
  return some(values, MAX_VALUES).some((value) => usedAsId(value, text, plain, calls));
}

/**
 * Whether a row of the lists called `names` is read at a value taken from a work
 * list (`u = q.pop()` … `adj[u]`). Rows that stay empty exchange no values, so
 * this is all that can tie them to a traversal.
 */
export function rowsAreWalked(names: Set<string>, lines: string[]): boolean {
  const listed = oneOf(names);
  if (!listed) return false;
  const text = bounded(lines).join("\n");
  const at = new RegExp(String.raw`(?<![\w$])(?:${listed})\s*(?:\[\s*([A-Za-z_]\w*)\s*\]|(?:\.|->)\s*(?:get|at)\s*\(\s*([A-Za-z_]\w*)\s*\))`, "g");
  return some([...text.matchAll(at)].map((m) => m[1] ?? m[2]), MAX_SIDE).some((index) => {
    return new RegExp(String.raw`(?<![\w$.])${index}(?![\w$])[^=\n;]*=(?!=)[^\n;]*(?:(?:\.|->)\s*(?:${TAKE})\b|\bheappop\b)`).test(text);
  });
}

/**
 * Whether a list of records is read as edges: the two leading fields of a record
 * meet in one table, or both go to the program's own functions.
 */
export function recordsAreEdges(names: Set<string>, lines: string[], calls: Set<string>): boolean {
  const listed = oneOf(names);
  if (!listed) return false;
  const text = bounded(lines).join("\n");
  const source = String.raw`(?:enumerate\s*\(\s*)?(?<![\w$])(?:${listed})(?![\w$])`;
  const first = new Set<string>(), second = new Set<string>();
  const record = (name: string) => {
    for (const m of ["[0]", ".first"]) first.add(name + m);
    for (const m of ["[1]", ".second"]) second.add(name + m);
  };
  const two = (a: string, b: string) => { first.add(a); second.add(b); };
  for (const m of text.matchAll(new RegExp(String.raw`\bfor\s*\(?[^\n:]{0,120}?\[\s*(\w+)\s*,\s*(\w+)(?!\w)[\w ,]{0,80}\]\s*:\s*${source}`, "g"))) two(m[1], m[2]);
  for (const m of text.matchAll(new RegExp(String.raw`\bfor\s+\(?\s*(\w+)\s*,\s*(\w+)(?!\w)[\w ,]{0,80}\)?\s+in\s+${source}`, "g"))) two(m[1], m[2]);
  for (const m of text.matchAll(new RegExp(String.raw`(?<![\w$])(\w+)\s*,\s*(\w+)(?:\s*,\s*\w+){0,8}\s*=\s*${source}\s*\[`, "g"))) two(m[1], m[2]);
  for (const m of text.matchAll(new RegExp(String.raw`\bfor\s*\([^\n;:]{0,120}?\b(\w+)\s*:\s*${source}|\bfor\s+(\w+)\s+in\s+${source}|(?<![\w$])(\w+)\s*=\s*${source}\s*\[[^\]]*\](?!\s*\[)`, "g"))) record(m[1] ?? m[2] ?? m[3]);
  for (const side of [first, second]) {
    for (const value of some(side, MAX_SIDE)) {
      for (const m of text.matchAll(new RegExp(String.raw`(?<![\w$.\]])([A-Za-z_]\w*)\s*=\s*${literal(value)}(?![\w\[.(])`, "g"))) side.add(m[1]);
    }
  }
  const firsts = some(first, MAX_SIDE), seconds = some(second, MAX_SIDE);
  const known = new Map<string, Set<string>>();
  const find = (value: string) => new Set([...text.matchAll(new RegExp(String.raw`([A-Za-z_]\w*)\s*\[\s*${literal(value)}\s*\]`, "g"))].map((m) => m[1]));
  const called = (value: string) => handsTo(literal(value), text, calls);
  const tables = (value: string) => known.get(value) ?? known.set(value, find(value)).get(value)!;
  for (const a of firsts) {
    for (const b of seconds) {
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
