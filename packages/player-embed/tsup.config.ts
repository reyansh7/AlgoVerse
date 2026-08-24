import { defineConfig } from "tsup";

export default defineConfig({
  entry: { player: "src/player.js" },
  format: ["iife"],
  globalName: "AlgoVersePlayer",
  outDir: "dist",
  clean: true,
  minify: true,
  platform: "browser",
  target: "es2020",
  noExternal: ["@algoverse/trace", "@algoverse/core"],
});
