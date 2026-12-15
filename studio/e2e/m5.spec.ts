/**
 * M5 end-to-end: the animation engine (ADR-0006) draws recognised structures
 * from replayed state through the real pipeline. Screenshots:
 * m5-<name>-<point>-<theme>.png; recordings: m5-<name>-play.webm.
 */
import { test, expect, type Page } from "@playwright/test";
import { join } from "node:path";
import { EVIDENCE, openRun, root, stopHub } from "./helpers";

test.use({ video: { mode: "on", size: { width: 1440, height: 900 } } });

async function ready(page: Page, loose = false) {
  if (loose) {
    await expect(page.getByTestId("stage")).toBeVisible();
    return;
  }
  await expect(page.locator(".engine-wrap")).toHaveAttribute("data-ready", "true", { timeout: 15_000 });
}
async function stepTo(page: Page, idx: number, arrayScene = false) {
  await page.getByTestId("scrubber").fill(String(idx));
  await expect(page.getByTestId("stage")).toHaveAttribute("data-step", String(idx));
  await expect(page.getByTestId("stage")).toHaveAttribute("data-p", String(idx));
  await ready(page, arrayScene);
}
async function setTheme(page: Page, theme: "dark" | "light") {
  const cur = await page.evaluate(() => document.documentElement.dataset.theme);
  if (cur !== theme) await page.getByTestId("theme").click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
}
async function shoot(page: Page, name: string) {
  await page.mouse.move(2, 2);
  await page.waitForTimeout(280);
  await page.screenshot({ path: join(EVIDENCE, `${name}.png`) });
}
async function findStep(page: Page, total: number, from: number, re: RegExp, arrayScene = false): Promise<number> {
  for (let k = from; k < total; k++) {
    await stepTo(page, k, arrayScene);
    if (re.test((await page.getByTestId("sentence").textContent()) ?? "")) return k;
  }
  throw new Error(`no step matching ${re}`);
}

interface W {
  arrayScene?: boolean;
  genericScene?: boolean;
  name: string;
  script: string;
  title: RegExp;
  panels: string;
  middle: RegExp;
  check: (page: Page) => Promise<void>;
  record?: boolean;
}

const WORKLOADS: W[] = [
  {
    name: "linked", script: "examples/m5/linked_list.py", title: /Edit chain/, panels: "linked_list",
    middle: /^Link node|^Unlink node/,
    record: true,
    check: async (page) => {
      // reversed list of 5 remaining values (6 was dropped): 9 4 1 8 3
      const n = page.locator('.engine-stage [data-id^="n:"][data-kind="rect"]');
      await expect(n).toHaveCount(5);
      await expect(page.locator('.engine-stage [data-id^="ne:"][data-kind="edge"]')).toHaveCount(4);
    },
  },
  {
    name: "stackqueue", script: "examples/m5/stack_queue.py", title: /Match and serve/, panels: "stack,queue",
    middle: /^(Push|Pop|Enqueue|Dequeue)/,
    record: true,
    check: async (page) => {
      await expect(page.locator('.engine-wrap')).toHaveAttribute("data-panels", /stack/);
      await expect(page.locator('.engine-wrap')).toHaveAttribute("data-panels", /queue/);
      // finished: stack empty, queue emptied after serving
      await expect(page.locator('.engine-stage text').filter({ hasText: "empty" })).toHaveCount(2);
    },
  },
  {
    name: "calls", script: "examples/m5/call_stack.py", title: /Climb/, panels: "callstack",
    middle: /^(Call|Return)/,
    record: true,
    check: async (page) => {
      await expect(page.locator('g.m-panel[data-kind="callstack"]')).toHaveCount(1);
      // at the end only the entry frame (or none) remains after returns
      const frames = page.locator('.engine-stage [data-role="frame"], .engine-stage [data-role="frame-top"]');
      await expect(frames).toHaveCount(0);
    },
  },
  {
    name: "graph", script: "examples/m5/graph_dfs.py", title: /Explore/, panels: "graph,stack",
    middle: /^(Visit|Push|Pop)/,
    record: true,
    check: async (page) => {
      await expect(page.locator('g.m-panel[data-kind="graph"]')).toHaveCount(1);
      await expect(page.locator('.engine-stage [data-kind="circle"]')).toHaveCount(8);
    },
  },
  {
    name: "tree", script: "examples/m4/tree_insert.py", title: /Build/, panels: "tree,callstack",
    middle: /^Link node/,
    check: async (page) => {
      await expect(page.locator('.engine-stage [data-kind="circle"][data-id^="n:"]')).toHaveCount(9);
    },
  },
  {
    name: "table", script: "examples/m4/table_fill.py", title: /Common length/, panels: "matrix",
    middle: /^Fill cell/,
    check: async (page) => {
      await expect(page.locator('.engine-stage [data-kind="rect"][data-id^="m:"]')).toHaveCount(7 * 7);
    },
  },
  {
    name: "tour", script: "examples/m4/structures_tour.py", title: /Tour/, panels: "heap,linked_list,stack",
    middle: /^Swap positions/,
    check: async (page) => {
      await expect(page.locator('.engine-stage [data-id^="n:"][data-kind="rect"]')).toHaveCount(8);
      await expect(page.locator('g.m-panel[data-kind="heap"]')).toHaveCount(1);
      await expect(page.locator('g.m-panel[data-kind="stack"]')).toHaveCount(1);
    },
  },
  {
    name: "shift", script: "examples/m5/insertion_shift.py", title: /Sort unique/, panels: "array",
    middle: /^(Set |Write|Swap|Delete|Done|Finished)/,
    check: async (page) => {
      await expect(page.locator('.engine-stage [data-kind="rect"], .engine-stage [data-kind="bar"]')).toHaveCount(5);
    },
  },
  {
    name: "string", script: "examples/m5/string_scan.py", title: /Scan/, panels: "string",
    middle: /^(Insert |Create the list|Call scan)/,
    check: async (page) => {
      await expect(page.locator('g.m-panel[data-kind="string"]')).toHaveCount(1);
      await expect(page.getByTestId("sentence")).toHaveText(/^(Finished|Done|Return)/);
    },
  },
  {
    name: "map", script: "examples/m5/map_count.py", title: /Count/, panels: "map",
    // Narration names the key and value (`Insert a = 1`, `Set a from 1 to 2`).
    middle: /^(Insert .+ = |Set .+ to |Create the map|Delete )/,
    record: true,
    check: async (page) => {
      await expect(page.locator('g.m-panel[data-kind="map"]')).toHaveCount(1);
    },
  },
  {
    name: "set", script: "examples/m5/set_unique.py", title: /Unique/, panels: "",
    middle: /^(Append|Insert|Compare)/,
    arrayScene: true,
    check: async (page) => {
      await expect(page.getByTestId("sentence")).toHaveText(/^(Finished|Done|Return)/);
    },
  },
  {
    name: "generic", script: "examples/m5/generic_points.py", title: /Walk/, panels: "",
    middle: /^Set self/,
    genericScene: true,
    record: true,
    check: async (page) => {
      await expect(page.getByTestId("generic-stage")).toBeVisible();
    },
  },
];


