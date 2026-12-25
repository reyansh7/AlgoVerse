/**
 * Whether a program uses the rows of a list as neighbour lists, or its records
 * as edges. Rows of small numbers prove nothing: queries, buckets and triangles
 * look the same, and their values index tables and go to functions too. What
 * makes them edges is that a value taken from a row leads back to the rows, or
 * that the two ends of a record are linked to each other.
 */
import { readsAsPython } from "./language";
const INDEX = String.raw`\[(?:[^\[\]]|\[[^\[\]]*\])+\]`;
/** A name, a member or a fixed slot: `u`, `e.first`, `e[1]`. */
const ID = String.raw`[A-Za-z_]\w*(?:(?:\.|->)[A-Za-z_]\w*|\[\d\])*`;
/** A member of a record that names its far end: `e.first`, `e[0]`, `e.to`. */
const END = String.raw`(?:\.(?:first|to|node)\b|\[0\])`;
const PUSH = "append|add|push|push_back|emplace_back|push_front|emplace_front|emplace|offer|offerFirst|offerLast|appendleft|addLast|addFirst";
const TAKE = "pop|popleft|poll|pollFirst|pollLast|remove|removeFirst|removeLast|front|back|top|peek|peekFirst|peekLast|getFirst|getLast|pop_front|pop_back";

export const literal = (text: string) => text.replace(/[.[\]()*+?^$\\|{}]/g, "\\$&");

// A recording can be handed to anyone: its names are text, never pattern, and its source cannot make
// these searches run long. What is left out is evidence not found, so nothing is drawn on its account.
const MAX_LINE = 400, MAX_TEXT = 100_000, MAX_NAMES = 32, MAX_VALUES = 64, MAX_SIDE = 16, MAX_CALLS = 2000, MAX_LINKS = 20_000, MAX_QUESTIONS = 64;
/** The lines these searches read, within the limit above. Each line has already passed its own. */
function capped(lines: string[]): string[] {
  const out: string[] = [];
  let total = 0;
  for (const line of lines) {
    if (!line) continue;
    if ((total += line.length + 1) > MAX_TEXT) break;
    out.push(line);
  }
  return out;
}

export interface SourceLines { lines: string[]; lang?: string }
/** A line with nothing in it but code, and whether it goes on from the one before. */
interface Code { code: string; continued: boolean }

/**
 * Source with comments removed and strings emptied, line for line: what a
 * program says in them is not code, and no indent or brace is read there.
 */
function masked({ lines, lang }: SourceLines, room: { left: number }): Code[] {
  const python = readsAsPython(lang);
  let open: string | undefined; // what ends the comment or string now open
  return lines.map((line) => {
    const continued = open !== undefined;
    if ((room.left -= line.length + 1) < 0) return { code: "", continued };
    let code = "";
    for (let i = 0; i < line.length; i++) {
      if (open !== undefined) {
        const end = line.indexOf(open, i);
        if (end < 0) break;
        code += open === "*/" ? " " : open;
        i = end + open.length - 1;
        open = undefined;
        continue;
      }
      const c = line[i];
      if (python ? c === "#" : c === "/" && line[i + 1] === "/") break;
      if (!python && c === "/" && line[i + 1] === "*") { open = "*/"; i++; continue; }
      if (python && (c === '"' || c === "'") && line[i + 1] === c && line[i + 2] === c) { open = c + c + c; code += open; i += 2; continue; }
      if (c === '"' || c === "'") {
        let j = i + 1;
        // Outside Python `'` holds one character: farther off, it separates digits or ends nothing.
        const most = !python && c === "'" ? Math.min(line.length, i + 12) : line.length;
        while (j < most && line[j] !== c) j += line[j] === "\\" ? 2 : 1;
        if (j < most) { code += c + c; i = j; continue; }
        if (python || c === '"') { code += c; break; }
      }
      code += c;
    }
    return { code, continued };
  });
}

