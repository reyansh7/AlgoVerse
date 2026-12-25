/** A panel's title and note share one line above it: they never run into each other or past the panel. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { fitHeader, NOTE_PX, TITLE_PX } from "./marks";

const width = (h: { title: string; note?: string }) => h.title.length * TITLE_PX + (h.note ? 12 + h.note.length * NOTE_PX : 0);
const notes = [undefined, "slot 0 unused", "20 items, 0 in view around the active one", "14 of 40 vertices, around the active one", "slot 0 has no edge, so it is not drawn as a vertex"];

test("a header fits its panel at every width", () => {
  for (const title of ["Tree in a list · tg", "References · tmn", "Graph · adj", "List · a_rather_long_variable_name"]) {
    for (const note of notes) {
      for (let w = 70; w <= 800; w += 13) {
        const fit = fitHeader(title, note, w);
        assert.ok(width(fit) <= w + 0.5, `${w}px: "${fit.title}" + "${fit.note}" is ${width(fit)}px`);
        assert.ok(fit.title.length >= 2, "something of the title stays");
      }
    }
  }
});

test("a header with room keeps both as written", () => {
  assert.deepEqual(fitHeader("Graph · adj", "slot 0 unused", 600), { title: "Graph · adj", note: "slot 0 unused" });
});

test("a count of what is out of view is shortened, not dropped", () => {
  for (const w of [150, 200, 260]) {
    assert.match(fitHeader("Tree in a list · tg", "20 items, 4 in view around the active one", w).note ?? "", /4\/20|4 in view/, `${w}px`);
    assert.match(fitHeader("Graph · adj", "14 of 40 vertices, around the active one", w).note ?? "", /14\/40|14 of 40/, `${w}px`);
  }
});

test("when a title is too long, the variable's name outlasts the kind of structure", () => {
  for (const w of [110, 150, 200]) {
    const fit = fitHeader("References · tcnt", "20 items, 5 in view around the active one", w);
    assert.ok(fit.title.endsWith("tcnt"), `${w}px: ${fit.title}`);
  }
});
