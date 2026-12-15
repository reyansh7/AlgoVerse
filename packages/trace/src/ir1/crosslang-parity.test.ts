/**
 * Cross-language scene parity: equivalent observable programs must share a
 * planner (array/structures), not fall to generic for one language because of
 * binding shape (e.g. C++ vector opaque on enter, bound later via var.set).
 */
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { analyse } from "./semantics";
import { IrStream } from "./stream";
import type { AvtraceLine, IrEvent } from "./types";

function ev(seq: number, rest: Record<string, unknown>): AvtraceLine {
  return { seq, t: seq, p: "observed", ...rest } as AvtraceLine;
}

function stream(lines: AvtraceLine[]): IrStream {
  const s = new IrStream();
  const header: AvtraceLine = {
    seq: 0, k: "session", schema: "algoverse.ir", version: "1.0", session: "parity", created: "2026-01-01T00:00:00Z",
    producer: { lang: "cpp", runtime: "test", adapter: "test", adapter_version: "0", backend: "test" },
    clock: { unit: "ns", kind: "monotonic" },
  };
  assert.ok(s.push(header));
  for (const line of lines) assert.ok(s.push(line), s.problems.join("; "));
  return s;
}

function loadNdjson(path: string): IrStream {
  const s = new IrStream();
  assert.ok(s.pushText(readFileSync(path, "utf8")), s.problems.join("; "));
  return s;
}

/** Synthetic Jump-like IR: numeric list bound by var.set (C++ shape), not frame.enter arg. */
function jumpLikeBoundLater(): IrStream {
  let seq = 1;
  const int = (v: number) => ({ t: "int" as const, v });
  const ref = (oid: number) => ({ t: "ref" as const, oid });
  const items = [2, 3, 1, 1, 4].map(int);
  const src = "int jump(std::vector<int> a) {\n  int end = 0, far = 0, jumps = 0;\n  for (int i = 0; i + 1 < (int)a.size(); ++i) {\n    far = std::max(far, i + a[i]);\n    if (i == end) { ++jumps; end = far; }\n  }\n  return jumps;\n}\n";
  return stream([
    ev(seq++, { k: "source", fid: 1, path: "jump.cpp", sha256: "0", lang: "cpp", text: src }),
    ev(seq++, { k: "obj.new", oid: 1, gen: 1, type: { name: "vector", kind: "list" }, snap: { kind: "list", len: 5, items } }),
    ev(seq++, { k: "frame.enter", fr: 1, lane: 0, fn: { name: "jump", fid: 1, line: 1 }, args: [{ name: "a", v: { t: "opaque", type: "vector" } }] }),
    ev(seq++, { k: "var.set", fr: 1, name: "a", scope: "local", v: ref(1), loc: { f: 1, l: 1 } }),
    ev(seq++, { k: "var.set", fr: 1, name: "end", scope: "local", v: { t: "none" }, loc: { f: 1, l: 1 } }),
    ev(seq++, { k: "var.set", fr: 1, name: "end", scope: "local", v: int(0), loc: { f: 1, l: 2 } }),
    ev(seq++, { k: "var.set", fr: 1, name: "far", scope: "local", v: int(0), loc: { f: 1, l: 2 } }),
    ev(seq++, { k: "line", fr: 1, loc: { f: 1, l: 4 } }),
    ev(seq++, { k: "var.set", fr: 1, name: "far", scope: "local", v: int(2), loc: { f: 1, l: 4 } }),
    ev(seq++, { k: "session.end", outcome: "return", complete: true, events: seq - 1, dropped: 0, exit_code: 0 }),
  ]);
}

test("a numeric list bound after enter uses the array planner, not generic", () => {
  const a = analyse(jumpLikeBoundLater());
  assert.equal(a.scene, "array", `scene=${a.scene}`);
  assert.equal(a.steps.some((st) => /None/.test(st.sentence || "")), false);
  assert.ok(a.steps.some((st) => /far becomes|far =|Start · 5/.test(st.sentence || "")), a.steps.map((st) => st.sentence).join(" | "));
});

