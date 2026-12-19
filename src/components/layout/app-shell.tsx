"use client";

import { useEffect, type ReactNode } from "react";
import { hydratePreferences, setUi } from "@/state/ui-store";
import { hydrateWorkspace } from "@/state/workspace-store";
import { Sidebar } from "./sidebar";
import { Topbar } from "./topbar";

export function AppShell({ children }: { children: ReactNode }) {
  useEffect(() => {
    hydratePreferences();
    hydrateWorkspace();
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
