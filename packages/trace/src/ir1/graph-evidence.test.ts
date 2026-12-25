/**
 * What makes rows or records a graph: a value taken from one leads back to the
 * same structure, or the two ends of a record are linked. Indexing some table, or
 * going to some function, is what query lists and buckets do as well.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { Program, recordsAreEdges, rowsAreNeighbours } from "./graph-evidence";

const lang = (text: string) => (/\bfor\s*\(|[;{]\s*$/m.test(text) ? "cpp" : "python");
const src = (text: string) => [{ lang: lang(text), lines: text.trim().split("\n") }];
const rows = (name: string, text: string, calls: string[] = []) => rowsAreNeighbours(new Set([name]), new Program(src(text), new Set(calls)));
const records = (name: string, text: string, calls: string[] = []) => recordsAreEdges(new Set([name]), new Program(src(text), new Set(calls)));

/** name, the list, the source, the program's own functions */
type Case = [string, string, string, string[]?];

const BUCKETS: Case[] = [
  ["records grouped one way from a C++ pair, never read", "adj", `
for (auto& e : edges) adj[e.first].push_back(e.second);`],
  ["records grouped one way from three fields, never read", "adj", `
for (int[] e : roads) {
adj.get(e[0]).add(new int[]{e[1], e[2]});`],
  ["scores grouped from two fields, added up over an enumeration", "by_team", `
for rec in records:
    by_team[rec[0]].append(rec[1])
for t, scores in enumerate(by_team):
    print(t, sum(scores))`],
  ["C++ scores grouped from two fields, added up row by row", "by_team", `
for (auto& r : records) by_team[r.first].push_back(r.second);
for (auto& s : by_team) total += accumulate(s.begin(), s.end(), 0);`],
  ["scores grouped from two fields of a record, then added up", "by_team", `
for rec in records:
    by_team[rec[0]].append(rec[1])
for t in by_team:
    print(t, sum(by_team[t]))`],
  ["amounts grouped from pairs, ranked over values", "by_day", `
for sale in sales:
    by_day[sale[0]].append(sale[1])
for amounts in by_day.values():
    best = min(amounts)`],
  ["C++ amounts accumulated per key", "byday", `
for (auto& p : sales) byday[p.first].push_back(p.second);
total = std::accumulate(byday[d].begin(), byday[d].end(), 0);`],
  ["Java names joined per key", "byday", `
for (String[] p : people) byday.get(p[0]).add(p[1]);
System.out.println(String.join(",", byday.get(k)));`],
  ["a score table indexed by the bucket's items", "groups", `
for s in groups[g]:
    score[s] += 1`],
  ["items handed to a function that does not read the buckets", "groups", `
def award(s):
    score[s] += 1
for s in groups[g]:
    award(s)`, ["award"]],
  ["a flag set per item", "groups", `
for s in groups[g]:
    seen[s] = True`],
  ["Java counting per item", "groups", `
for (int s : groups.get(g)) {
score[s]++;`],
  ["C++ counting per item", "groups", `
for (int s : groups[g]) score[s] += 1;`],
  ["a bucket poured into a list and popped", "groups", `
todo.extend(groups[g])
x = todo.pop()
total[x] = 1`],
  ["grouping values by key", "byday", `
for day, task in tasks:
    byday[day].append(task)
for day in byday:
    for t in byday[day]:
        done[t] = True`],
  ["frequency buckets read from the top", "buckets", `
freq[n] += 1
buckets[c].append(n)
for num in buckets[i]:
    res.append(num)`],
  ["a loop name used again elsewhere", "groups", `
for i in range(3):
    print(len(groups[i]))
for i in groups[g]:
    score[i] += 1`],
  ["buckets flattened under a loop name that picked them", "groups", `
for i in range(3):
    flat.extend(groups[i])
for i in flat:
    print(i)`],
  ["offline queries answered from a prefix table", "ends", `
for i in range(n):
    for l in ends[i]:
        ans[l] = pre[i] - pre[l]`],
  ["a table only read at the index and the item", "ends", `
for l in ends[i]:
    best = best + pre[i] - pre[l]`],
];

