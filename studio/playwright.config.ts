import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "e2e",
  timeout: 120_000,
  workers: 1,
  fullyParallel: false,
  reporter: [["list"]],
  outputDir: "test-results",
  use: {
    browserName: "chromium",
    // PW_CHANNEL=msedge (or chrome) uses an installed browser instead of a downloaded one
    ...(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {}),
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
  },
});
