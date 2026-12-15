/**
 * Cross-language semantic parity: equivalent observable programs must share a
 * planner (structures/generic), not fall to generic for one language because of
 * binding shape (e.g. C++ vector opaque on enter, bound later via var.set).
 *
 * Beyond scene: normalised ops, causal lines, relationships, checkpoint states.
 */
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { analyse, engineOf } from "./semantics";
import { IrStream } from "./stream";
import { Replay } from "./replay";
import type { AvtraceLine } from "./types";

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

function normLine(s: string): string {
  return s
    .replace(/\/\/.*$/, "").replace(/#.*$/, "")
    .replace(/\b(std::|Math\.|Integer\.|Arrays\.)/g, "")
    .replace(/\b(int|long|auto|var|final|const|let)\b/g, "")
    .replace(/[{};]/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
}

function semanticFingerprint(path: string, broken = false) {
  const stream = loadNdjson(path);
  const a = analyse(stream);
  const eng = engineOf(a);
  const ops = eng
    ? eng.steps.map((st) => {
        const op = st.op;
        const kind = op?.op ?? st.primitive;
        const vals = (op?.targets ?? []).map((t) => {
          const path = t.path?.map((p) => (typeof p === "number" ? String(p) : "?")).join(".") ?? "";
          return `${t.oid}${path ? `[${path}]` : ""}`;
        }).join(",");
        return `${kind}:${vals}`;
      })
    : a.steps.map((st) => `${st.tone}`);
  const causal: string[] = [];
  for (const st of a.steps) {
    if (st.fid === undefined || st.line === undefined) continue;
    const src = stream.sources.get(st.fid)?.text;
    if (!src) continue;
    const line = src.replace(/\r\n?/g, "\n").split("\n")[st.line - 1];
    if (line) causal.push(normLine(line));
  }
  const rels = eng
    ? eng.steps.flatMap((st) => st.hl.map(([id, role]) => `${role}:${id}`)).sort()
    : [];
  const mid = stream.events[Math.floor(stream.events.length / 2)];
  const state = mid ? new Replay(stream.events).seek(mid.seq) : null;
  const check = a.array?.oid !== undefined && state
    ? (state.objects.get(a.array.oid)?.items ?? []).map((v) => (v.t === "int" || v.t === "float" ? String(v.v) : v.t)).join(",")
    : a.engine?.panels?.map((p) => p.kind).sort().join(",") ?? a.scene;
  if (broken) {
    // Deliberate defect: drop compares and poison the first causal line.
    return {
      scene: a.scene,
      panels: (a.engine?.panels ?? []).map((p) => p.kind),
      ops: ops.filter((o) => !o.startsWith("compare:")),
      causal: causal.map((c, i) => (i === 0 ? `BROKEN ${c}` : c)),
      rels,
      check: `wrong:${check}`,
    };
  }
  return { scene: a.scene, panels: (a.engine?.panels ?? []).map((p) => p.kind), ops, causal, rels, check };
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

test("a numeric list bound after enter uses the Engine array planner, not generic", () => {
  const a = analyse(jumpLikeBoundLater());
  assert.equal(a.scene, "structures", `scene=${a.scene}`);
  assert.ok(a.engine?.panels.some((p) => p.kind === "array"), JSON.stringify(a.engine?.panels));
  assert.equal(a.steps.some((st) => /None/.test(st.sentence || "")), false);
  assert.ok(a.steps.length >= 2, a.steps.map((st) => st.sentence).join(" | "));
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

const CROSSLANG_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "../../fixtures/crosslang");
const JUMP_FIXTURES = [
  [`${CROSSLANG_DIR}/jump-py.avtrace`, "py"],
  [`${CROSSLANG_DIR}/jump-cpp.avtrace`, "cpp"],
  [`${CROSSLANG_DIR}/jump-java.avtrace`, "java"],
] as const;

test("recorded Jump Game II traces share the structures+array scene across languages", () => {
  const missing = JUMP_FIXTURES.filter(([p]) => !existsSync(p)).map(([p]) => p);
  assert.equal(
    missing.length,
    0,
    `Jump fixtures missing (fail loud): ${missing.join(", ")}; expected under ${CROSSLANG_DIR}`,
  );
  const scenes = JUMP_FIXTURES.map(([path, lang]) => {
    const a = analyse(loadNdjson(path));
    return {
      lang,
      scene: a.scene,
      panels: a.engine?.panels?.map((p) => p.kind),
      none: a.steps.filter((st) => /None/.test(st.sentence || "")).length,
    };
  });
  for (const row of scenes) {
    assert.equal(row.scene, "structures", JSON.stringify(row));
    assert.ok(row.panels?.includes("array"), JSON.stringify(row));
    assert.equal(row.none, 0, JSON.stringify(row));
  }
});

/** Renamed variables + nested list: still structures+array when the outer list is numeric. */
test("renamed bound numeric input stays on the Engine array planner", () => {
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
  assert.equal(a.scene, "structures");
  assert.ok(a.engine?.panels.some((p) => p.kind === "array"));
});

const CROSSLANG_STEMS: { stem: string; scene: string; langs: string[]; panel?: string }[] = [
  { stem: "maxscan", scene: "structures", langs: ["py", "cpp", "java"], panel: "array" },
  { stem: "binsearch", scene: "structures", langs: ["py", "cpp", "java"], panel: "array" },
  { stem: "fib", scene: "structures", langs: ["py", "cpp", "java"] },
  { stem: "paths", scene: "structures", langs: ["py", "cpp", "java"] },
  { stem: "bfs", scene: "structures", langs: ["py", "cpp", "java"], panel: "graph" },
  { stem: "bfs_map", scene: "structures", langs: ["py", "cpp", "java"], panel: "graph" },
  { stem: "freq", scene: "structures", langs: ["py", "cpp", "java"] },
  { stem: "alias", scene: "structures", langs: ["py", "cpp", "java"] },
  { stem: "strwindow", scene: "structures", langs: ["py", "cpp", "java"] },
  { stem: "negative_scalar", scene: "generic", langs: ["py", "cpp", "java"] },
  { stem: "heldout-twosum", scene: "structures", langs: ["py", "cpp", "java"], panel: "array" },
  { stem: "maxscan_renamed", scene: "structures", langs: ["py"], panel: "array" },
  { stem: "maxscan_alt", scene: "structures", langs: ["py"], panel: "array" },
];

test("recorded cross-lang suite shares dump-plans scene per stem", () => {
  const missing = CROSSLANG_STEMS.flatMap((row) =>
    row.langs.filter((lang) => !existsSync(`${CROSSLANG_DIR}/${row.stem}-${lang}.avtrace`))
      .map((lang) => `${row.stem}-${lang}.avtrace`));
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
    if (row.panel) {
      for (const s of scenes) {
        assert.ok(s.panels?.includes(row.panel), JSON.stringify({ stem: row.stem, ...s }));
      }
    }
  }
});

test("cross-lang maxscan semantic fingerprints agree; a broken variant fails", () => {
  const paths = ["py", "cpp", "java"].map((lang) => `${CROSSLANG_DIR}/maxscan-${lang}.avtrace`);
  for (const p of paths) assert.ok(existsSync(p), `missing ${p}`);
  const fps = paths.map((p) => semanticFingerprint(p));
  assert.equal(fps[0]!.scene, "structures");
  const kinds = (ops: string[]) => ops.map((o) => o.split(":")[0]!).filter((k) => k && k !== "none" && k !== "highlight");
  const bag = (xs: string[]) => [...xs].sort().join("|");
  for (const fp of fps.slice(1)) {
    assert.equal(fp.scene, fps[0]!.scene);
    assert.deepEqual([...fp.panels].sort(), [...fps[0]!.panels].sort(), "panels must match");
    // Adapter density differs (Python emits more branch compares); require shared op-kind multiset overlap.
    const a = kinds(fps[0]!.ops);
    const b = kinds(fp.ops);
    const shared = a.filter((k) => b.includes(k));
    assert.ok(shared.length / Math.max(a.length, b.length) >= 0.5, `op-kind overlap low: ${bag(a)} vs ${bag(b)}`);
    assert.ok(a.includes("compare") && b.includes("compare"), "each language must expose compares");
    assert.deepEqual(fp.check, fps[0]!.check, "checkpoint state must match");
  }
  for (const fp of fps) assert.ok(fp.causal.length > 0, "expected causal lines");
  const broken = semanticFingerprint(paths[0]!, true);
  assert.notDeepEqual(broken.ops, fps[0]!.ops, "broken variant must drop compares");
  assert.notEqual(broken.causal[0], fps[0]!.causal[0], "broken variant must poison causal line");
  assert.notEqual(broken.check, fps[0]!.check, "broken variant must alter checkpoint");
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