/** The names a `for` header binds, and what follows the header on its line; undefined for any other line. */
function loopHeader(line: string): { names: string[]; rest: string; braced: boolean } | undefined {
  const python = /^\s*(?:async\s+)?for\s+([\w ,()[\]*]{1,80}?)\s+in\s(.*)$/.exec(line);
  if (python && !/^\s*for\s*\(.*[;{]/.test(line)) return { names: python[1].match(/[A-Za-z_]\w*/g) ?? [], rest: python[2], braced: false };
  const open = /^[\s}]*for\s*\(/.exec(line);
  if (!open) return undefined;
  let depth = 1, i = open[0].length;
  for (; i < line.length && depth; i++) depth += line[i] === "(" ? 1 : line[i] === ")" ? -1 : 0;
  const inside = line.slice(open[0].length, depth ? i : i - 1);
  const range = /(?<!:):(?!:)/.exec(inside);
  const declared = range ? inside.slice(0, range.index) : inside.split(";")[0];
  const bracket = /\[([\w ,&*]+)\]\s*$/.exec(declared);
  const last = range
    ? /(?<![\w$])([A-Za-z_]\w*)\s*$/.exec(declared)?.[1]
    // `int i = 0` declares `i`; `i = 0` goes on using one from outside.
    : /^\s*[\w:<>]+[\s&*]+([A-Za-z_]\w*)\s*=/.exec(declared)?.[1];
  return { names: bracket ? bracket[1].match(/[A-Za-z_]\w*/g) ?? [] : last ? [last] : [], rest: line.slice(i), braced: true };
}

/**
 * A loop's variable is its own name inside that loop: the same letter in another
 * loop is another value. Each is renamed within its header and body, so that
 * evidence about one never counts for the other.
 */
function inScope(source: Code[]): string[] {
  type Open = { renames: Map<string, string>; indent?: number; depth?: number; until?: "brace" | "statement" };
  const open: Open[] = [];
  let depth = 0, brackets = 0, joined = false;
  // Whether the next line with code goes on with an `if` this one is part of.
  const elseNext = (from: number) => {
    for (let i = from; i < Math.min(source.length, from + 8); i++) {
      const next = source[i].code.trimStart();
      if (next) return /^else\b/.test(next);
    }
    return false;
  };
  return source.map(({ code, continued }, n) => {
    // Inside an open bracket or string, or after `\`, an indent says nothing.
    const inside = continued || brackets > 0 || joined;
    for (const c of code) {
      depth += c === "{" ? 1 : c === "}" ? -1 : 0;
      brackets = Math.max(0, brackets + (c === "(" || c === "[" ? 1 : c === ")" || c === "]" ? -1 : 0));
    }
    joined = code.endsWith("\\");
    if (!code.trim()) return "";
    const indent = code.length - code.trimStart().length;
    if (!inside) while (open.length && open.at(-1)!.indent !== undefined && indent <= open.at(-1)!.indent!) open.pop();
    let line = code.replace(/[^\S\n]+/g, " ").trimEnd();
    // A line too long to read is not evidence; its braces have been counted.
    const read = line.length <= MAX_LINE;
    const header = read && !inside ? loopHeader(line) : undefined;
    // The depth before this line, for a loop that starts on it.
    const before = depth - [...code].reduce((d, c) => d + (c === "{" ? 1 : c === "}" ? -1 : 0), 0);
    if (header?.names.length && open.length < MAX_SIDE) {
      const renames = new Map(header.names.slice(0, 8).map((name) => [name, `${name}_at${n}`]));
      if (!header.braced) open.push({ renames, indent });
      else open.push({ renames, depth: before, until: header.rest.trimStart().startsWith("{") ? "brace" : header.rest.trim() ? "statement" : undefined });
    }
    if (read && open.length) {
      line = line.replace(/(?<![\w$.]|->)[A-Za-z_]\w*/g, (name) => {
        for (let i = open.length - 1; i >= 0; i--) { const to = open[i].renames.get(name); if (to) return to; }
        return name;
      });
    }
    // A brace loop ends with its block, or with the one statement it has.
    for (let top = open.at(-1); top && top.depth !== undefined; top = open.at(-1)) {
      if (top.until === undefined) {
        if (header && top === open.at(-1) && !header.rest.trim()) break; // its body starts on the next line
        top.until = code.trimStart().startsWith("{") ? "brace" : "statement";
      }
      const ended = top.until === "brace" ? depth <= top.depth && code.includes("}") : depth <= top.depth && /[;}]\s*$/.test(code);
      if (!ended || elseNext(n + 1)) break;
      open.pop();
    }
    return read ? line : "";
  });
}

/** Something the source says, or does not, about the lists called `names`. */
type Question = (names: Set<string>, program: Program) => boolean;

/**
 * What the searches below read: the lines that ran, with each loop's names its
 * own, and the whole source, where definitions are. One per analysis, so what
 * is read once is kept.
 */
export class Program {
  readonly lines: string[];
  readonly text: string;
  readonly defined: string;
  readonly params = new Map<string, string[]>();
  private read?: ReturnType<typeof readLinks>;
  private readonly answers = new Map<Function, Map<string, unknown>>();
  private questions = 0;
  /** Set when a limit left something unread, so that the analysis can say so. */
  partial = false;

  /** `ran` counts lines through the files in order. */
  constructor(files: SourceLines[], readonly calls: Set<string>, ran?: ReadonlySet<number>) {
    const room = { left: 4 * MAX_TEXT };
    const all = inScope(files.flatMap((file) => masked(file, room)));
    const kept = ran ? all.filter((_, i) => ran.has(i)) : all;
    this.lines = capped(kept);
    this.partial = this.lines.length < kept.filter(Boolean).length;
    this.text = this.lines.join("\n");
    this.defined = capped(all).join("\n");
  }

  get links() {
    return (this.read ??= readLinks(this.text, this.calls));
  }

  /**
   * One answer to a question about lists called these names. A recording can hold
   * thousands of lists under the same names, or under ever new ones: a set of names
   * is read for once, and past the limit a new one finds no evidence.
   */
  once<T = boolean>(question: (names: Set<string>, program: Program) => T, names: Set<string>, none = false as T): T {
    const key = JSON.stringify([...names].sort());
    let asked = this.answers.get(question);
    if (!asked) this.answers.set(question, (asked = new Map()));
    let known = asked.get(key) as T | undefined;
    if (known === undefined) {
      if (this.questions >= MAX_QUESTIONS) { this.partial = true; return none; }
      this.questions++;
      asked.set(key, (known = question(names, this)));
    }
    return known;
  }

  parameters(f: string): string[] {
    return this.params.get(f) ?? this.params.set(f, parameters(f, this.defined)).get(f)!;
  }
}

const some = (items: Iterable<string>, most: number) => [...new Set(items)].slice(0, most);
/** The mark `inScope` puts on a loop's names. */
const SCOPED = /_at\d+$/;
/** The pattern for a list's names, one bound by a loop included; empty when there is none. */
function listing(names: Iterable<string>): string {
  const any = oneOf(names);
  return any && `(?:${any})(?:_at\\d+)?`;
}
/** `a|b`, each name matched as written; empty when there is no name to look for. */
const oneOf = (names: Iterable<string>) => some([...names].filter((n) => n && n.length <= 100), MAX_NAMES).map(literal).join("|");

/** One row of any of the lists: `adj[u]`, `self.adj[u]`, `graph.get(u)`, `graph.getOrDefault(u, none)`. */
function row(names: string): string {
  return String.raw`(?<![\w$])(?:(?:self|this)\s*(?:\.|->)\s*)?(?:${names})\s*(?:${INDEX}|(?:\.|->)\s*(?:get|at|getOrDefault)\s*\((?:[^()]|\([^()]*\))*\))`;
}

/** Where the pattern for `v = min(adj[u])` sits among those of `exchanged`. */
const TAKING = 2;

/** Names a row's values are read into (`read`), or written from (`all` holds both). */
function exchanged(names: Set<string>, lines: string[]): { all: Set<string>; read: Set<string> } {
  const found = new Set<string>(), read = new Set<string>();
  const rows = new Set<string>(); // aliases of one row
  const listed = listing(names);
  const alias_ = new RegExp(String.raw`([A-Za-z_]\w*)\s*=\s*&?\s*${row(listed)}\s*;?\s*$`);
  const bound_ = new RegExp(String.raw`\bfor\s+\(?\s*[A-Za-z_]\w*\s*,\s*([A-Za-z_]\w*)\s*\)?\s+in\s+(?:${listed})\s*\.\s*items\b|\bfor\s*\([^;:]{0,60}?\[\s*\w+\s*,\s*(\w+)\s*\]\s*:\s*(?:${listed})\s*\)`);
  for (const line of lines) {
    const alias = alias_.exec(line);
    if (alias) rows.add(alias[1]);
    // `for u, nbrs in graph.items()` and `for (auto& [u, nbrs] : adj)` bind a whole row too.
    const bound = line.includes("for") && bound_.exec(line);
    if (bound) rows.add(bound[1] ?? bound[2]);
  }
  // `it = adj.find(u)` holds the row as `it->second`.
  const found_ = new RegExp(String.raw`([A-Za-z_]\w*)\s*=\s*(?:${listed})\s*(?:\.|->)\s*find\s*\(`, "g");
  const held = some(lines.flatMap((line) => (line.includes("find") ? [...line.matchAll(found_)].map((m) => m[1]) : [])), MAX_SIDE);
  const spelt = [
    row(listed),
    ...(rows.size ? [String.raw`(?<![\w$.])(?:${oneOf(rows)})(?![\w$])`] : []),
    ...(held.length ? [String.raw`(?<![\w$.])(?:${oneOf(held)})\s*(?:->|\.)\s*second(?![\w$])`] : []),
  ];
  const source = spelt.length > 1 ? `(?:${spelt.join("|")})` : spelt[0];
  const patterns = [
    // for v in adj[u] / for v, w in sorted(adj[u])
    String.raw`\bfor\s+\(?\s*([A-Za-z_]\w*)\b[^:=]*?\bin\s+(?:(?:sorted|reversed|list)\s*\(\s*)?${source}`,
    // for (auto [v, w] : adj[u]) / for (int[] e : graph.get(u))
    String.raw`\bfor\s*\([^;:]{0,120}?(?:\[\s*([A-Za-z_]\w*)(?!\w)[^\]]{0,120}\]|\b([A-Za-z_]\w*))\s*:\s*${source}`,
    // v = min(adj[u]) / v = adj[u].pop()
    String.raw`\b([A-Za-z_]\w*)\s*=\s*(?:(?:min|max|heapq\.heappop|heappop)\s*\(\s*${source}\s*[),]|${source}\s*(?:\.|->)\s*(?:${TAKE})\b)`,
    // v = adj[u][i]
    String.raw`\b([A-Za-z_]\w*)\s*=\s*${source}\s*(?:${INDEX}|(?:\.|->)\s*(?:get|at)\s*\([^()]*\))`,
    // adj[a].append(b) / adj[a].push_back({b, w}) / graph.get(a).add(new int[]{b, w})
    String.raw`${row(listed)}\s*(?:\.|->)\s*(?:append|add|push|push_back|emplace_back|emplace)\s*\(\s*(?:new\s+[\w\[\]<>]+\s*)?[\(\[\{]?\s*(${ID})`,
  ].map((p) => new RegExp(p, "g"));
  // The pattern for a value taken out is read only on a line with a word that takes one out.
  const takes = new RegExp(String.raw`\b(?:min|max|heappop|${TAKE})\b`);
  for (const line of lines) {
    for (const [i, pattern] of patterns.entries()) {
      if (i === TAKING && !takes.test(line)) continue;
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
  // Only the name and its bracket are consumed: a call inside another's arguments is found too.
  for (const m of text.matchAll(/(?<![\w$])([A-Za-z_]\w*)\s*\(/g)) {
    if (!own.has(m[1])) continue;
    const args: string[] = [];
    let depth = 0, from = m.index + m[0].length;
    for (let i = from, end = Math.min(text.length, from + 200); i < end && text[i] !== "\n"; i++) {
      const c = text[i];
      if (c === "(" || c === "[" || c === "{") depth++;
      else if (depth && (c === ")" || c === "]" || c === "}")) depth--;
      else if (!depth && (c === "," || c === ")")) {
        args.push(text.slice(from, i).trim());
        from = i + 1;
        if (c === ")") { out.push({ f: m[1], args }); break; }
      }
    }
    if (out.length >= MAX_CALLS) break;
  }
  return out;
}

/** The names a work list's values come out under: taken from it, or walked by a loop over it. */
function takenAs(list: string, text: string, followed: Set<string>): string[] {
  if (followed.has(list) || followed.size >= MAX_SIDE) return [];
  followed.add(list);
  const out: string[] = [];
  const taken = String.raw`([\w ,\[\]<>*&()]{1,80})=[^=\n;]{0,120}?(?:(?<![\w$])${list}\s*(?:\.|->)\s*(?:${TAKE})\b|\bheappop\s*\(\s*${list}\b|(?<![\w$])${list}\s*\[\s*-?[01]\s*\])`;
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

/** The names under which a row is picked, beside each value read from that row. */
function pickedWith(listed: string, lines: string[]): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  const picked = new RegExp(String.raw`(?<![\w$])(?:${listed})\s*(?:\[\s*([A-Za-z_]\w*)\s*\]|(?:\.|->)\s*(?:get|at|getOrDefault|computeIfAbsent|setdefault)\s*\(\s*([A-Za-z_]\w*)\s*[),])`);
  for (const line of lines) {
    const index = picked.exec(line);
    if (!index) continue;
    const key = index[1] ?? index[2];
    // Everything this line binds or appends is a value of that row.
    for (const name of named(line.replace(index[0], " "))) (out.get(name) ?? out.set(name, new Set()).get(name)!).add(key);
  }
  return out;
}

/**
 * Whether a value taken from a row of the lists called `listed` leads back to
 * those rows: it picks a row (`adj[v]`), possibly after a work list or a call,
 * or one table is keyed by it and by the index of its row, and written.
 */
function leadsBack(values: Iterable<string>, names: Set<string>, listed: string, program: Program): boolean {
  const { text, calls: own } = program;
  const indexers = new Set<string>();
  const picks = new RegExp(String.raw`(?<![\w$])(?:${listed})\s*(?:\[\s*([A-Za-z_]\w*)${END}?\s*\]|(?:\.|->)\s*(?:get|at|find|getOrDefault|computeIfAbsent|setdefault)\s*\(\s*([A-Za-z_]\w*)${END}?\s*[),])`, "g");
  for (const m of text.matchAll(picks)) indexers.add(m[1] ?? m[2]);
  // A loop header's `for v in` is where a value comes from, not a use of it.
  const plain = text.replace(/\bfor\s+[\w, ()]+\s+in\b/g, "for");
  const known = new Map<string, Map<string, boolean>>();
  const tables = (key: string) => {
    let used = known.get(key);
    if (used) return used;
    known.set(key, (used = new Map())); // table -> written there
    const v = `${literal(key)}${END}?`;
    const uses = new RegExp(String.raw`(?<![\w$])([A-Za-z_]\w*)\s*(?:\[\s*${v}\s*\](\s*(?:[-+*/|&^]?=(?!=)|\+\+|--))?|(?:\.|->)\s*(get|getOrDefault|contains|containsKey|count|find|add|insert|put|merge)\s*\(\s*${v}\s*[),])|(?<![\w$.])${v}\s+(?:not\s+)?in\s+([A-Za-z_]\w*)`, "g");
    for (const m of plain.matchAll(uses)) {
      const t = m[1] ?? m[4];
      if (!names.has(t.replace(SCOPED, ""))) used.set(t, used.get(t) || !!m[2] || /^(?:add|insert|put|merge)$/.test(m[3] ?? ""));
    }
    return used;
  };
  const rowsOf = pickedWith(listed, program.lines);
  const calls = ownCalls(text, own);
  const followed = new Set<string>();
  const queue = some(values, MAX_VALUES), seen = new Set(queue);
  // A value, and the row indexes it came with, while it is still the same value.
  const from = new Map(queue.map((v) => [v, rowsOf.get(v)]));
  for (let i = 0; i < queue.length; i++) {
    const value = queue[i];
    if (indexers.has(value)) return true;
    const keys = from.get(value);
    if (keys) {
      const mine = tables(value);
      if (mine.size && some(keys, MAX_SIDE).some((key) => [...tables(key)].some(([t, written]) => mine.has(t) && (written || mine.get(t))))) return true;
    }
    const next: string[] = [];
    const whole = new RegExp(String.raw`^&?${literal(value)}(?:\[\d\]|${END})?$`);
    for (const { f, args } of calls) {
      const at = args.findIndex((a) => whole.test(a));
      if (at >= 0) next.push(program.parameters(f)[at] ?? "");
    }
    for (const list of putOn(value, text)) next.push(...takenAs(list, text, followed));
    for (const m of text.matchAll(new RegExp(String.raw`(?<![\w$.\]])([A-Za-z_]\w*)\s*=\s*${literal(value)}(?:\[\d\]|${END})?(?![\w\[.(])`, "g"))) { if (altered(m[1], text)) continue; next.push(m[1]); if (keys) from.set(m[1], keys); }
    for (const name of next) if (name && !seen.has(name) && seen.size < MAX_VALUES) { seen.add(name); queue.push(name); }
  }
  return false;
}

/** `for a, b in edges: adj[a].append(b)`: the row's index and its value are the two ends of one record. */
function builtFromPairs(listed: string, lines: string[], text: string): boolean {
  const built = new RegExp(String.raw`${row(listed)}\s*(?:\.|->)\s*(?:${PUSH})\s*\(\s*(?:new\s+[\w\[\]<>]+\s*)?[\(\[\{]?\s*(${ID})`, "g");
  const picked = new RegExp(String.raw`(?:\[\s*(${ID})\s*\]|(?:\.|->)\s*get\s*\(\s*(${ID})\s*\))\s*(?:\.|->)\s*(?:${PUSH})`);
  /** `e[0]` or `e.first`: the record and which of its fields. */
  const field = (end: string) => /^(.+?)(\[\d\]|(?:\.|->)(?:first|second))$/.exec(end);
  /** `adj[a].append(b)` seen, as `a b`. */
  const appends = new Set<string>();
  const tried = new Set<string>();
  const weighted = new RegExp(String.raw`(?:\.|->)\s*(?:${PUSH})\s*\(\s*(?:new\s+[\w\[\]<>]+\s*)?[\(\[\{]\s*${ID}\s*,`);
  /** Rows filled from two fields of one record, as `record, field that picks the row, field put in it`. */
  const fields = new Set<string>();
  for (const line of lines) {
    for (const m of line.matchAll(built)) {
      const index = picked.exec(m[0]);
      if (!index) continue;
      const at = index[1] ?? index[2];
      const x = field(at), y = field(m[1]);
      // Linked both ways, two names are the two ends of an edge. One way, it reads the same as
      // grouping amounts by a key, and nothing here takes a value out again to tell them apart.
      if (x && y && x[1] === y[1] && x[2] !== y[2]) {
        if (fields.has(`${x[1]} ${y[2]} ${x[2]}`)) return true;
        if (fields.size < MAX_VALUES) fields.add(`${x[1]} ${x[2]} ${y[2]}`);
        continue;
      }
      if (appends.has(`${m[1]} ${at}`)) return true;
      if (appends.size < MAX_VALUES) appends.add(`${at} ${m[1]}`);
      // One way only, a bare value put under a key is also how values are grouped. It is a far end when
      // it also picks an entry of a table (`indegree[v] += 1`), or goes in with something, `(v, w)`.
      if (!weighted.test(line) && !new RegExp(String.raw`(?<![\w$.])(?!(?:${listed})(?![\w$]))[A-Za-z_]\w*\s*\[\s*${literal(m[1])}\s*\]`).test(text)) continue;
      const pair = String.raw`(?<![\w$])${literal(at)}\s*,\s*${literal(m[1])}(?![\w$])|(?<![\w$])${literal(m[1])}\s*,\s*${literal(at)}(?![\w$])`;
      if (tried.size >= MAX_SIDE || tried.has(pair)) continue;
      tried.add(pair);
      if (new RegExp(String.raw`\bfor\b[^:\n]{0,120}?(?:${pair})|(?:${pair})[\w ,]{0,80}=(?!=)`).test(text)) return true;
    }
  }
  return false;
}

/** A copy that is then sorted or rewritten in place (`key = w; sort(key.begin(), …)`) is another value. */
function altered(name: string, text: string): boolean {
  const n = literal(name);
  return new RegExp(String.raw`\b(?:sort|reverse|shuffle)\s*\(\s*${n}\b|(?<![\w$.])${n}\s*(?:\.\s*(?:sort|reverse)\s*\(|\[[^\]\n]*\]\s*=(?!=))`).test(text);
}

/** Whether the only thing that makes these rows neighbour lists is how they are built: nothing is read out. */
export const rowsAreOnlyBuilt: Question = (names, program) => program.once(onlyBuilt, names);
function onlyBuilt(names: Set<string>, { lines, text }: Program): boolean {
  const listed = listing(names);
  return !!listed && !exchanged(names, lines).read.size && builtFromPairs(listed, lines, text);
}

/** Whether the source anywhere picks a row of the lists called `names`, to read or to write it. */
export const rowsArePicked: Question = (names, program) => program.once(picked, names);
function picked(names: Set<string>, { defined }: Program): boolean {
  const listed = listing(names);
  return !!listed && (new RegExp(String.raw`${row(listed)}|(?<![\w$])(?:${listed})\s*(?:\.|->)\s*find\s*\(`).test(defined) || groups(listed, defined));
}

/**
 * ``setdefault`` groups values under a key, as ``find`` looks one up. Appending each of two names
 * under the other is not grouping but joining them: both ends of an edge.
 */
function groups(listed: string, defined: string): boolean {
  const found = new RegExp(String.raw`(?<![\w$])(?:${listed})\s*\.\s*setdefault\s*\(\s*([A-Za-z_]\w*)?[^\n]*?(?:\.\s*(?:append|add)\s*\(\s*([A-Za-z_]\w*)\s*\)|$)`, "gm");
  const pairs = [...defined.matchAll(found)].map((m) => `${m[1]},${m[2]}`);
  return pairs.length > 0 && !pairs.some((pair) => {
    const [key, value] = pair.split(",");
    return value !== "undefined" && key !== "undefined" && pairs.includes(`${value},${key}`);
  });
}

/** Whether the program uses a value exchanged with a row of the lists called `names` as a vertex. */
export const rowsAreNeighbours: Question = (names, program) => program.once(neighbours, names);
function neighbours(names: Set<string>, program: Program): boolean {
  const listed = listing(names);
  if (!listed) return false;
  const { lines, text } = program;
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
    for (const m of text.matchAll(alias)) if (!altered(m[1], text)) values.add(m[1]);
  }
  return leadsBack(values, names, listed, program);
}

/**
 * Whether a row of the lists called `names` is read at a value taken from a work
 * list (`u = q.pop()` … `adj[u]`). Rows that stay empty exchange no values, so
 * this is all that can tie them to a traversal.
 */
export const rowsAreWalked: Question = (names, program) => program.once(walked, names);
function walked(names: Set<string>, { text }: Program): boolean {
  const listed = listing(names);
  if (!listed) return false;
  const at = new RegExp(String.raw`(?<![\w$])(?:${listed})\s*(?:\[\s*([A-Za-z_]\w*)\s*\]|(?:\.|->)\s*(?:get|at)\s*\(\s*([A-Za-z_]\w*)\s*\))`, "g");
  return some([...text.matchAll(at)].map((m) => m[1] ?? m[2]), MAX_SIDE).some((index) => {
    return new RegExp(String.raw`(?<![\w$.])${index}(?![\w$])[^=\n;]*=(?!=)[^\n;]*(?:(?:\.|->)\s*(?:${TAKE})\b|\bheappop\b)`).test(text);
  });
}

/**
 * How a list's records are used as edges: the two leading fields of a record are linked, as two ends
 * of appended lists, by a matrix, or by a table's value at one worked out from its value at the other
 * (`stated`). Storing one end at the other says less: a parent table and any lookup table are written
 * alike. Those are only candidates, for the run to bear out: `stored` tables must be followed, and
 * `joined` ones read by the function that found the two roots.
 */
export interface EdgeUse { stated: boolean; stored: string[]; joined: { table: string; finds: string[] }[] }
const NO_EDGES: EdgeUse = { stated: false, stored: [], joined: [] };
export const edgeUse = (names: Set<string>, program: Program): EdgeUse => program.once(edges, names, NO_EDGES);
/** Whether the source alone leaves the records able to be edges. A plain store does not. */
export const recordsAreEdges: Question = (names, program) => {
  const use = edgeUse(names, program);
  return use.stated || use.joined.length > 0;
};
function edges(names: Set<string>, program: Program): EdgeUse {
  const listed = listing(names);
  if (!listed) return NO_EDGES;
  const { text, calls } = program;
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
  for (const m of text.matchAll(new RegExp(String.raw`\bfor\s*\([^\n;:]{0,120}?\b(\w+)\s*:\s*${over}|\bfor\s+(\w+)\s+in\s+${over}|(?<![\w$])(\w+)\s*=\s*${over}\s*\[[^\]\n]*\](?!\s*\[)`, "g"))) record(m[1] ?? m[2] ?? m[3]);
  for (const side of [first, second]) {
    for (const value of some(side, MAX_SIDE)) {
      for (const m of text.matchAll(new RegExp(String.raw`(?<![\w$.\]])([A-Za-z_]\w*)\s*=\s*${literal(value)}(?![\w\[.(])`, "g"))) side.add(m[1]);
    }
  }
  // Inside a function handed both ends (`union(a, b)`), they go by its parameters' names.
  for (const { f, args } of ownCalls(text, calls).slice(0, MAX_VALUES)) {
    const a = args.findIndex((x) => first.has(x)), b = args.findIndex((x) => second.has(x));
    if (a < 0 || b < 0 || a === b) continue;
    const params = program.parameters(f);
    if (params[a]) first.add(params[a]);
    if (params[b]) second.add(params[b]);
  }
  const firsts = some(first, MAX_SIDE), seconds = some(second, MAX_SIDE);
  const links = program.links;
  const tables = new Set<string>(), stored = new Set<string>();
  const joined = new Map<string, Set<string>>();
  const STATED: EdgeUse = { stated: true, stored: [], joined: [] };
  const unscoped = (t: string) => t.replace(SCOPED, "");
  const join = (at: string, finds: Iterable<string>) => {
    for (const t of links.stored.get(at) ?? []) {
      const by = joined.get(unscoped(t)) ?? joined.set(unscoped(t), new Set()).get(unscoped(t))!;
      for (const f of finds) by.add(f);
    }
  };
  for (const a of firsts) {
    for (const b of seconds) {
      if (a === b) continue;
      for (const at of [key(a, b), key(b, a)]) for (const t of links.stored.get(at) ?? []) stored.add(unscoped(t)); // parent[v] = u
      if (links.closed.has(key(a, b)) || links.closed.has(key(b, a))) return STATED; // a matrix filled both ways, or closed
      const there = links.appended.get(key(a, b)), back = links.appended.get(key(b, a));
      if (there && back && [...there].some((t) => back.has(t))) return STATED; // appended both ways
      for (const t of [...(there ?? []), ...(back ?? [])]) tables.add(t);
      if (links.worked.has(key(a, b)) || links.worked.has(key(b, a))) return STATED; // dist[b] = dist[a] + w
      // parent[ra] = rb, or parent[find(a)] = find(b): the two ends' roots are joined.
      const x = links.roots.get(a), y = links.roots.get(b);
      if (!x || !y) continue;
      for (const f of x.calls) if (y.calls.has(f)) for (const at of [key(`${f}(${a})`, `${f}(${b})`), key(`${f}(${b})`, `${f}(${a})`)]) join(at, [f]);
      for (const n of some(x.names, MAX_SIDE)) for (const m of some(y.names, MAX_SIDE)) if (n !== m) for (const at of [key(n, m), key(m, n)]) join(at, [...x.calls, ...y.calls]);
    }
  }
  // Appended one way only: an edge when the lists built this way are used as neighbour lists.
  if (some(tables, MAX_SIDE).some((t) => rowsAreNeighbours(new Set([unscoped(t)]), program))) return STATED;
  return { stated: false, stored: some(stored, MAX_SIDE), joined: some(joined.keys(), MAX_SIDE).map((table) => ({ table, finds: some(joined.get(table)!, MAX_SIDE) })) };
}

const key = (a: string, b: string) => `${a}\0${b}`;

/** What the program's statements link, read once: every pair of ends is then only looked up. */
function readLinks(text: string, own: Set<string>) {
  const stored = new Map<string, Set<string>>(); // t[x] = y -> the tables
  const closed = new Set<string>(); // the ends of a matrix filled both ways, or closed over a middle
  const worked = new Set<string>(); // t[y] worked out from t[x]
  const appended = new Map<string, Set<string>>(); // [x].append(… y …) -> the tables
  const roots = new Map<string, { calls: Set<string>; names: Set<string> }>();
  const through = new Map<string, Set<string>>(); // a name worked out from t[x] -> the (t, x)
  let links = 0; // past this many, the rest is evidence not found
  const add = <K>(map: Map<K, Set<string>>, at: K, value: string) => {
    const set = map.get(at) ?? map.set(at, new Set()).get(at)!;
    if (set.size < MAX_VALUES && ++links <= MAX_LINKS) set.add(value);
  };
  const works = /[-+*]|\bmin\b|\bmax\b/;
  const reads = (value: string) => [...value.matchAll(new RegExp(String.raw`(?<![\w$])([A-Za-z_]\w*)\s*\[\s*(${ID})\s*\]`, "g"))];
  // One statement each; `a = find(x), b = find(y)` is two.
  const statements = text.split(/\n|;|(?<=\))\s*,\s*(?=[A-Za-z_]\w*\s*=(?!=))/);
  const calling = new RegExp(String.raw`(?<![\w$])([A-Za-z_]\w*)\s*\(\s*(${ID})\s*\)`, "g");
  const appending = new RegExp(String.raw`(?<![\w$])([A-Za-z_]\w*)\s*(?:\[\s*(${ID})\s*\]|(?:\.|->)\s*(?:get|computeIfAbsent|setdefault)\s*\(\s*(${ID})\s*(?:,(?:[^()\n]|\([^()\n]*\)){0,80})?\))\s*(?:\.|->)\s*(?:${PUSH})\s*\(([^\n]{0,200})`, "g");
  const writing = new RegExp(String.raw`(?<![\w$])([A-Za-z_]\w*)\s*\[\s*(${ID})\s*\]\s*([-+*/|&^]?)=(?!=)\s*(.*)`);
  // The table is looked for before the bracket, not matched with it: a long name is then read once.
  const stores = new RegExp(String.raw`\[\s*(${ID}(?:\s*\(\s*${ID}\s*\))?)\s*\]\s*=(?!=)\s*(${ID}(?:\s*\(\s*${ID}\s*\))?)(?![\w\[(])`, "g");
  const tableBefore = /([A-Za-z_]\w*)\s*$/;
  // `m[a][b]`: a matrix. One entry per record is a list of coordinates; an edge shows as
  // `m[b][a]` stored too, or as `m[a][b]` worked out from `m[a][k]` and `m[k][b]`.
  const cell = new RegExp(String.raw`(?<![\w$])([A-Za-z_]\w*)\s*\[\s*([A-Za-z_]\w*)\s*\]\s*\[\s*([A-Za-z_]\w*)\s*\](\s*=(?!=))?`, "g");
  const cells = new Map<string, Set<string>>(), stores2 = new Set<string>(), middles = new Set<string>();
  const naming = /(?<![\w$.\]])([A-Za-z_]\w*)\s*=(?!=)([^\n]{0,200})/g;
  const compact = (expr: string) => expr.replace(/\s+/g, "");
  for (const line of statements) {
    for (const m of line.matchAll(stores)) {
      const table = tableBefore.exec(line.slice(Math.max(0, m.index - 80), m.index))?.[1];
      if (table) add(stored, key(compact(m[1]), compact(m[2])), table);
    }
    for (const m of line.matchAll(appending)) {
      for (const n of m[4].matchAll(new RegExp(String.raw`(?<![\w$.])(?=(${ID}))`, "g"))) add(appended, key(m[2] ?? m[3], n[1]), m[1]);
    }
    const here = [...line.matchAll(cell)];
    const read = new Set(here.filter((m) => !m[4]).map((m) => `${m[1]}\0${m[2]}\0${m[3]}`));
    for (const [, t, a, b, store] of here) {
      if (!store) continue;
      stores2.add(`${t}\0${a}\0${b}`);
      add(cells, key(a, b), t);
      if (a !== b && here.some(([, u, x, k]) => u === t && x === a && k !== a && k !== b && read.has(`${t}\0${k}\0${b}`))) middles.add(t);
    }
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
  for (const [ends, tablesOf] of cells) {
    const [a, b] = ends.split("\0");
    for (const t of tablesOf) {
      if (stores2.has(`${t}\0${b}\0${a}`) || middles.has(t)) closed.add(ends);
    }
  }
  return { stored, closed, worked, appended, roots };
}
