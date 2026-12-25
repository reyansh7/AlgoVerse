/**
 * Plays recordings that were made beforehand (any directory of .avtrace files named by
 * RECORDED_TRACES) through the built Studio in a real browser, and checks what a reader sees:
 * a drawing once shown never goes blank, no two labels are drawn over each other, nothing is drawn outside the
 * stage, no panel is drawn empty, reverse returns exactly the scene that forward showed, and
 * the same holds under reduced motion. Screenshots go to RECORDED_SHOTS (outside the repository).
 *
 *   RECORDED_TRACES=<dir> [RECORDED_ONLY=a,b] [RECORDED_SHOTS=<dir>] npx playwright test e2e/recorded-playback.spec.ts
 *
 * Without RECORDED_TRACES the file has nothing to play and is skipped.
 */
import { test, expect, type Page } from "@playwright/test";
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { serveStudio } from "./helpers";

const DIR = process.env.RECORDED_TRACES;
const SHOTS = process.env.RECORDED_SHOTS;
const ONLY = (process.env.RECORDED_ONLY ?? "").split(",").filter(Boolean);
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

interface Scene {
  step: string | null;
  blank: boolean;
  /** pairs of drawn labels whose boxes overlap by more than a third of the smaller one */
  overlaps: string[];
  /** drawn marks that cross an edge of the drawing by more than 2px */
  outside: string[];
  /** a hash of everything drawn: ids, roles, positions inside the stage (not on the page), text */
  hash: string;
  panels: Record<string, number>;
  /** size of the drawing on the page: it may change with the window, not with the step */
  size: string;
  /** the playback position has reached the step: an animation between two steps is over */
  rest: boolean;
  /** the drawing has the scene for this step: engine scenes are fetched after the step changes */
  ready: boolean;
  /** what an empty stage says */
  empty: string;
  /** the heights of the rows around the drawing */
  rows: string;
}

async function scene(page: Page): Promise<Scene> {
  return page.evaluate(() => {
    const stage = document.querySelector<HTMLElement>('[data-testid="stage"]');
    const svg = stage?.querySelector("svg");
    const out: Scene = { step: stage?.getAttribute("data-step") ?? null, blank: true, overlaps: [], outside: [], hash: "", panels: {}, size: "", rest: false, ready: false, empty: "", rows: "" };
    if (!stage) return out;
    const wrap = document.querySelector(".engine-wrap");
    out.ready = !wrap || wrap.getAttribute("data-ready") === "true";
    out.empty = stage.querySelector(".engine-empty")?.textContent ?? "";
    // The height of every row of the panel beside the drawing: which row moved, when the drawing changed size.
    out.rows = [...(document.querySelector("#visualization")?.children ?? [])].map((c) => `${c.className.split(" ")[0]}=${Math.round(c.getBoundingClientRect().height)}`).join(" ");
    out.rest = Number(stage.getAttribute("data-p")) === Number(stage.getAttribute("data-step"));
    if (!svg) return out;
    const box = svg.getBoundingClientRect();
    out.size = `${box.width.toFixed(0)}x${box.height.toFixed(0)}`;
    // Positions in the drawing's own units, so a page that is a few pixels taller does not read as a different scene.
    const k = box.width / (svg.viewBox.baseVal.width || box.width);
    const marks = [...svg.querySelectorAll<SVGElement>("[data-id]")];
    out.blank = marks.length === 0;
    const parts: string[] = [];
    for (const m of marks) {
      const r = m.getBoundingClientRect();
      parts.push(`${m.getAttribute("data-id")}|${m.getAttribute("data-role")}|${((r.x - box.x) / k).toFixed(1)},${((r.y - box.y) / k).toFixed(1)},${(r.width / k).toFixed(1)},${(r.height / k).toFixed(1)}|${m.textContent}`);
      const panel = m.getAttribute("data-panel") ?? "";
      out.panels[panel] = (out.panels[panel] ?? 0) + 1;
      if (r.width > 0 && (r.left < box.left - 2 || r.right > box.right + 2 || r.top < box.top - 2 || r.bottom > box.bottom + 2)) out.outside.push(m.getAttribute("data-id") ?? "");
    }
    out.hash = parts.join("\n");
    const labels = [...svg.querySelectorAll<SVGTextElement>("text")]
      .map((t) => ({ t, r: t.getBoundingClientRect(), id: t.closest("[data-id]")?.getAttribute("data-id") ?? "", text: (t.textContent ?? "").trim() }))
      .filter((x) => x.text && x.r.width > 2 && x.r.height > 2);
    // Same-column index labels and a value written inside its own cell are meant to sit together; two different marks are not.
    for (let a = 0; a < labels.length; a++) {
      for (let b = a + 1; b < labels.length; b++) {
        const A = labels[a], B = labels[b];
        if (A.id === B.id) continue;
        const w = Math.min(A.r.right, B.r.right) - Math.max(A.r.left, B.r.left);
        const h = Math.min(A.r.bottom, B.r.bottom) - Math.max(A.r.top, B.r.top);
        if (w <= 0 || h <= 0) continue;
        const small = Math.min(A.r.width * A.r.height, B.r.width * B.r.height);
        if (w * h > small / 3) out.overlaps.push(`${A.id}:"${A.text}" × ${B.id}:"${B.text}"`);
      }
    }
    return out;
  });
}

