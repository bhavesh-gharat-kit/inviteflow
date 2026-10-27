import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Phase 8: produces .next/standalone, a self-contained server with a pruned
  // node_modules, which is what the `web` target in the Dockerfile ships.
  // Harmless outside Docker — `next dev` and `next start` ignore it.
  output: "standalone",
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
