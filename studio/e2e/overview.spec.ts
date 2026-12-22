/**
 * Overview playback in the built Studio: a long recording opens as cards, Next plays to the end of a card,
 * Previous brings back exactly the picture that was there, a card opens into its parts, seeking lands on a
 * card, and the step-by-step view is one choice away.
 */
import { test, expect, type Page } from "@playwright/test";
import { join } from "node:path";
import { root, serveStudio } from "./helpers";

/** 773 recorded steps: a call with many loop passes, far past the size where Overview is the default. */
const RECORDING = join(root, "packages", "trace", "fixtures", "regress", "board-list.avtrace");

interface Shown { part: number; of: number; step: number; picture: string }

/** What is on screen once the playback is at rest and the scene for its step has arrived. */
async function shown(page: Page): Promise<Shown> {
  const stage = page.getByTestId("stage");
  let step = "";
  await expect(async () => {
    step = (await stage.getAttribute("data-step")) ?? "";
    expect(await stage.getAttribute("data-p")).toBe(step);
    const wrap = page.locator(".engine-wrap");
    if (await wrap.count()) expect(await wrap.getAttribute("data-ready")).toBe("true");
  }).toPass({ timeout: 60_000 });
  const counter = /Part (\d+) \/ (\d+)/.exec((await page.getByTestId("counter").textContent()) ?? "");
  const picture = await stage.evaluate((el) => [...el.querySelectorAll("svg [data-id]")].map((m) => `${m.getAttribute("data-id")}|${m.getAttribute("data-role")}|${m.textContent}`).join("\n"));
  return { part: Number(counter?.[1]), of: Number(counter?.[2]), step: Number(step), picture };
}

async function press(page: Page, id: "next" | "prev", from: Shown): Promise<Shown> {
  await page.getByTestId(id).click();
  await expect(page.getByTestId("stage")).not.toHaveAttribute("data-step", String(from.step));
  return shown(page);
}

test("Overview plays card by card, reverses exactly, opens a card and seeks", async ({ page }) => {
  test.setTimeout(240_000);
  const srv = await serveStudio();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  try {
    await page.goto(`${srv.url}/?autoplay=0&motion=reduce`, { waitUntil: "domcontentloaded" });
    await page.getByTestId("file").setInputFiles(RECORDING);
    await expect(page.getByTestId("grain")).toHaveValue("overview", { timeout: 60_000 });

    // The recording opens on its first step; the first Next plays that card to its end, each later one a card.
    const forward = [await shown(page)];
    expect(forward[0].part).toBe(1);
    for (let i = 0; i < 6; i++) forward.push(await press(page, "next", forward[forward.length - 1]));
    expect(forward.map((s) => s.part)).toEqual([1, 1, 2, 3, 4, 5, 6]);
    for (let i = 1; i < forward.length; i++) expect(forward[i].step).toBeGreaterThan(forward[i - 1].step);

    let at = forward[forward.length - 1];
    for (let i = forward.length - 2; i >= 0; i--) {
      at = await press(page, "prev", at);
      expect(at).toEqual(forward[i]);
    }

    // Open the first card that has parts: there are more cards, and the position is the first of its parts.
    for (let i = 0; i < 8 && !(await page.getByTestId("card-open").count()); i++) at = await press(page, "next", at);
    const closed = at;
    await page.getByTestId("card-open").click();
    await expect(page.getByTestId("counter")).not.toContainText(`/ ${closed.of}`);
    const opened = await shown(page);
    expect(opened.of).toBeGreaterThan(closed.of);
    expect(opened.part).toBe(closed.part);
    expect(opened.step).toBeLessThanOrEqual(closed.step);

    await page.getByTestId("scrubber").fill(String(opened.of - 1));
    await expect(page.getByTestId("counter")).toContainText(`Part ${opened.of} / ${opened.of}`);
    const last = await shown(page);
    expect(last.picture).not.toBe("");

    // The same position, step by step.
    await page.getByTestId("grain").selectOption("semantic");
    await expect(page.getByTestId("counter")).toContainText(/Step \d+ \/ 773/);
    await expect(page.getByTestId("stage")).toHaveAttribute("data-step", String(last.step));
    expect(errors).toEqual([]);
  } finally {
    await srv.close();
  }
});

/** A program that raises part-way through its loop: the step that says so was added after the engine's own. */
const FAILING = join(root, "packages", "trace", "fixtures", "regress", "fails-late.avtrace");

test("Overview reaches the step where the program failed, and says it in that step's words", async ({ page }) => {
  test.setTimeout(120_000);
  const srv = await serveStudio();
  try {
    await page.goto(`${srv.url}/?autoplay=0&motion=reduce&detail=overview`, { waitUntil: "domcontentloaded" });
    await page.getByTestId("file").setInputFiles(FAILING);
    await expect(page.getByTestId("grain")).toHaveValue("overview", { timeout: 60_000 });
    await page.getByRole("button", { name: "Last step" }).click();
    await expect(page.getByTestId("sentence")).toContainText("IndexError");
    await expect(page.getByTestId("counter")).toContainText(/Part (\d+) \/ \1$/);
  } finally {
    await srv.close();
  }
});