test("generic narration skips unread none locals", () => {
  let seq = 1;
  const s = stream([
    ev(seq++, { k: "source", fid: 1, path: "t.cpp", sha256: "0", lang: "cpp", text: "int f() {\n  int end = 0;\n  return end;\n}\n" }),
    ev(seq++, { k: "frame.enter", fr: 1, lane: 0, fn: { name: "f", fid: 1, line: 1 }, args: [] }),
    ev(seq++, { k: "var.set", fr: 1, name: "end", scope: "local", v: { t: "none" }, loc: { f: 1, l: 1 } }),
    ev(seq++, { k: "var.set", fr: 1, name: "end", scope: "local", v: { t: "int", v: 0 }, loc: { f: 1, l: 2 } }),
    ev(seq++, { k: "session.end", outcome: "return", complete: true, events: seq - 1, dropped: 0 }),
  ]);
  const a = analyse(s);
  assert.equal(a.scene, "generic");
  assert.equal(a.steps.filter((st) => st.sentence === "end = None").length, 0);
  assert.ok(a.steps.some((st) => /end/.test(st.sentence || "") && /0/.test(st.sentence || "")), a.steps.map((st) => st.sentence).join(" | "));
});

const FIXTURES = [
  ["/tmp/av-visual/py.avtrace", "py"],
  ["/tmp/av-visual/cpp.avtrace", "cpp"],
  ["/tmp/av-visual/java.avtrace", "java"],
] as const;

test("recorded Jump Game II traces share the array scene across languages", { skip: !FIXTURES.every(([p]) => existsSync(p)) }, () => {
  const scenes = FIXTURES.map(([path, lang]) => {
    const a = analyse(loadNdjson(path));
    return { lang, scene: a.scene, none: a.steps.filter((st) => /None/.test(st.sentence || "")).length };
  });
  for (const row of scenes) {
    assert.equal(row.scene, "array", JSON.stringify(row));
    assert.equal(row.none, 0, JSON.stringify(row));
  }
});

/** Renamed variables + nested list: still array scene when the outer list is numeric. */
test("renamed bound numeric input stays on the array planner", () => {
  let seq = 1;
  const int = (v: number) => ({ t: "int" as const, v });
  const ref = (oid: number) => ({ t: "ref" as const, oid });
  const s = stream([
    ev(seq++, { k: "source", fid: 1, path: "scan.cpp", sha256: "0", lang: "cpp", text: "int scan(std::vector<int> xs) {\n  int lo = 0;\n  return xs[lo];\n}\n" }),
    ev(seq++, { k: "obj.new", oid: 1, gen: 1, type: { name: "vector", kind: "list" }, snap: { kind: "list", len: 3, items: [int(9), int(1), int(4)] } }),
    ev(seq++, { k: "frame.enter", fr: 1, lane: 0, fn: { name: "scan", fid: 1, line: 1 }, args: [{ name: "xs", v: { t: "opaque", type: "vector" } }] }),
    ev(seq++, { k: "var.set", fr: 1, name: "xs", scope: "local", v: ref(1), loc: { f: 1, l: 1 } }),
    ev(seq++, { k: "var.set", fr: 1, name: "lo", scope: "local", v: int(0), loc: { f: 1, l: 2 } }),
    ev(seq++, { k: "session.end", outcome: "return", complete: true, events: seq - 1, dropped: 0 }),
  ]);
  const a = analyse(s);
  assert.equal(a.scene, "array");
});

