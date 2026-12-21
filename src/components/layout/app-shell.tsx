"use client";

import { useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { DEMO_TODAY } from "@/lib/dates";
import { hydratePreferences, isDemoSignedOut, setUi } from "@/state/ui-store";
import { NavigationProvider, usePendingHref, usePreparedRoutes } from "@/state/navigation";
import { hydrateWorkspace } from "@/state/workspace-store";
import { PageSkeleton } from "./page-skeleton";
import { Sidebar } from "./sidebar";
import { Topbar } from "./topbar";

/** One address of each detail route. The id does not matter: only the route is prepared. */
const DETAIL_ROUTES = ["/accounts/any", "/strategies/any", "/journal/any", `/calendar/${DEMO_TODAY}`, `/calendar/month/${DEMO_TODAY.slice(0, 7)}`];

/** The page, or the skeleton of the page being opened. The old page is out of sight and out of reach until then. */
function Main({ children }: { children: ReactNode }) {
  const pending = usePendingHref();
  return (
    <main className="main" aria-busy={pending !== null || undefined}>
      {pending !== null && <PageSkeleton href={pending} />}
      <div inert={pending !== null}>{children}</div>
    </main>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const router = useRouter();
  usePreparedRoutes(DETAIL_ROUTES);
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
    <NavigationProvider>
      <Sidebar />
      <div className="shell">
        <Topbar />
        <Main>{children}</Main>
      </div>
    </NavigationProvider>
  );
}
