import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  transpilePackages: [
    "@algoverse/trace",
    "@algoverse/core",
    "@algoverse/scene",
    "@algoverse/react",
  ],
};

export default nextConfig;
