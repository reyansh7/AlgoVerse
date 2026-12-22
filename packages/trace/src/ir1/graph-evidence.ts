/**
 * Whether a program uses the rows of a list as neighbour lists, or its records
 * as edges. Rows of small numbers prove nothing: queries, buckets and triangles
 * look the same, and their values index tables and go to functions too. What
 * makes them edges is that a value taken from a row leads back to the rows, or
 * that the two ends of a record are linked to each other.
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
  return String.raw`(?<![\w$])(?:(?:self|this)\s*(?:\.|->)\s*)?(?:${names})\s*(?:${INDEX}|(?:\.|->)\s*(?:get|at|getOrDefault)\s*\((?:[^()]|\([^()]*\))*\))`;
}

/** Names a row's values are read into (`read`), or written from (`all` holds both). */
function exchanged(names: Set<string>, lines: string[]): { all: Set<string>; read: Set<string> } {
  const found = new Set<string>(), read = new Set<string>();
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
    for (const [i, pattern] of patterns.entries()) {
      for (const m of line.matchAll(pattern)) {
        const name = m.slice(1).find(Boolean);
        if (!name) continue;
        found.add(name);
        if (i < patterns.length - 1) read.add(name); // the last pattern writes into a row
      }
    }
  }
  return { all: found, read };
}

const WORD = String.raw`(?<![\w$.])`, END_WORD = String.raw`(?![\w$])`;
/** The identifiers in a list of names (`d, u`, `auto [v, w]`, `int[] cur`). */
const named = (text: string) => text.match(/[A-Za-z_]\w*/g) ?? [];

/** The names of `f`'s parameters, in order, from where it is defined; a receiver called `self` takes no argument. */
function parameters(f: string, defined: string): string[] {
  const at = new RegExp(String.raw`(?:\bdef\s+|[\w>\]&*]\s+[&*]{0,2})${f}\s*\(([^()]{0,300})\)\s*(?::|->|\{|const\b|throws\b|noexcept\b)|(?<![\w$.])${f}\s*=\s*\[[^\]\n]{0,80}\]\s*\(([^()]{0,300})\)`).exec(defined);
  const inside = at?.[1] ?? at?.[2];
  if (!inside) return [];
  const parts: string[] = [];
  let depth = 0, from = 0;
  for (let i = 0; i <= inside.length; i++) {
    if (inside[i] === "<" || inside[i] === "[") depth++;
    else if (inside[i] === ">" || inside[i] === "]") depth--;
    else if (i === inside.length || (inside[i] === "," && depth <= 0)) { parts.push(inside.slice(from, i)); from = i + 1; }
  }
  const out = parts.map((part) => {
    const plain = part.split("=")[0];
    const annotated = /^\s*\*{0,2}([A-Za-z_]\w*)\s*:(?!:)/.exec(plain); // u: int
    return annotated?.[1] ?? named(plain.replace(/\[[^\]]*\]/g, "")).at(-1) ?? "";
  });
  return out[0] === "self" || out[0] === "cls" ? out.slice(1) : out;
}

/** The calls of the program's own functions in `text`, with each one's arguments as written. */
function ownCalls(text: string, own: Set<string>): { f: string; args: string[] }[] {
  const out: { f: string; args: string[] }[] = [];
  for (const m of text.matchAll(/(?<![\w$])([A-Za-z_]\w*)\s*\(((?:[^()\n]|\([^()\n]*\)){0,200})\)/g)) {
    if (own.has(m[1])) out.push({ f: m[1], args: m[2].split(",").map((a) => a.trim()) });
  }
  return out;
}