const NEIGHBOURS: Case[] = [
  ["a C++ work list filled at its front", "adj", `
int u = dq.front(); dq.pop_front();
for (int v : adj[u]) {
    if (!seen[v]) dq.emplace_front(v);`],
  ["a Java deque taken from and offered to by end", "adj", `
int u = dq.pollFirst();
for (int v : adj.get(u)) {
    if (!seen[v]) dq.offerLast(v);`],
  ["breadth-first search with a queue", "adj", `
u = q.popleft()
for v in adj[u]:
    if v not in seen:
        seen.add(v)
        q.append(v)`],
  ["a search one level at a time", "adj", `
for u in frontier:
    for v in adj[u]:
        nxt.append(v)
frontier = nxt`],
  ["recursion that renames its parameter", "graph", `
def visit(node):
    for nxt in graph[node]:
        visit(nxt)`, ["visit"]],
  ["a recursive method", "adj", `
def dfs(self, u):
    for v in self.adj[u]:
        self.dfs(v)`, ["dfs"]],
  ["a directed graph that is only built", "adj", `
for u, v, w in roads:
    adj[u].append((v, w))
print([len(row) for row in adj])`],
  ["a table read at both ends", "adj", `
for v in adj[u]:
    total[u] += total[v]`],
  ["Dijkstra with a binary heap", "graph", `
d, u = heapq.heappop(heap)
for v, w in graph.get(u, []):
    heapq.heappush(heap, (d + w, v))`],
  ["an undirected graph being built", "adj", `
for a, b in connections:
    adj[a].append(b)
    adj[b].append(a)`],
  ["C++ recursion", "g", `
void walk(int node) {
for (int to : g[node]) walk(to);`, ["walk"]],
  ["C++ queue", "adj", `
int u = q.front(); q.pop();
for (int v : adj[u]) q.push(v);`],
  ["C++ priority queue of pairs", "adj", `
auto [d, u] = pq.top(); pq.pop();
for (auto [v, w] : adj[u]) {
pq.push({d + w, v});`],
  ["Java queue", "adj", `
int u = q.poll();
for (int v : adj.get(u)) {
q.add(v);`],
  ["Java priority queue of arrays", "adj", `
int[] cur = pq.poll();
int u = cur[1];
for (int[] e : adj.get(u)) {
int to = e[0];
pq.add(new int[]{cur[0] + e[1], to});`],
  ["own calls inside max", "adj", `
def height(u):
    for v in adj[u]:
        best = max(best, height(v) + 1)`, ["height"]],
  ["own calls inside sum of a generator", "adj", `
def count(u):
    return 1 + sum(count(v) for v in adj[u])`, ["count"]],
  ["an own call as a condition", "adj", `
def dfs(u):
    for v in adj[u]:
        if (dfs(v)):
            return True`, ["dfs"]],
  ["a later argument after a nested call with commas", "adj", `
def walk(depth, u):
    for v in adj[u]:
        walk(max(depth, 0), v)`, ["walk"]],
  ["the far end of a C++ pair handed on", "adj", `
void dfs(int u) {
for (auto& p : adj[u]) dfs(p.first);`, ["dfs"]],
  ["the far end of a Java array handed on", "adj", `
void dfs(int u) {
for (int[] e : adj.get(u)) {
dfs(e[0]);`, ["dfs"]],
  ["a braceless loop whose else is on the next line", "adj", `
void dfs(int u) {
for (int v : adj[u])
    if (seen[v]) skips++;
    else dfs(v);`, ["dfs"]],
  ["a loop with a brace and a slash in its strings", "adj", `
for (int v : adj[u]) {
log("} // not a comment");
q.push(v);
}
u = q.front();`],
  ["only built, from the two ends of each record", "adj", `
for (int[] e : edges) { adj[e[0]].add(e[1]); adj[e[1]].add(e[0]); }
System.out.println(adj[1].size());`],
  ["only built, both ways on separate lines", "adj", `
for e in edges:
    adj[e[0]].append(e[1])
    adj[e[1]].append(e[0])`],
  ["only built, both ways in a C++ pair", "adj", `
for (auto& e : edges) {
adj[e.first].push_back(e.second);
adj[e.second].push_back(e.first);`],
  ["smallest neighbour taken out as it is walked", "adj", `
for a, b in tickets:
    adj[a].append(b)
while stack:
    u = stack[-1]
    if adj[u]:
        v = min(adj[u])
        adj[u].remove(v)
        stack.append(v)`],
  ["Java degrees compared while building both ways", "adj", `
for (int[] e : edges) {
adj.get(e[0]).add(e[1]);
adj.get(e[1]).add(e[0]);
}
for (int i = 0; i < n; i++) best = Math.max(best, adj.get(i).size());`],
];