for (const wl of WORKLOADS) {
  test(`m5 ${wl.name}: engine scene, seek equivalence, provenance in inspector`, async ({ page }, testInfo) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    const run = await openRun(page, join(root, wl.script));
    try {
      await expect(page.getByTestId("title")).toHaveText(wl.title);
      expect(await run.exited).toBe(0);
      await expect(page.getByTestId("status")).toHaveText("Local session", { timeout: 20_000 });
      const counter = page.getByTestId("counter");
      await expect(counter).toHaveText(/Step \d+ \/ \d+$/);
      const total = Number((await counter.textContent())!.match(/\/ (\d+)/)![1]);
      expect(total).toBeGreaterThan(3);
      await page.getByTestId("play").click();
      await page.keyboard.press("End");
      await expect(page.getByTestId("sentence")).toHaveText(/^(Finished|Done|Return)/);
      if (wl.panels) {
        await ready(page);
        const panels = (await page.locator(".engine-wrap").getAttribute("data-panels")) ?? "";
        for (const k of wl.panels.split(",")) expect(panels.split(",")).toContain(k);
      }
      await wl.check(page);
      await expect(page.getByTestId("sentence")).not.toContainText(/inferred|observed|reconstructed|%/);
      await expect(page.getByTestId("operation")).not.toContainText(/inferred|observed|reconstructed|%/);
      const mid = await findStep(page, total, Math.max(1, Math.floor(total / 4)), wl.middle, Boolean(wl.arrayScene || wl.genericScene));
      await page.getByTestId("inspector-toggle").click();
      await page.getByTestId("tab-step").click();
      // provenance lives in the inspector only
      const evid = page.getByTestId("evidence");
      await expect(evid).toContainText(/inferred|reconstructed|observed/);
      await page.getByTestId("inspector-toggle").click();
      const stageSel = Boolean(wl.arrayScene || wl.genericScene) ? "[data-testid='stage']" : ".engine-wrap";
      const seekHtml = await page.locator(stageSel).innerHTML();
      const seekSentence = await page.getByTestId("sentence").textContent();
      await stepTo(page, mid - 1, Boolean(wl.arrayScene || wl.genericScene));
      await page.keyboard.press("ArrowRight");
      await expect(page.getByTestId("stage")).toHaveAttribute("data-p", String(mid));
      await ready(page, Boolean(wl.arrayScene || wl.genericScene));
      await page.waitForTimeout(400);
      await expect.poll(() => page.locator(stageSel).innerHTML()).toBe(seekHtml);
      expect(await page.getByTestId("sentence").textContent()).toBe(seekSentence);
      for (const theme of ["dark", "light"] as const) {
        await setTheme(page, theme);
        for (const [label, idx] of [["start", 0], ["middle", mid], ["end", total - 1]] as const) {
          await stepTo(page, idx, Boolean(wl.arrayScene || wl.genericScene));
          await shoot(page, `m5-${wl.name}-${label}-${theme}`);
        }
      }
      if (wl.record) {
        await setTheme(page, "dark");
        await stepTo(page, 0, Boolean(wl.arrayScene || wl.genericScene));
        await page.getByTestId("speed").selectOption("4");
        await page.getByTestId("play").click();
        await expect(page.getByTestId("sentence")).toHaveText(/^(Finished|Done|Return)/, { timeout: 60_000 });
        await ready(page, Boolean(wl.arrayScene || wl.genericScene));
      }
      expect(errors).toEqual([]);
    } finally {
      stopHub(run);
      const video = testInfo.attachments.find((a) => a.name === "video") ?? (testInfo as { _video?: { path?: () => string } });
      void video;
    }
  });
}