/** The names a work list's values come out under: taken from it, or walked by a loop over it. */
function takenAs(list: string, text: string, followed: Set<string>): string[] {
  if (followed.has(list) || followed.size >= MAX_SIDE) return [];
  followed.add(list);
  const out: string[] = [];
  const taken = String.raw`([\w ,\[\]<>*&()]{1,80})=[^=\n;]{0,120}?(?:(?<![\w$])${list}\s*(?:\.|->)\s*(?:${TAKE})\b|\bheappop\s*\(\s*${list}\b)`;
  const walked = String.raw`\bfor\s+\(?([\w ,()]{1,80}?)\)?\s+in\s+(?:(?:sorted|reversed|list)\s*\(\s*)?${list}(?![\w$.\[])|\bfor\s*\(([^;:\n]{0,80}):\s*${list}(?![\w$.\[])`;
  for (const m of text.matchAll(new RegExp(`${taken}|${walked}`, "g"))) out.push(...named(m[1] ?? m[2] ?? m[3]));
  // nxt, filled here, walked as `frontier` after `frontier = nxt`
  for (const m of text.matchAll(new RegExp(String.raw`(?<![\w$.\]])([A-Za-z_]\w*)\s*=\s*${list}\s*;?\s*$`, "gm"))) out.push(...takenAs(m[1], text, followed));
  return out;
}

/** The work lists that `value` is put on. */
function putOn(value: string, text: string): string[] {
  const out: string[] = [];
  const pushes = new RegExp(String.raw`(?:([A-Za-z_]\w*)\s*(?:\.|->)\s*(?:${PUSH})\s*\(|\bheappush\s*\(\s*([A-Za-z_]\w*)\s*,)([^;\n]{0,200})`, "g");
  const inside = new RegExp(`${WORD}${literal(value)}${END_WORD}`);
  for (const m of text.matchAll(pushes)) if (inside.test(m[3])) out.push(m[1] ?? m[2]);
  return some(out, MAX_SIDE);
}

/**
 * Whether a value taken from a row of the lists called `listed` leads back to
 * those rows: it picks a row (`adj[v]`), possibly after a work list or a call,
 * or it keys a table that the rows' own indexes key (`dist[u]`, `dist[v]`).
 */
function leadsBack(values: Iterable<string>, names: Set<string>, listed: string, text: string, defined: string, own: Set<string>): boolean {
  const indexers = new Set<string>();
  const picks = new RegExp(String.raw`(?<![\w$])(?:${listed})\s*(?:\[\s*([A-Za-z_]\w*)${END}?\s*\]|(?:\.|->)\s*(?:get|at|getOrDefault|computeIfAbsent|setdefault)\s*\(\s*([A-Za-z_]\w*)${END}?\s*[),])`, "g");
  for (const m of text.matchAll(picks)) indexers.add(m[1] ?? m[2]);
  // A loop header's `for v in` is where a value comes from, not a use of it.
  const plain = text.replace(/\bfor\s+[\w, ()]+\s+in\b/g, "for");
  const tables = (value: string) => {
    const v = `${literal(value)}${END}?`;
    const out: string[] = [];
    const uses = new RegExp(String.raw`([A-Za-z_]\w*)\s*(?:\[\s*${v}\s*\]|(?:\.|->)\s*(?:get|getOrDefault|contains|containsKey|count|find|add|insert)\s*\(\s*${v}\s*[),])|(?<![\w$.])${v}\s+(?:not\s+)?in\s+([A-Za-z_]\w*)`, "g");
    for (const m of plain.matchAll(uses)) { const t = m[1] ?? m[2]; if (!names.has(t)) out.push(t); }
    return out;
  };
  const keyed = new Set(some(indexers, MAX_SIDE).flatMap(tables));
  const calls = ownCalls(text, own);
  const params = new Map<string, string[]>();
  const taking = (f: string) => params.get(f) ?? params.set(f, parameters(f, defined)).get(f)!;
  const followed = new Set<string>();
  const queue = some(values, MAX_VALUES), seen = new Set(queue);
  for (let i = 0; i < queue.length; i++) {
    const value = queue[i];
    if (indexers.has(value) || tables(value).some((t) => keyed.has(t))) return true;
    const next: string[] = [];
    for (const { f, args } of calls) {
      const at = args.findIndex((a) => a === value);
      if (at >= 0) next.push(taking(f)[at] ?? "");
    }
    for (const list of putOn(value, text)) next.push(...takenAs(list, text, followed));
    for (const m of text.matchAll(new RegExp(String.raw`(?<![\w$.\]])([A-Za-z_]\w*)\s*=\s*${literal(value)}(?:\[\d\]|${END})?(?![\w\[.(])`, "g"))) next.push(m[1]);
    for (const name of next) if (name && !seen.has(name) && seen.size < MAX_VALUES) { seen.add(name); queue.push(name); }
  }
  return false;
}

