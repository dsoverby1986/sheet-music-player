import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "export",
  images: { unoptimized: true },
  transpilePackages: [
    "homr-web",
    "onnxruntime-web",
    "@techstark/opencv-js",
    "pdfjs-dist",
  ],
  turbopack: {
    resolveAlias: {
      fs: { browser: "./lib/empty-node-module.ts" },
      path: { browser: "./lib/empty-node-module.ts" },
      crypto: { browser: "./lib/empty-node-module.ts" },
    },
  },
};

export default nextConfig;
