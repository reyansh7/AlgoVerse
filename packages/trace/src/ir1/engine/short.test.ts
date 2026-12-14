import assert from "node:assert/strict";
import { test } from "node:test";
import { short } from "./layout";
import type { ObjState, State } from "../replay";
import type { ObjKind, TypeRef } from "../types";

const typ = (kind: ObjKind): TypeRef => ({ name: kind, module: "builtins", kind });

function obj(partial: Pick<ObjState, "oid" | "kind"> & Partial<ObjState>): ObjState {
  return { type: typ(partial.kind as ObjKind), items: [], entries: [], ...partial };
}

function state(objects: ObjState[]): State {
  return { seq: 0, objects: new Map(objects.map((o) => [o.oid, o])) } as State;
}

test("a nested list shows the shared object's current items", () => {
  const s = state([
    obj({ oid: 1, kind: "list", items: [{ t: "int", v: 1 }, { t: "int", v: 2 }, { t: "int", v: 3 }] }),
    obj({ oid: 2, kind: "list", items: [{ t: "ref", oid: 1 }] }),
    obj({ oid: 3, kind: "dict", entries: [[{ t: "str", v: "n" }, { t: "ref", oid: 1 }]] }),
  ]);
  assert.equal(short(s, { t: "ref", oid: 1 }, 12), "[1, 2, 3]");
  assert.equal(short(s, { t: "ref", oid: 2 }, 16), "[[1, 2, 3]]");
  assert.equal(short(s, { t: "ref", oid: 3 }, 18), "{\"n\": [1, 2, 3]}");
});

test("a cycle does not expand forever", () => {
  const s = state([
    obj({ oid: 1, kind: "list", items: [{ t: "ref", oid: 1 }] }),
  ]);
  assert.equal(short(s, { t: "ref", oid: 1 }, 16), "[[…]]");
});
