import assert from "node:assert/strict";
import { test } from "node:test";
import { gzipSync } from "node:zlib";
import { readFileText } from "./source";

const file = (name: string, bytes: Uint8Array) => new File([bytes], name);

test("a compressed recording that unpacks past the limit is refused", async () => {
  const bomb = file("run.avtrace.gz", gzipSync(Buffer.alloc(1_000_000)));
  await assert.rejects(readFileText(bomb, 100_000), /was not opened/);
});

test("a recording within the limit is read, compressed or not", async () => {
  const text = "{\"k\":\"session\"}\n";
  assert.equal(await readFileText(file("run.avtrace.gz", gzipSync(text)), 100_000), text);
  assert.equal(await readFileText(file("run.avtrace", Buffer.from(text)), 100_000), text);
  await assert.rejects(readFileText(file("run.avtrace", Buffer.alloc(200_000)), 100_000), /was not opened/);
});