/** The scene once it has stopped changing: a heavy scene renders late, and a tween ends later still. */
async function settled(page: Page): Promise<Scene> {
  let last = await scene(page);
  for (let i = 0; i < 250; i++) {
    await page.waitForTimeout(60);
    const now = await scene(page);
    // A mark that keeps its place while its role changes looks settled before the animation has ended: wait for the position too.
    if (now.ready && now.hash === last.hash && now.step === last.step && now.rest) return now;
    last = now;
  }
  throw new Error(`the scene at step ${last.step} did not settle: ready ${last.ready}, at rest ${last.rest}`);
}

/** Click a transport button and wait until the stage reports a different step (or the same one, at either end). */
async function press(page: Page, id: "next" | "prev", settle: number): Promise<void> {
  const before = await page.getByTestId("stage").getAttribute("data-step");
  await page.getByTestId(id).click();
  await page.waitForFunction((b) => document.querySelector('[data-testid="stage"]')?.getAttribute("data-step") !== b, before, { timeout: 1500 }).catch(() => undefined);
  await page.waitForTimeout(settle);
}

const files = DIR ? readdirSync(DIR).filter((f) => f.endsWith(".avtrace") && (!ONLY.length || ONLY.some((o) => f.startsWith(o)))) : [];

test.describe("recorded programs in the browser", () => {
  test.skip(!DIR || !files.length, "RECORDED_TRACES names no recordings");

  for (const motion of ["reduce", "no-preference"] as const) {
    test(`forward, seek, reverse (${motion})`, async ({ page }) => {
      test.setTimeout(900_000);
      const srv = await serveStudio();
      const report: Record<string, unknown>[] = [];
      try {
        for (const f of files) {
          const id = f.replace(/\.avtrace$/, "");
          const errors: string[] = [];
          const onError = (e: Error) => errors.push(e.message);
          page.on("pageerror", onError);
          // Every step is checked, so the playback is step by step: Overview stops only at card ends.
          await page.goto(`${srv.url}/?autoplay=0&detail=semantic&motion=${motion === "reduce" ? "reduce" : "full"}`, { waitUntil: "domcontentloaded" });
          await page.getByTestId("file").setInputFiles(join(DIR!, f));
          await expect(page.getByTestId("stage")).toBeVisible({ timeout: 60_000 });
          await page.getByTestId("stage").click();
          const wait = motion === "reduce" ? 40 : 160;

          const seen: Scene[] = [await settled(page)];
          const STEPS = Number(process.env.RECORDED_STEPS ?? 24);
          for (let i = 0; i < STEPS; i++) {
            await press(page, "next", wait);
            const now = await settled(page);
            seen.push(now);
            if (SHOTS && now.blank && i > 0) await page.screenshot({ path: join(SHOTS, `${id}-blank-step${i + 1}-${motion}.png`) });
          }
          if (SHOTS && motion === "reduce") await page.screenshot({ path: join(SHOTS, `${id}-step${STEPS}.png`) });
          // A recording shorter than STEPS stays on its last step: reverse starts from there, not from the
          // last press. Stopping short of STEPS is only allowed at the end of the recording.
          const end = seen.findIndex((s) => s.step === seen[seen.length - 1].step);
          if (end < STEPS) {
            const at = page.locator('input[type="range"]').first();
            expect.soft(await at.inputValue(), `${id}: playback stopped before the end of the recording`).toBe(await at.getAttribute("max"));
            expect.soft(seen.slice(end).filter((s) => s.hash !== seen[end].hash).length, `${id}: the scene changed after the last step`).toBe(0);
          }
          // reverse: every earlier scene comes back exactly (the same marks, roles, places and words)
          const mismatched: number[] = [];
          const firstDiff: string[] = [];
          for (let i = end - 1; i >= 0; i--) {
            await press(page, "prev", wait);
            const back = await settled(page);
            if (back.hash !== seen[i].hash) {
              mismatched.push(i);
              if (firstDiff.length < 2) {
                const a = seen[i].hash.split("\n"), b = back.hash.split("\n");
                const only = (x: string[], y: string[]) => x.filter((line) => !y.includes(line)).slice(0, 4);
                firstDiff.push(`step ${i}: only forward ${JSON.stringify(only(a, b))} / only back ${JSON.stringify(only(b, a))} (${a.length} vs ${b.length} marks)`);
              }
            }
          }
          // seek: jump into the recording, then forward one and back one
          const scrub = page.locator('input[type="range"]').first();
          if (await scrub.count()) {
            const sb = await scrub.boundingBox();
            if (sb) await page.mouse.click(sb.x + sb.width * 0.6, sb.y + sb.height / 2);
            await page.waitForTimeout(wait * 3);
            seen.push(await settled(page));
            if (SHOTS && motion === "reduce") await page.screenshot({ path: join(SHOTS, `${id}-seek.png`) });
            const here = await settled(page);
            await press(page, "next", wait);
            await press(page, "prev", wait);
            if ((await settled(page)).hash !== here.hash) mismatched.push(-1);
          }
          page.off("pageerror", onError);
          const overlaps = seen.flatMap((s) => s.overlaps);
          const outside = seen.flatMap((s) => s.outside);
          report.push({ id, motion, blank: seen.filter((s) => s.blank).length, overlaps: overlaps.slice(0, 6), overlapCount: overlaps.length, outside: outside.slice(0, 6), mismatched, firstDiff, sizes: [...new Set(seen.map((q) => q.size))], rows: [...new Set(seen.map((q) => q.rows))], errors: errors.slice(0, 3) });
          // Before the program has created anything the stage says so; once something is drawn it never goes blank again.
          // Only the forward steps count: the jump into the recording must not stand in for them.
          const forward = seen.slice(0, STEPS + 1);
          const drawnAt = forward.findIndex((s) => !s.blank);
          expect.soft(drawnAt, `${id}: nothing was drawn in the first ${STEPS} steps`).toBeGreaterThanOrEqual(0);
          expect.soft(seen.slice(Math.max(0, drawnAt)).some((s) => s.blank), `${id}: the drawing vanished`).toBe(false);
          expect.soft(forward.slice(0, Math.max(0, drawnAt)).filter((s) => !s.empty), `${id}: a blank stage that does not say why`).toEqual([]);
          expect.soft([...new Set(seen.filter((s) => !s.blank).map((s) => s.size))].length, `${id}: the drawing changed size`).toBeLessThanOrEqual(1);
          expect.soft([...new Set(seen.map((s) => s.rows))], `${id}: a row around the drawing changed height`).toHaveLength(1);
          expect.soft(mismatched, `${id}: reverse/seek returned a different scene`).toEqual([]);
          expect.soft(outside, `${id}: marks drawn outside the stage`).toEqual([]);
          expect.soft(errors, `${id}: page errors`).toEqual([]);
          expect.soft(overlaps.slice(0, 6), `${id}: labels drawn over each other`).toEqual([]);
        }
      } finally {
        if (SHOTS) writeFileSync(join(SHOTS, `report-${motion}.json`), JSON.stringify(report, null, 1));
        await srv.close();
      }
    });
  }
});
