/**
 * A change on the stage is told by a step of the line that made it.
 *
 * Checked over every recorded fixture, not one program: a change that first shows
 * under another line's sentence reads as that line's doing.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { IrStream } from "./stream";
import { analyse, engineOf } from "./semantics";
import { apply, emptyState, type State } from "./replay";

const DIR = new URL("../../fixtures/regress/", import.meta.url);
const CONTAINERS = new Set(["list", "dict", "set", "deque", "tuple"]);

/** Whether `oid` is drawn: a panel's object, or a container written inside one. */
function drawn(state: State, panels: ReadonlySet<number>, oid: number): boolean {
  if (panels.has(oid)) return true;
  if (!CONTAINERS.has(state.objects.get(oid)?.kind ?? "")) return false;
  return [...panels].some((p) => {
    const o = state.objects.get(p);
    return !!o && (o.items.some((v) => v.t === "ref" && v.oid === oid) || o.entries.some(([, v]) => v.t === "ref" && v.oid === oid));
  });
}

function strays(name: string) {
  const stream = new IrStream();
  stream.pushText(readFileSync(new URL(name, DIR), "utf8"));
  const engine = engineOf(analyse(stream));
  if (!engine) return [];
  const panels = new Set(engine.panels.flatMap((p) => p.oids));
  const state = emptyState();
  // An object's own fields filled in while it is being made are told by its making: either by its
  // constructor or by the line that allocates it.
  const building = new Map<number, number>(); // oid -> the seq its construction ends
  const fresh = new Set<number>(), open = new Map<number, number>();
  const sources = new Map([...stream.sources].map(([fid, s]) => [fid, (s.text ?? "").split("\n")]));
  const constructs = (fid: number, line: number) => /^\s*def\s+__init__\s*\(/.test(sources.get(fid)?.[line - 1] ?? "");
  for (const e of stream.events) {
    if (e.k === "obj.new") fresh.add(e.oid);
    if (e.k === "line") fresh.clear();
    if (e.k === "frame.enter" && constructs(e.fn.fid!, e.fn.line!)) for (const a of e.args ?? []) if (a.receiver && a.v.t === "ref") open.set(e.fr!, a.v.oid);
    if (e.k === "frame.exit" && open.has(e.fr!)) building.set(open.get(e.fr!)!, e.seq);
    if (e.k === "obj.mut" && fresh.has(e.oid) && !building.has(e.oid)) building.set(e.oid, -e.seq);
  }
  const out: string[] = [];
  let at = 0;
  for (const e of stream.events) {
    apply(state, e);
    if (e.k !== "obj.mut" || !drawn(state, panels, e.oid)) continue;
    // Where the event says it happened; else the running frame, which a suspended generator is not.
    const line = e.loc?.l ?? [...state.frames].reverse().find((f) => !f.suspended)?.line;
    if (line === undefined) continue;
    while (at < engine.steps.length && engine.steps[at].seq < e.seq) at++;
    const step = engine.steps[at];
    if (!step || step.line === line) continue;
    const made = building.get(e.oid);
    if (made !== undefined && (made < 0 || step.seq <= made)) continue;
    out.push(`seq ${e.seq} on line ${line} shows under line ${step.line}: "${step.sentence}"`);
  }
  return out;
}

test("a container changed inside a drawn one gets a step on its own line", () => {
  assert.deepEqual(strays("graph-adds.avtrace"), []);
});

test("no change to anything drawn first shows under another line's step, in any recorded run", () => {
  const bad = readdirSync(DIR).filter((f) => f.endsWith(".avtrace")).flatMap((f) => {
    const found = strays(f);
    return found.length ? [`${f}: ${found.length} (first: ${found[0]})`] : [];
  });
  assert.deepEqual(bad, []);
});
