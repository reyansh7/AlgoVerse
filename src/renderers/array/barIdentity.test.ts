import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { detectSwap, nextBarIdentities } from "./barIdentity";

describe("barIdentity", () => {
  it("detects an exact two-index exchange", () => {
    assert.deepEqual(detectSwap([5, 4, 3], [4, 5, 3]), [0, 1]);
    assert.deepEqual(detectSwap([5, 4, 3], [5, 3, 4]), [1, 2]);
    assert.equal(detectSwap([5, 4, 3], [4, 5, 2]), null); // not an exchange
    assert.equal(detectSwap([1, 1], [1, 1]), null);
  });

  it("keeps identity across a swap so values travel", () => {
    const ids0 = nextBarIdentities([], null, [5, 4, 3], { reset: true });
    assert.deepEqual(ids0, ["bar-0", "bar-1", "bar-2"]);

    const ids1 = nextBarIdentities(ids0, [5, 4, 3], [4, 5, 3]);
    // Slot 0 now holds former slot-1 identity
    assert.deepEqual(ids1, ["bar-1", "bar-0", "bar-2"]);

    // Reverse stepping restores identities
    const idsBack = nextBarIdentities(ids1, [4, 5, 3], [5, 4, 3]);
    assert.deepEqual(idsBack, ["bar-0", "bar-1", "bar-2"]);
  });

  it("preserves slot identity for non-swap writes and duplicates", () => {
    const ids0 = nextBarIdentities([], null, [2, 2, 1], { reset: true });
    const ids1 = nextBarIdentities(ids0, [2, 2, 1], [2, 1, 1]); // write index 1
    assert.deepEqual(ids1, ids0);
  });

  it("resets identities when length changes or reset is requested", () => {
    const ids = nextBarIdentities(["a", "b"], [1, 2], [1, 2, 3]);
    assert.deepEqual(ids, ["bar-0", "bar-1", "bar-2"]);
    const scrub = nextBarIdentities(["x", "y"], [2, 1], [1, 2], {
      reset: true,
    });
    assert.deepEqual(scrub, ["bar-0", "bar-1"]);
  });
});
