import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  transpilePackages: [
    "@algoverse/trace",
    "@algoverse/core",
    "@algoverse/scene",
    "@algoverse/react",
  ],
  // Playwright (and some embeds) hit the dev server via 127.0.0.1; Next 16
  // otherwise blocks dev resources (incl. the HMR socket) for that origin,
  // which silently prevents client hydration.
  allowedDevOrigins: ["127.0.0.1", "localhost"],
};

export default nextConfig;
