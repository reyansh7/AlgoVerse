import { test } from "node:test";
import assert from "node:assert/strict";
import { hiddenLabel, type ObjState } from "./replay.ts";

const list = (count: number, trunc?: boolean): ObjState => ({
  oid: 1,
  type: { name: "list", kind: "list" },
  kind: "list",
  items: Array.from({ length: count }, (_, i) => ({ t: "int", v: i })),
  entries: [],
  trunc,
});

test("a fully recorded container counts what is not shown", () => {
  assert.equal(hiddenLabel(list(60), 60, 48), "+12");
  assert.equal(hiddenLabel(list(10), 10, 48), "");
});

test("a cut container never states a count it does not know", () => {
  assert.equal(hiddenLabel(list(1000, true), 1000, 48), "+ more");
  assert.equal(hiddenLabel(list(3, true), 3, 48), "+ more");
});