const QUERIES: Case[] = [
  ["prefix sums read at both ends", "queries", `
for l, r in queries:
    print(pre[r] - pre[l])`],
  ["both ends and a table handed to one function", "queries", `
def total(lo, hi, pre):
    return pre[hi] - pre[lo]
for lo, hi in queries:
    print(total(lo, hi, pre))`, ["total"]],
  ["one function asked about each end", "queries", `
for l, r in queries:
    print(query(r) - query(l))`, ["query"]],
  ["a difference array", "updates", `
for l, r in updates:
    diff[l] += 1
    diff[r] -= 1`],
  ["swaps written as a tuple", "swaps", `
for i, j in swaps:
    a[i], a[j] = a[j], a[i]`],
  ["Java swaps through a temporary", "swaps", `
for (int[] s : swaps) {
int i = s[0], j = s[1];
int t = a[i];
a[i] = a[j];
a[j] = t;`],
  ["a sorting network", "pairs", `
for i, j in pairs:
    if a[i] > a[j]:
        a[i], a[j] = a[j], a[i]`],
  ["a swap inside a function", "swaps", `
def swap(i, j):
    a[i], a[j] = a[j], a[i]
for x, y in swaps:
    swap(x, y)`, ["swap"]],
  ["tasks grouped by day", "tasks", `
for day, task in tasks:
    byday[day].append(task)
for t in byday[today]:
    done[t] = True`],
  ["characters compared at both ends", "queries", `
for l, r in queries:
    if s[l] == s[r]:
        hits += 1`],
  ["a bound checked and nothing written", "queries", `
for l, r in queries:
    print(pre[l] + k <= pre[r])`],
  ["moves written on a board whose diagonal is checked", "moves", `
for r, c in moves:
    board[r][c] = 1
for i in range(n):
    if board[i][i] == 1:
        hits += 1`],
  ["cells written and then compared across the diagonal", "cells", `
for x, y in cells:
    m[x][y] = 1
for i in range(n):
    for j in range(n):
        if m[i][j] != m[j][i]:
            bad = True`],
  ["a matrix multiplied into another", "cells", `
for x, y in cells:
    m[x][y] = 1
for i in range(n):
    for k in range(n):
        for j in range(n):
            res[i][j] += m[i][k] * m[k][j]`],
  ["cells marked from a list of coordinates", "cells", `
for r, c in cells:
    grid[r][c] = 1`],
  ["two checks that are never linked", "pairs", `
for a, b in pairs:
    print(check(a), check(b))`, ["check"]],
  // Written like any lookup table. Only a run that steps along it makes its records edges.
  ["a parent recorded per child", "edges", `
for u, v in edges:
    parent[v] = u`],
];

const EDGES: Case[] = [
  ["both directions appended", "edges", `
for u, v in edges:
    adj[u].append(v)
    adj[v].append(u)`],
  ["one direction, then walked", "edges", `
for a, b in edges:
    adj[a].append(b)
u = q.popleft()
for v in adj[u]:
    q.append(v)`],
  ["union-find on the roots", "edges", `
for a, b in edges:
    ra, rb = find(a), find(b)
    if ra != rb:
        parent[ra] = rb`, ["find"]],
  ["union-find inside a function", "edges", `
def union(x, y):
    parent[find(x)] = find(y)
for a, b in edges:
    union(a, b)`, ["union", "find"]],
  ["Java union-find", "edges", `
static void union(int x, int y) {
int rx = find(x);
int ry = find(y);
parent[rx] = ry;
for (int[] e : edges) {
union(e[0], e[1]);`, ["union", "find"]],
  ["C++ union-find on a record", "edges", `
for (auto& e : edges) {
int a = find(e[0]), b = find(e[1]);
if (a == b) { cycle = e; break; }
par[b] = a;`, ["find"]],
  ["relaxing distances", "edges", `
for u, v, w in edges:
    if dist[u] + w < dist[v]:
        dist[v] = dist[u] + w`],
  ["relaxing through a name", "edges", `
for u, v, w in edges:
    nd = dist[u] + w
    if nd < dist[v]:
        dist[v] = nd`],
  ["colouring the far end", "edges", `
for a, b in edges:
    colour[b] = 1 - colour[a]`],
  ["a matrix filled both ways", "edges", `
for a, b in edges:
    g[a][b] = 1
    g[b][a] = 1`],
  ["a matrix closed over a middle vertex", "edges", `
for u, v, w in edges:
    d[u][v] = w
for k in range(n):
    for i in range(n):
        for j in range(n):
            d[i][j] = min(d[i][j], d[i][k] + d[k][j])`],
];

