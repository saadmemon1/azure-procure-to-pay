import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: 'standalone',
  // invoice uploads go through a Server Action (default cap 1 MB); 4 MB is Document Intelligence F0's file limit
  experimental: { serverActions: { bodySizeLimit: '4mb' } },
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
