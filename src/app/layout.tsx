import type { Metadata } from "next";
import Script from "next/script";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "TradeAxis",
  description: "Trading workspace preview with synthetic demo data.",
};

/** Applies saved preferences before first paint. Keys match src/state/ui-store.ts. */
const PREFERENCES_SCRIPT = `try{var d=document.documentElement;if(localStorage.getItem("tradeaxis.theme")==="dark")d.dataset.theme="dark";if(localStorage.getItem("tradeaxis.sidebar-collapsed")==="true")d.classList.add("axis-collapsed")}catch(e){}`;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" data-theme="light" suppressHydrationWarning>
      <body>
        <Script id="axis-preferences" strategy="beforeInteractive">
          {PREFERENCES_SCRIPT}
        </Script>
        {children}
      </body>
    </html>
  );
}
