/** Panel notes ("detached node", counts, ...) stay inside the drawing and clear of the panel title, at every sampled step. */
import { test, expect, type Page } from "@playwright/test";
import { join } from "node:path";
import { openRun, root, stopHub } from "./helpers";

const SCRIPTS = [
  "examples/m4/tree_insert.py",
  "examples/m5/linked_list.py",
  "examples/m5/graph_dfs.py",
  "examples/m4/structures_tour.py",
  "examples/m4/table_fill.py",
];

let notesSeen = 0;

/** The "N detached node(s) not drawn" footnote must sit inside its card and clear of every drawn node and label. */
async function overlaps(page: Page): Promise<string[]> {
  const r = await page.evaluate(() => {
    const bad: string[] = [];
    let notes = 0;
    const hit = (a: DOMRect, b: DOMRect) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
    for (const svg of document.querySelectorAll<SVGSVGElement>('svg[data-renderer="svg"]')) {
      for (const note of svg.querySelectorAll<SVGTextElement>('text[data-id^="more:"]')) {
        notes++;
        const panel = note.getAttribute("data-panel");
        const n = note.getBoundingClientRect();
        const id = `${panel}: "${note.textContent}"`;
        const card = svg.querySelector(`g.m-panel[data-panel="${panel}"] rect.m-card`)?.getBoundingClientRect();
        if (!card) { bad.push(`no card, ${id}`); continue; }
        if (n.left < card.left - 1 || n.right > card.right + 1 || n.top < card.top - 1 || n.bottom > card.bottom + 1) bad.push(`outside its card, ${id}`);
        for (const other of svg.querySelectorAll<SVGGraphicsElement>(`.m[data-panel="${panel}"]`)) {
          if (other === note) continue;
          if (hit(n, other.getBoundingClientRect())) bad.push(`over ${other.getAttribute("data-id")}, ${id}`);
        }
      }
    }
    return { bad, notes };
  });
  notesSeen += r.notes;
  return r.bad;
}

for (const script of SCRIPTS) {
  test(`footnotes clear of title and edge: ${script}`, async ({ page }) => {
    const run = await openRun(page, join(root, script), "detail=semantic");
    try {
      expect(await run.exited).toBe(0);
      await expect(page.getByTestId("status")).toHaveText("Local session", { timeout: 20_000 });
      await page.getByTestId("play").click();
      const total = Number((await page.getByTestId("counter").textContent())!.match(/\/ (\d+)/)![1]);
      for (let k = 1; k <= 8; k++) {
        await page.getByTestId("scrubber").fill(String(Math.max(0, Math.round((total - 1) * k / 8))));
        await page.waitForTimeout(450);
        expect(await overlaps(page), `step sample ${k}/8`).toEqual([]);
      }
    } finally {
      stopHub(run);
    }
  });
}

test.afterAll(() => {
  expect(notesSeen, "the check saw at least one panel note").toBeGreaterThan(0);
});