for (const [what, list, text, calls] of BUCKETS) {
  test(`rows are not neighbour lists: ${what}`, () => assert.equal(rows(list, text, calls), false));
}
for (const [what, list, text, calls] of NEIGHBOURS) {
  test(`rows are neighbour lists: ${what}`, () => assert.equal(rows(list, text, calls), true));
}
for (const [what, list, text, calls] of QUERIES) {
  test(`records are not edges: ${what}`, () => assert.equal(records(list, text, calls), false));
}
for (const [what, list, text, calls] of EDGES) {
  test(`records are edges: ${what}`, () => assert.equal(records(list, text, calls), true));
}

// Comments, strings, layout and an outer loop say nothing about rows: each leaves the verdict alone.
const python = (text: string) => lang(text) === "python";
/** `extra` lines put first in the body of every loop that opens a block. */
const inBody = (text: string, extra: (indent: string) => string[]) => text.trim().split("\n").flatMap((line) => {
  const opens = /^(\s*)for\b.*(?::|\{)\s*$/.exec(line);
  return opens ? [line, ...extra(`${opens[1]}    `)] : [line];
}).join("\n");
const mutations: [string, (text: string, list: string) => string][] = [
  ["a comment at the margin", (t) => inBody(t, () => [python(t) ? "# as before }" : "// as before }"])],
  ["a string that is not indented", (t) => inBody(t, (i) => (python(t) ? [`${i}note = """`, "} for x in y:", `"""`] : [`${i}note = "} for (x : y) {";`]))],
  ["a brace in a character", (t) => (python(t) ? t : inBody(t, (i) => [`${i}close = '}';`, `${i}/* } */`]))],
  ["the brace on its own line", (t) => (python(t) ? t : t.replace(/^(\s*for\b.*\))\s*\{\s*$/gm, "$1\n{"))],
  ["its list bound by an outer loop", (t, list) => (python(t) ? `for ${list} in cases:\n${t.trim().split("\n").map((l) => `    ${l}`).join("\n")}` : `for (auto& ${list} : cases) {\n${t.trim()}\n}`)],
];
const judged: [Case[], (list: string, text: string, calls?: string[]) => boolean][] = [[BUCKETS, rows], [NEIGHBOURS, rows], [QUERIES, records], [EDGES, records]];
for (const [cases, verdict] of judged) {
  for (const [what, list, text, calls] of cases) {
    const is = verdict(list, text, calls);
    for (const [how, mutate] of mutations) {
      // A function cannot be defined inside a C++ or Java block, and a module's `def` is still found indented.
      if (how === "its list bound by an outer loop" && !python(text) && calls) continue;
      const changed = mutate(text, list);
      if (changed !== text) test(`same verdict with ${how}: ${what}`, () => assert.equal(verdict(list, changed, calls), is));
    }
  }
}

// A verdict must not turn on how the same thing is written.
const header = /\bfor\s+([A-Za-z_]\w*)\s+in\b/g;
const wrapped = (text: string, own: string[]) => own.reduce((t, f) => t.replace(new RegExp(`(?<![\\w$.])(?<!def )(?<!void )${f}\\(([^()\n]*)\\)(?!\\s*[:{])`, "g"), `max(0, ${f}($1))`), text);

for (const [what, list, text, calls] of [...BUCKETS, ...NEIGHBOURS]) {
  const is = NEIGHBOURS.some((c) => c[0] === what);
  const bound = [...new Set([...text.matchAll(header)].map((m) => m[1]))];
  if (bound.length) {
    // The same letter picking rows in a loop of its own says nothing about this one.
    const again = bound.map((v) => `\nfor ${v} in range(3):\n    print(len(${list}[${v}]))`).join("");
    test(`same verdict with an unrelated loop reusing its names: ${what}`, () => assert.equal(rows(list, `${text.trim()}${again}`, calls), is));
  }
  if (calls && wrapped(text, calls) !== text) test(`same verdict with its calls inside max: ${what}`, () => assert.equal(rows(list, wrapped(text, calls), calls), is));
}
