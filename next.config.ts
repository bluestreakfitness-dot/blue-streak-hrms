import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Offer letters are filled into each branch's Word letterhead, read from disk at request time.
  outputFileTracingIncludes: {
    "/offers/*/docx": ["./src/letterheads/**/*"],
  },
  // Every HRMS screen depends on who is signed in, so pages render per request.
  // (Cache Components stays off; see README "Why pages are dynamic".)
  experimental: {
    serverActions: {
      bodySizeLimit: "10mb", // eSSL monthly Excel exports
    },
  },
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
