import assert from "node:assert/strict";
import { test } from "node:test";
import { isUnreachable } from "./source";

test("a failed fetch is the hub being down, and an HTTP status is not", () => {
  assert.equal(isUnreachable(new TypeError("Failed to fetch")), true);
  assert.equal(isUnreachable(new Error("connect ECONNREFUSED 127.0.0.1:8765")), true);
  assert.equal(isUnreachable(new Error("HTTP 404")), false);
  assert.equal(isUnreachable(new Error("stream closed")), false);
});