const CROSSLANG_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "../../fixtures/crosslang");
const CROSSLANG_STEMS: { stem: string; scene: string; langs: string[] }[] = [
  { stem: "maxscan", scene: "array", langs: ["py", "cpp", "java"] },
  { stem: "binsearch", scene: "array", langs: ["py", "cpp", "java"] },
  { stem: "fib", scene: "structures", langs: ["py", "cpp", "java"] },
  { stem: "paths", scene: "structures", langs: ["py", "cpp", "java"] },
  { stem: "bfs", scene: "structures", langs: ["py", "cpp", "java"] },
  { stem: "bfs_map", scene: "structures", langs: ["py", "cpp", "java"] },
  { stem: "freq", scene: "structures", langs: ["py", "cpp", "java"] },
  { stem: "alias", scene: "structures", langs: ["py", "cpp", "java"] },
  { stem: "strwindow", scene: "structures", langs: ["py", "cpp", "java"] },
  { stem: "negative_scalar", scene: "generic", langs: ["py", "cpp", "java"] },
  { stem: "heldout-twosum", scene: "array", langs: ["py", "cpp", "java"] },
  { stem: "maxscan_renamed", scene: "array", langs: ["py"] },
  { stem: "maxscan_alt", scene: "array", langs: ["py"] },
];

test("recorded cross-lang suite shares dump-plans scene per stem", () => {
  const missing = CROSSLANG_STEMS.flatMap((row) =>
    row.langs.filter((lang) => !existsSync(`${CROSSLANG_DIR}/${row.stem}-${lang}.avtrace`))
      .map((lang) => `${row.stem}-${lang}.avtrace`));
  // Fixtures are committed under packages/trace/fixtures/crosslang — missing
  // files are a hard failure (silent skip previously hid language skew).
  assert.equal(
    missing.length,
    0,
    `cross-lang fixtures missing under ${CROSSLANG_DIR}: ${missing.slice(0, 8).join(", ")}`
      + (missing.length > 8 ? ` (+${missing.length - 8} more)` : "")
      + "; regenerate via benchmarks/crosslang/README.md",
  );
  for (const row of CROSSLANG_STEMS) {
    const scenes = row.langs.map((lang) => {
      const a = analyse(loadNdjson(`${CROSSLANG_DIR}/${row.stem}-${lang}.avtrace`));
      return { lang, scene: a.scene, steps: a.steps.length, panels: a.engine?.panels?.map((p) => p.kind) };
    });
    for (const s of scenes) assert.equal(s.scene, row.scene, JSON.stringify({ stem: row.stem, ...s }));
    const distinct = new Set(scenes.map((s) => s.scene));
    assert.equal(distinct.size, 1, JSON.stringify({ stem: row.stem, scenes }));
    if (row.stem === "bfs" || row.stem === "bfs_map") {
      for (const s of scenes) {
        assert.ok(s.panels?.includes("graph"), JSON.stringify({ stem: row.stem, ...s }));
      }
    }
  }
});

/** Non-numeric working list + string input must stay generic (not steal structures). */
test("string input with a non-numeric working list stays generic", () => {
  let seq = 1;
  const ref = (oid: number) => ({ t: "ref" as const, oid });
  const s = stream([
    ev(seq++, { k: "source", fid: 1, path: "runs.py", sha256: "0", lang: "python", text: "def runs(text):\n  out = []\n  out.append((text[0], 1))\n  return out\n" }),
    ev(seq++, { k: "obj.new", oid: 1, gen: 1, type: { name: "list", kind: "list" }, snap: { kind: "list", len: 0, items: [] } }),
    ev(seq++, { k: "obj.new", oid: 2, gen: 1, type: { name: "tuple", kind: "tuple" }, snap: { kind: "tuple", len: 2, items: [{ t: "str", v: "a" }, { t: "int", v: 1 }] } }),
    ev(seq++, { k: "frame.enter", fr: 1, lane: 0, fn: { name: "runs", fid: 1, line: 1 }, args: [{ name: "text", v: { t: "str", v: "aa", len: 2 } }] }),
    ev(seq++, { k: "var.set", fr: 1, name: "out", scope: "local", v: ref(1), loc: { f: 1, l: 2 } }),
    ev(seq++, { k: "obj.mut", fr: 1, oid: 1, op: "append", v: ref(2), loc: { f: 1, l: 3 } }),
    ev(seq++, { k: "session.end", outcome: "return", complete: true, events: seq - 1, dropped: 0 }),
  ]);
  const a = analyse(s);
  assert.equal(a.scene, "generic", a.scene);
});
