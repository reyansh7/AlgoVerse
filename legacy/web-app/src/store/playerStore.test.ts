import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { usePlayerStore } from "@/store/playerStore";
import { usePlaybackStore } from "@/store/playback-store";
import { TraceRecorder } from "@/core/trace";

function tinyDoc() {
  const r = new TraceRecorder({
    algorithm: "clock_demo",
    language: "typescript",
    metadata: { initial: { array: [2, 1] } },
  });
  r.call("clock_demo");
  r.compare(0, 1, { values: [2, 1] });
  r.swap(0, 1);
  r.return("clock_demo", { value: [1, 2] });
  return r.toDocument();
}

describe("playerStore", () => {
  it("loads, seeks, and auto-pauses at the end", () => {
    const doc = tinyDoc();
    usePlayerStore.getState().load(doc);
    const loaded = usePlayerStore.getState();
    assert.equal(loaded.frames.length, doc.events.length);
    assert.equal(loaded.currentStep, 0);
    assert.equal(loaded.isPlaying, false);

    loaded.play();
    assert.equal(usePlayerStore.getState().isPlaying, true);

    loaded.jump(doc.events.length - 1);
    const atEnd = usePlayerStore.getState();
    assert.equal(atEnd.currentStep, doc.events.length - 1);
    assert.equal(atEnd.isPlaying, false);

    atEnd.restart();
    assert.equal(usePlayerStore.getState().currentStep, 0);

    usePlayerStore.getState().clear();
    assert.equal(usePlayerStore.getState().frames.length, 0);
  });

  it("next() pauses when the last frame is reached while playing", () => {
    usePlayerStore.getState().load(tinyDoc());
    usePlayerStore.getState().play();
    const last = usePlayerStore.getState().frames.length - 1;
    usePlayerStore.getState().jump(last - 1);
    usePlayerStore.getState().play();
    usePlayerStore.getState().next();
    const s = usePlayerStore.getState();
    assert.equal(s.currentStep, last);
    assert.equal(s.isPlaying, false);
  });
});

describe("playback-store", () => {
  it("runs bubble-sort and seeks backward by index", () => {
    const timeline = usePlaybackStore.getState().run("bubble-sort", {
      array: [3, 1, 2],
    });
    assert.ok(timeline.states.length > 2);
    const last = timeline.states[timeline.states.length - 1]!;
    assert.deepEqual(last.structures.array, [1, 2, 3]);

    usePlaybackStore.getState().jump(timeline.states.length - 1);
    usePlaybackStore.getState().prev();
    const s = usePlaybackStore.getState();
    assert.equal(s.currentStep, timeline.states.length - 2);
    assert.equal(s.isPlaying, false);
    usePlaybackStore.getState().setSpeed(2);
    assert.equal(usePlaybackStore.getState().speed, 2);
  });
});
