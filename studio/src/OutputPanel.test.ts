import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readable } from "./OutputPanel";

describe("readable", () => {
  it("turns CRLF and lone CR into line breaks, and nothing else", () => {
    assert.equal(readable("a\r\nb\rc\nd"), "a\nb\nc\nd");
  });

  it("removes terminal colour and cursor codes", () => {
    assert.equal(readable("\x1b[31mred\x1b[0m \x1b[1;32mok\x1b[0m"), "red ok");
  });

  it("leaves markup and ordinary text untouched (it is only ever drawn as text)", () => {
    const s = "<img src=x onerror=alert(1)> & tab\there";
    assert.equal(readable(s), s);
  });

  it("keeps non-ASCII text", () => {
    assert.equal(readable("h\u00e9llo \u2713"), "h\u00e9llo \u2713");
  });
});
