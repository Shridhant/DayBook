import { existsSync } from "node:fs";
import type { NextConfig } from "next";
import { securityHeaders } from "./lib/security-headers";

// Which salon this site is for: a folder in salons/ (lib/salon-config.ts). Fixed at build time.
const salon = process.env.SALON || "demo";
if (!/^[a-z][a-z0-9-]*$/.test(salon) || !existsSync(`salons/${salon}/site.ts`)) {
  throw new Error(`SALON="${salon}" has no folder: expected salons/${salon}/site.ts.`);
}

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  async headers() {
    return [{ source: "/(.*)", headers: securityHeaders({ dev: process.env.NODE_ENV === "development" }) }];
  },
  images: {
    // Only our own image folders may go through the optimizer (no arbitrary URLs, no query strings).
    localPatterns: [
      { pathname: "/uploads/**", search: "" },
      { pathname: "/placeholders/**", search: "" },
      { pathname: "/site/**", search: "" },
    ],
  },
  turbopack: {
    resolveAlias: { "@salon/site": `./salons/${salon}/site.ts` },
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
