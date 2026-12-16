/**
 * Playback verification against the real pipeline (recorded):
 * linear stepping, smooth in-between frames, reverse stepping, random seeks
 * equal to linear playback, play/pause, and source highlighting that matches
 * each step's evidence location in the raw IR (fetched from the hub).
 *
 * Full-motion suite forces interpolation so intermediate-frame sampling works.
 * Reduced-motion playback is asserted separately — still() / exact seeks, no
 * in-between frames — so motion=full does not bypass that path.
 */
import { test, expect, type Page } from "@playwright/test";
import { join } from "node:path";
import { EVIDENCE, openRun, root, stopHub } from "./helpers";

test.use({ video: { mode: "on", size: { width: 1440, height: 900 } } });

function rng(seed: number) {
  let x = seed >>> 0 || 1;
  return () => ((x = (x * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

/** Wait until the playback position rests exactly on step i (animation finished). */
async function settled(page: Page, i: number) {
  await expect(page.getByTestId("stage")).toHaveAttribute("data-step", String(i));
  await expect(page.getByTestId("stage")).toHaveAttribute("data-p", String(i));
  let prev = "";
  for (let k = 0; k < 40; k++) {
    const html = await page.getByTestId("stage").innerHTML();
    if (html === prev) return html;
    prev = html;
    await page.waitForTimeout(60);
  }
  return prev;
}

/**
 * Expected source line for a step, computed independently from the raw NDJSON:
 * the line that produced the step's last evidence event (its own loc, or the
 * most recent `line` event of the same frame before it).
 */
function expectedLine(events: Record<string, unknown>[], evidence: number[]): number | null {
  if (!evidence.length) return null;
  const e = events[evidence[evidence.length - 1]] as { loc?: { l: number }; fr?: number; seq: number };
  if (e.loc) return e.loc.l;
  for (let q = e.seq; q >= 0; q--) {
    const x = events[q] as { k: string; fr?: number; loc?: { l: number } };
    if (x.k === "line" && x.fr === e.fr) return x.loc!.l;
  }
  return null;
}

test.describe("full-motion playback", () => {
  test.beforeEach(async ({ page }) => {
    // Intermediate-frame sampling requires real transitions; CI images often
    // prefer reduced motion. Force full motion only for this smoothness suite.
    await page.emulateMedia({ reducedMotion: "no-preference" });
  });

  for (const wl of [
    { name: "bubble", script: "examples/m2/bubble_sort.py", K: 48 },
    { name: "bfs", script: "examples/m2/bfs_grid.py", K: 60 },
  ]) {
    test(`${wl.name}: smooth, exact, reversible playback with synced source`, async ({ page }) => {
      const run = await openRun(page, join(root, wl.script));
      try {
        // Wait for the one-time launch code to redeem into sessionStorage before
        // reloading; a spent code on a cold reload leaves status "Not authorised".
        await expect(page.getByTestId("status")).toHaveText("Local session", { timeout: 20_000 });
        expect(await run.exited).toBe(0);
        // Re-open with motion=full so EngineStage interpolates (not still()).
        const u = new URL(page.url());
        u.searchParams.set("motion", "full");
        // Drop any leftover launch code — redeem is one-shot; the token lives in sessionStorage.
        const hash = new URLSearchParams(u.hash.replace(/^#/, ""));
        hash.delete("code");
        hash.delete("token");
        u.hash = hash.toString();
        await page.goto(u.toString(), { waitUntil: "domcontentloaded" });
        await expect(page.getByTestId("status")).toHaveText("Local session", { timeout: 20_000 });
        await page.getByTestId("speed").selectOption("4");
        await expect(page.locator(".engine-wrap")).toHaveAttribute("data-ready", "true", { timeout: 15_000 });
        const events: Record<string, unknown>[] = await page.evaluate(async () => {
          const token = sessionStorage.getItem("algoverse.token")!;
          const sid = new URLSearchParams(location.hash.slice(1)).get("session")!;
          const r = await fetch(`/v1/sessions/${sid}/events`, { headers: { "X-Algoverse-Token": token } });
          return (await r.text()).trim().split("\n").map((l) => JSON.parse(l));
        });
        const total = Number((await page.getByTestId("counter").textContent())!.match(/\/ (\d+)/)![1]);
        const K = Math.min(wl.K, total - 1);

        // 1. linear forward stepping; record the rendered scene per step; check source sync
        await page.keyboard.press("Home");
        const linear: string[] = [await settled(page, 0)];
        for (let i = 1; i <= K; i++) {
          await page.keyboard.press("ArrowRight");
          linear[i] = await settled(page, i);
          const stage = page.getByTestId("stage");
          const ev = ((await stage.getAttribute("data-evidence")) ?? "").split(",").filter(Boolean).map(Number);
          const want = expectedLine(events, ev);
          if (want !== null) {
            await expect(stage).toHaveAttribute("data-line", String(want));
            await expect(page.locator(".code-line.on")).toHaveAttribute("data-line", String(want));
          }
        }

        // 2. smoothness: sample positions/colours during one animated step
        const target = await (async () => {
          const want = wl.name === "bubble" ? /^Swap/ : /^(Visit|Discover|Build path)/;
          for (let i = 1; i <= K; i++) {
            await page.getByTestId("scrubber").fill(String(i));
            if (want.test((await page.getByTestId("sentence").textContent()) ?? "")) return i;
          }
          // Fallback: first step whose rendered scene differs (a real transition).
          for (let i = 1; i <= K; i++) if (linear[i] !== linear[i - 1]) return i;
          return Math.min(5, K);
        })();
        await page.getByTestId("scrubber").fill(String(target - 1));
        await settled(page, target - 1);
        const samples: string[] = await page.evaluate(async (kind) => {
          const out: string[] = [];
          // Sample geometry that interpolates: bar/cell x for arrays; circle cx/cy for graphs
          // (fill alone often stays put across a visit transition).
          const read = () => kind === "bubble"
            ? [...document.querySelectorAll('.engine-stage [data-kind="rect"] rect, .engine-stage [data-kind="bar"] rect, [data-bar-id] rect')].map((r) => Number(r.getAttribute("x")).toFixed(2)).join(",")
            : [...document.querySelectorAll('.engine-stage [data-kind="circle"] circle, [data-node] circle.node')].map((c) => `${c.getAttribute("cx")}:${c.getAttribute("cy")}:${c.getAttribute("fill")}:${c.getAttribute("opacity") ?? 1}`).join(",");
          window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" }));
          const t0 = performance.now();
          await new Promise<void>((res) => {
            const tick = () => {
              out.push(read());
              if (performance.now() - t0 < 600) requestAnimationFrame(tick);
              else res();
            };
            requestAnimationFrame(tick);
          });
          return out;
        }, wl.name);
        const distinct = new Set(samples);
        expect(distinct.size, "intermediate frames rendered during the transition").toBeGreaterThanOrEqual(4);
        await settled(page, target);

        // 3. reverse stepping returns exactly to the recorded linear states
        await page.getByTestId("scrubber").fill(String(K));
        await settled(page, K);
        for (let i = K - 1; i >= Math.max(0, K - 20); i--) {
          await page.keyboard.press("ArrowLeft");
          expect(await settled(page, i)).toBe(linear[i]);
        }

        // 4. random seeks equal linear playback
        const rand = rng(2026);
        for (let k = 0; k < 25; k++) {
          const i = Math.floor(rand() * (K + 1));
          await page.getByTestId("scrubber").fill(String(i));
          expect(await settled(page, i)).toBe(linear[i]);
          const want = expectedLine(events, ((await page.getByTestId("stage").getAttribute("data-evidence")) ?? "").split(",").filter(Boolean).map(Number));
          if (want !== null) await expect(page.locator(".code-line.on")).toHaveAttribute("data-line", String(want));
        }

        // 5. play, then pause: the paused scene equals the linear scene for that step
        await page.keyboard.press("Home");
        await page.getByTestId("play").click();
        await expect.poll(async () => Number(await page.getByTestId("stage").getAttribute("data-step")), { timeout: 20_000 }).toBeGreaterThanOrEqual(8);
        await page.getByTestId("play").click();
        const at = Number(await page.getByTestId("stage").getAttribute("data-step"));
        if (at <= K) expect(await settled(page, at)).toBe(linear[at]);
      } finally {
        const video = page.video();
        await page.close();
        if (video) await video.saveAs(join(EVIDENCE, `playback-verify-${wl.name}.webm`));
        stopHub(run);
      }
    });
  }
});

test.describe("reduced-motion playback", () => {
  test("bubble: exact seeks with no intermediate frames under motion=reduce", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    const run = await openRun(page, join(root, "examples/m2/bubble_sort.py"));
    try {
      await expect(page.getByTestId("status")).toHaveText("Local session", { timeout: 20_000 });
      expect(await run.exited).toBe(0);
      const u = new URL(page.url());
      u.searchParams.set("motion", "reduce");
      const hash = new URLSearchParams(u.hash.replace(/^#/, ""));
      hash.delete("code");
      hash.delete("token");
      u.hash = hash.toString();
      await page.goto(u.toString(), { waitUntil: "domcontentloaded" });
      await expect(page.getByTestId("status")).toHaveText("Local session", { timeout: 20_000 });
      await expect(page.locator(".app")).toHaveClass(/reduced/);
      await expect(page.locator(".engine-wrap")).toHaveAttribute("data-ready", "true", { timeout: 15_000 });

      const total = Number((await page.getByTestId("counter").textContent())!.match(/\/ (\d+)/)![1]);
      const K = Math.min(48, total - 1);
      await page.keyboard.press("Home");
      const linear: string[] = [await settled(page, 0)];
      for (let i = 1; i <= K; i++) {
        await page.keyboard.press("ArrowRight");
        linear[i] = await settled(page, i);
      }

      // Seek to a Swap step, then sample during the next step advance: reduced
      // motion must paint still() only — no interpolated in-between frames.
      let target = 1;
      for (let i = 1; i <= K; i++) {
        await page.getByTestId("scrubber").fill(String(i));
        if (/^Swap/.test((await page.getByTestId("sentence").textContent()) ?? "")) {
          target = i;
          break;
        }
      }
      await page.getByTestId("scrubber").fill(String(target - 1));
      await settled(page, target - 1);
      const samples: string[] = await page.evaluate(async () => {
        const out: string[] = [];
        const read = () => [...document.querySelectorAll('.engine-stage [data-kind="rect"] rect, .engine-stage [data-kind="bar"] rect')].map((r) => Number(r.getAttribute("x")).toFixed(2)).join(",");
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" }));
        const t0 = performance.now();
        await new Promise<void>((res) => {
          const tick = () => {
            out.push(read());
            if (performance.now() - t0 < 600) requestAnimationFrame(tick);
            else res();
          };
          requestAnimationFrame(tick);
        });
        return out;
      });
      // At most start + end (or a single still frame if the paint already landed).
      expect(new Set(samples).size, "reduced motion must not interpolate between steps").toBeLessThanOrEqual(2);
      await settled(page, target);
      expect(await settled(page, target)).toBe(linear[target]);

      // Random seeks still equal the linear still frames.
      const rand = rng(4242);
      for (let k = 0; k < 15; k++) {
        const i = Math.floor(rand() * (K + 1));
        await page.getByTestId("scrubber").fill(String(i));
        expect(await settled(page, i)).toBe(linear[i]);
      }
    } finally {
      const video = page.video();
      await page.close();
      if (video) await video.saveAs(join(EVIDENCE, "playback-verify-bubble-reduced-motion.webm"));
      stopHub(run);
    }
  });
});
