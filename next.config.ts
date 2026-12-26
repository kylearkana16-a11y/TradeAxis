import type { NextConfig } from "next";
import { staticHeaders } from "./src/lib/security-headers";

const PERSONAL = process.env.NEXT_PUBLIC_APP_MODE === "personal";
const APP = new URL(process.env.APP_URL || "http://localhost:3000");
const HTTPS = APP.protocol === "https:";
// Emailed links, session cookies and HSTS all follow this address, and it is fixed when the app is built.
if (PERSONAL && process.env.VERCEL === "1" && !HTTPS) throw new Error("A hosted personal build needs APP_URL with the public https address.");

const nextConfig: NextConfig = {
  reactStrictMode: true,
  devIndicators: false,
  poweredByHeader: false,
  // P2K.6: no form of an action needs more. Files and reports have routes of their own (`/api/files`, `/api/imports`) with their own limits.
  // Every request passes src/proxy.ts, whose limit must hold the largest of them: a 10 MB report and its settings.
  experimental: { serverActions: { bodySizeLimit: "1mb" }, proxyClientMaxBodySize: "11mb" },
  turbopack: {
    root: __dirname,
    // A personal build holds no synthetic record.
    resolveAlias: PERSONAL ? { "@/lib/fixtures": "./src/lib/fixtures/none.ts" } : {},
  },
  headers: async () => [
    {
      source: "/:path*",
      headers: staticHeaders(HTTPS),
    },
  ],
  // Browsers keep cookies per host name. Asked for on 127.0.0.1, an emailed link to localhost would not find the cookie it needs.
  // Not in `src/proxy.ts`: Next.js treats both names as one there, and the redirect would loop.
  redirects: async () =>
    PERSONAL && APP.hostname === "localhost"
      ? [{ source: "/:path*", has: [{ type: "host", value: "127.0.0.1" }], destination: `${APP.origin}/:path*`, permanent: false }]
      : [],
  // Chrome falls back to /favicon.ico while a client navigation replaces the page's icon link.
  rewrites: async () => [{ source: "/favicon.ico", destination: "/icon.svg" }],
};

export default nextConfig;
