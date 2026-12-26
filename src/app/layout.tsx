import type { Metadata } from "next";
import { headers } from "next/headers";
import Script from "next/script";
import type { ReactNode } from "react";
import "@fontsource-variable/inter";
import { AutoScrollbars } from "@/components/ui/auto-scrollbars";
import { PERSONAL } from "@/lib/mode";
import "./globals.css";

export const metadata: Metadata = {
  title: "TradeAxis",
  description: PERSONAL ? "Private trading workspace." : "Trading workspace preview with synthetic demo data.",
};

/** Applies saved preferences before first paint. Keys match src/state/ui-store.ts. */
const PREFERENCES_SCRIPT = `try{var d=document.documentElement;if(localStorage.getItem("tradeaxis.theme")==="light")d.dataset.theme="light";if(localStorage.getItem("tradeaxis.sidebar-collapsed")==="true")d.classList.add("axis-collapsed");${PERSONAL ? "" : 'if(localStorage.getItem("tradeaxis.demo-signed-out")==="true")d.classList.add("axis-signed-out")'}}catch(e){}`;

export default async function RootLayout({ children }: { children: ReactNode }) {
  // P2K.6: every script of a personal page carries the nonce of its answer (src/proxy.ts). The demo's pages stay prerendered.
  const nonce = PERSONAL ? ((await headers()).get("x-nonce") ?? undefined) : undefined;
  return (
    <html lang="en" data-theme="dark" suppressHydrationWarning>
      <body>
        <Script id="axis-preferences" strategy="beforeInteractive" nonce={nonce}>
          {PREFERENCES_SCRIPT}
        </Script>
        {children}
        <AutoScrollbars />
      </body>
    </html>
  );
}
