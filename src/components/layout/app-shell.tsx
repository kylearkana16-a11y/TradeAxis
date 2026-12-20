"use client";

import { useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { hydratePreferences, isDemoSignedOut, setUi } from "@/state/ui-store";
import { hydrateWorkspace } from "@/state/workspace-store";
import { Sidebar } from "./sidebar";
import { Topbar } from "./topbar";

export function AppShell({ children }: { children: ReactNode }) {
  const router = useRouter();
  useEffect(() => {
    if (isDemoSignedOut()) router.replace("/signed-out");
  }, [router]);
  useEffect(() => {
    hydratePreferences();
    hydrateWorkspace();
    // Effects run once hydration has committed, so the page now responds to input. Browser tests wait for this.
    document.documentElement.dataset.hydrated = "true";
    const closeOnEscape = (e: KeyboardEvent) => e.key === "Escape" && setUi({ mobileNavOpen: false });
    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, []);
  return (
    <>
      <Sidebar />
      <div className="shell">
        <Topbar />
        <main className="main">{children}</main>
      </div>
    </>
  );
}
