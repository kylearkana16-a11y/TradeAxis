import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  devIndicators: false,
  poweredByHeader: false,
  turbopack: {
    root: __dirname,
    // A personal build holds no synthetic record.
    resolveAlias: process.env.NEXT_PUBLIC_APP_MODE === "personal" ? { "@/lib/fixtures": "./src/lib/fixtures/none.ts" } : {},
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
  // Chrome falls back to /favicon.ico while a client navigation replaces the page's icon link.
  rewrites: async () => [{ source: "/favicon.ico", destination: "/icon.svg" }],
};

export default nextConfig;
