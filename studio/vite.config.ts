import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

// ADR-0007: one Vite + React + TS Studio. Output is relative-pathed so the
// stdlib hub can serve it from algoverse/_studio without Node at runtime.
export default defineConfig({
  base: "./",
  plugins: [react()],
  resolve: {
    alias: { "@ir1": fileURLToPath(new URL("../packages/trace/src/ir1", import.meta.url)) },
  },
  worker: { format: "es" },
  // Plain CSS only: do not inherit the repo-root PostCSS/Tailwind config of the
  // legacy Next.js app (its plugins are not Studio dependencies).
  css: { postcss: { plugins: [] } },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    target: "es2022",
    sourcemap: false,
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 800,
  },
});