/** `for a, b in edges: adj[a].append(b)`: the row's index and its value are the two ends of one record. */
function builtFromPairs(listed: string, lines: string[], text: string): boolean {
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
  return false;
}

/**
 * Whether `lines` (the executed source) use a value exchanged with a row of the
 * lists called `names` as a vertex. `calls` are the program's own functions, and
 * `source` the whole program, where their definitions are.
 */
export function rowsAreNeighbours(names: Set<string>, lines: string[], calls: Set<string>, source: string[] = lines): boolean {
  const listed = oneOf(names);
  if (!listed) return false;
  lines = bounded(lines);
  const text = lines.join("\n"), defined = bounded(source).join("\n");
  const { all: values, read } = exchanged(names, lines);
  // A whole row put on a work list: stack.extend(adj[u]). What comes off it is a value of a row.
  const followed = new Set<string>();
  const spread = new RegExp(String.raw`([A-Za-z_]\w*)\s*(?:\.|->)\s*(?:extend|addAll)\s*\(\s*${row(listed)}`, "g");
  for (const list of some([...text.matchAll(spread)].map((m) => m[1]), MAX_SIDE)) for (const v of takenAs(list, text, followed)) { values.add(v); read.add(v); }
  // Rows the program only builds, one record's field into the list the other picks, are read no
  // other way: that is how an adjacency list is made. Once values are taken out, their use decides.
  if (!read.size && builtFromPairs(listed, lines, text)) return true;
  for (const value of some(values, MAX_VALUES)) {
    const alias = new RegExp(String.raw`(?<![\w$.\]])([A-Za-z_]\w*)\s*=\s*${literal(value)}${END}?(?![\w\[.(])`, "g");
    for (const m of text.matchAll(alias)) values.add(m[1]);
  }
  return leadsBack(values, names, listed, text, defined, calls);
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
 * are linked, as a parent and child, two ends of appended lists, two roots joined,
 * or a table's value at one worked out from its value at the other.
 */
export function recordsAreEdges(names: Set<string>, lines: string[], calls: Set<string>, source: string[] = lines): boolean {
  const listed = oneOf(names);
  if (!listed) return false;
  const text = bounded(lines).join("\n");
  const over = String.raw`(?:enumerate\s*\(\s*)?(?<![\w$])(?:${listed})(?![\w$])`;
  const first = new Set<string>(), second = new Set<string>();
  const record = (name: string) => {
    for (const m of ["[0]", ".first"]) first.add(name + m);
    for (const m of ["[1]", ".second"]) second.add(name + m);
  };
  const two = (a: string, b: string) => { first.add(a); second.add(b); };
  for (const m of text.matchAll(new RegExp(String.raw`\bfor\s*\(?[^\n:]{0,120}?\[\s*(\w+)\s*,\s*(\w+)(?!\w)[\w ,]{0,80}\]\s*:\s*${over}`, "g"))) two(m[1], m[2]);
  for (const m of text.matchAll(new RegExp(String.raw`\bfor\s+\(?\s*(\w+)\s*,\s*(\w+)(?!\w)[\w ,]{0,80}\)?\s+in\s+${over}`, "g"))) two(m[1], m[2]);
  for (const m of text.matchAll(new RegExp(String.raw`(?<![\w$])(\w+)\s*,\s*(\w+)(?:\s*,\s*\w+){0,8}\s*=\s*${over}\s*\[`, "g"))) two(m[1], m[2]);
  for (const m of text.matchAll(new RegExp(String.raw`\bfor\s*\([^\n;:]{0,120}?\b(\w+)\s*:\s*${over}|\bfor\s+(\w+)\s+in\s+${over}|(?<![\w$])(\w+)\s*=\s*${over}\s*\[[^\]]*\](?!\s*\[)`, "g"))) record(m[1] ?? m[2] ?? m[3]);
  for (const side of [first, second]) {
    for (const value of some(side, MAX_SIDE)) {
      for (const m of text.matchAll(new RegExp(String.raw`(?<![\w$.\]])([A-Za-z_]\w*)\s*=\s*${literal(value)}(?![\w\[.(])`, "g"))) side.add(m[1]);
    }
  }
  // Inside a function handed both ends (`union(a, b)`), they go by its parameters' names.
  const defined = bounded(source).join("\n");
  for (const { f, args } of ownCalls(text, calls).slice(0, MAX_VALUES)) {
    const a = args.findIndex((x) => first.has(x)), b = args.findIndex((x) => second.has(x));
    if (a < 0 || b < 0 || a === b) continue;
    const params = parameters(f, defined);
    if (params[a]) first.add(params[a]);
    if (params[b]) second.add(params[b]);
  }
  const firsts = some(first, MAX_SIDE), seconds = some(second, MAX_SIDE);
  const links = readLinks(text, calls);
  const tables = new Set<string>();
  for (const a of firsts) {
    for (const b of seconds) {
      if (a === b) continue;
      if (links.stored.has(key(a, b)) || links.stored.has(key(b, a))) return true; // parent[v] = u
      const there = links.appended.get(key(a, b)), back = links.appended.get(key(b, a));
      if (there && back && [...there].some((t) => back.has(t))) return true; // appended both ways
      for (const t of [...(there ?? []), ...(back ?? [])]) tables.add(t);
      if (links.worked.has(key(a, b)) || links.worked.has(key(b, a))) return true; // dist[b] = dist[a] + w
      // parent[ra] = rb, or parent[find(a)] = find(b): the two ends' roots are joined.
      const x = links.roots.get(a), y = links.roots.get(b);
      if (!x || !y) continue;
      if ([...x.calls].some((f) => y.calls.has(f) && (links.stored.has(key(`${f}(${a})`, `${f}(${b})`)) || links.stored.has(key(`${f}(${b})`, `${f}(${a})`))))) return true;
      if (some(x.names, MAX_SIDE).some((n) => some(y.names, MAX_SIDE).some((m) => n !== m && (links.stored.has(key(n, m)) || links.stored.has(key(m, n)))))) return true;
    }
  }
  // Appended one way only: an edge when the lists built this way are used as neighbour lists.
  return some(tables, MAX_SIDE).some((t) => rowsAreNeighbours(new Set([t]), lines, calls, source));
}

const key = (a: string, b: string) => `${a}\0${b}`;
/** A name, a member or a fixed slot: `u`, `e.first`, `e[1]`. */
const ATOM = String.raw`[A-Za-z_]\w*(?:(?:\.|->)[A-Za-z_]\w*|\[\d\])*`;

/** What the program's statements link, read once: every pair of ends is then only looked up. */
function readLinks(text: string, own: Set<string>) {
  const stored = new Set<string>(); // [x] = y
  const worked = new Set<string>(); // t[y] worked out from t[x]
  const appended = new Map<string, Set<string>>(); // [x].append(… y …) -> the tables
  const roots = new Map<string, { calls: Set<string>; names: Set<string> }>();
  const through = new Map<string, Set<string>>(); // a name worked out from t[x] -> the (t, x)
  const add = <K>(map: Map<K, Set<string>>, at: K, value: string) => (map.get(at) ?? map.set(at, new Set()).get(at)!).add(value);
  const works = /[-+*]|\bmin\b|\bmax\b/;
  const reads = (value: string) => [...value.matchAll(new RegExp(String.raw`(?<![\w$])([A-Za-z_]\w*)\s*\[\s*(${ATOM})\s*\]`, "g"))];
  // One statement each; `a = find(x), b = find(y)` is two.
  const statements = text.split(/\n|;|(?<=\))\s*,\s*(?=[A-Za-z_]\w*\s*=(?!=))/);
  const calling = new RegExp(String.raw`(?<![\w$])([A-Za-z_]\w*)\s*\(\s*(${ATOM})\s*\)`, "g");
  const appending = new RegExp(String.raw`([A-Za-z_]\w*)\s*(?:\[\s*(${ATOM})\s*\]|(?:\.|->)\s*(?:get|computeIfAbsent|setdefault)\s*\(\s*(${ATOM})\s*(?:,(?:[^()\n]|\([^()\n]*\)){0,80})?\))\s*(?:\.|->)\s*(?:${PUSH})\s*\(([^\n]{0,200})`, "g");
  const writing = new RegExp(String.raw`(?<![\w$])([A-Za-z_]\w*)\s*\[\s*(${ATOM})\s*\]\s*([-+*/|&^]?)=(?!=)\s*(.*)`);
  const stores = new RegExp(String.raw`\[\s*(${ATOM}(?:\s*\(\s*${ATOM}\s*\))?)\s*\]\s*=(?!=)\s*(${ATOM}(?:\s*\(\s*${ATOM}\s*\))?)(?![\w\[(])`, "g");
  const summed = new RegExp(String.raw`(?<![\w$])([A-Za-z_]\w*)\s*\[\s*(${ATOM})\s*\]\s*\+[^\n=]{0,60}?[<>]=?\s*([A-Za-z_]\w*)\s*\[\s*(${ATOM})\s*\]`, "g");
  const naming = /(?<![\w$.\]])([A-Za-z_]\w*)\s*=(?!=)([^\n]{0,200})/g;
  const compact = (expr: string) => expr.replace(/\s+/g, "");
  for (const line of statements) {
    for (const m of line.matchAll(stores)) stored.add(key(compact(m[1]), compact(m[2])));
    for (const m of line.matchAll(appending)) {
      for (const n of m[4].matchAll(new RegExp(String.raw`(?<![\w$.])(?=(${ATOM}))`, "g"))) add(appended, key(m[2] ?? m[3], n[1]), m[1]);
    }
    for (const m of line.matchAll(summed)) if (m[1] === m[3]) worked.add(key(m[2], m[4]));
    for (const m of line.matchAll(naming)) if (works.test(m[2])) for (const r of reads(m[2])) add(through, m[1], key(r[1], r[2]));
    const assigned = /^([^=]*?)(?<![<>!+\-*/|&^])=(?!=)(.*)$/.exec(line);
    for (const m of line.matchAll(calling)) {
      if (!own.has(m[1])) continue;
      const root = roots.get(m[2]) ?? roots.set(m[2], { calls: new Set(), names: new Set() }).get(m[2])!;
      root.calls.add(m[1]);
      if (assigned && m.index > assigned[1].length) for (const n of named(assigned[1])) root.names.add(n);
    }
  }
  for (const line of statements) {
    const write = writing.exec(line);
    if (!write) continue;
    const [, table, at, op, value] = write;
    // `a[i], a[j] = a[j], a[i]` and `a[i] = a[j]` move values; they work nothing out.
    if (op || works.test(value.replace(/\[[^\]]*\]/g, ""))) for (const r of reads(value)) if (r[1] === table) worked.add(key(r[2], at));
    const name = /^([A-Za-z_]\w*)\s*$/.exec(value)?.[1];
    for (const from of (name && through.get(name)) || []) {
      const [t, x] = from.split("\0");
      if (t === table) worked.add(key(x, at));
    }
  }
  return { stored, worked, appended, roots };
}
