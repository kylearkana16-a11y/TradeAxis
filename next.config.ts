import type { NextConfig } from "next";

const PERSONAL = process.env.NEXT_PUBLIC_APP_MODE === "personal";
const APP = new URL(process.env.APP_URL || "http://localhost:3000");

const nextConfig: NextConfig = {
  reactStrictMode: true,
  devIndicators: false,
  poweredByHeader: false,
  // P2I: an MT5 CSV of up to 1 MB is sent as text to the import actions; JSON escaping can push it past the 1 MB default.
  // P2I-R: a native MT5 report of up to 10 MB travels as base64 (4/3 of its size).
  // P2K.4: requests pass src/proxy.ts, whose own limit (10 MB by default) would cut off a report above about 7.5 MB.
  experimental: { serverActions: { bodySizeLimit: "15mb" }, proxyClientMaxBodySize: "15mb" },
  turbopack: {
    root: __dirname,
    // A personal build holds no synthetic record.
    resolveAlias: PERSONAL ? { "@/lib/fixtures": "./src/lib/fixtures/none.ts" } : {},
  },
  headers: async () => [
    {
      source: "/:path*",
      headers: [
        { key: "X-Frame-Options", value: "DENY" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        // Emailed links carry a one-time code in the address. No other site may see it.
        { key: "Referrer-Policy", value: "same-origin" },
      ],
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
