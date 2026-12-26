"use client";

import { useEffect, type ReactNode } from "react";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { hydratePreferences } from "@/state/ui-store";

export function AuthCard({ children, wide }: { children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    // An expired session can lead here from inside the app. Loading the page anew drops the records and pages still in memory.
    if (document.documentElement.dataset.workspace) return window.location.reload();
    hydratePreferences();
    document.documentElement.dataset.hydrated = "true";
  }, []);
  return (
    <main className="grid min-h-dvh place-items-center p-5">
      <Card className={cn("panel w-full p-6", wide ? "max-w-[560px]" : "max-w-[380px]")}>
        <div className="mb-5 flex items-center gap-[9px] text-lg tracking-tight">
          <span className="axis-brand-symbol" aria-hidden="true" />
          <strong>TradeAxis</strong>
        </div>
        {children}
      </Card>
    </main>
  );
}

export function AuthHeading({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="mb-5">
      <h1 className="text-xl font-semibold">{title}</h1>
      <p className="mt-1 text-[13px] text-muted-foreground">{children}</p>
    </div>
  );
}

/** Announced to screen readers when it appears. */
export function AuthMessage({ error, notice }: { error?: string; notice?: string }) {
  return (
    <>
      <p role="alert" className="text-[13px] text-negative empty:hidden">
        {error}
      </p>
      <p role="status" className="text-[13px] text-muted-foreground empty:hidden">
        {!error && notice}
      </p>
    </>
  );
}
