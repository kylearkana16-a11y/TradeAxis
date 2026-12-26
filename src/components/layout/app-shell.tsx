"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { WelcomeWindow } from "@/components/onboarding/welcome-window";
import type { TraderProfile } from "@/lib/domain/types";
import type { Me } from "@/lib/onboarding";
import { reconcileFilesAction } from "@/server/actions/files";
import { hydratePreferences, isDemoSignedOut, setUi, startClock } from "@/state/ui-store";
import { NavigationProvider, usePendingHref, usePreparedRoutes } from "@/state/navigation";
import { hydrateMe } from "@/state/me-store";
import { hydrateWorkspace, type AccountStart } from "@/state/workspace-store";
import { AccountsUnavailable } from "./accounts-unavailable";
import { ConversionNotice } from "./conversion-notice";
import { LiveStream } from "./live-stream";
import { PageSkeleton } from "./page-skeleton";
import { Toaster } from "@/components/ui/toaster";
import { useFadeOn } from "@/components/ui/motion";
import { Sidebar } from "./sidebar";
import { Topbar } from "./topbar";

/** One address of each detail route. The id does not matter: only the route is prepared. */
const DETAIL_ROUTES = ["/accounts/any", "/strategies/any", "/journal/any", "/calendar/2026-12-19", "/calendar/month/2026-12"];

/** The page, or the skeleton of the page being opened. The old page is out of sight and out of reach until then. */
function Main({ children }: { children: ReactNode }) {
  const pending = usePendingHref();
  // The page that opened fades in once; it is already complete and usable while it does.
  const page = useFadeOn<HTMLDivElement>(usePathname());
  return (
    <main className="main" aria-busy={pending !== null || undefined}>
      {pending !== null && <PageSkeleton href={pending} />}
      <div ref={page} inert={pending !== null}>
        <AccountsUnavailable />
        <ConversionNotice />
        {children}
      </div>
    </main>
  );
}

/** What the server knows about the signed-in owner. Absent in the demo. */
export interface PersonalStart {
  today: string;
  profile: Partial<TraderProfile>;
  /** Saved accounts and prop firms, or why they could not be read. */
  accounts: AccountStart;
  me: Me;
}

export function AppShell({ personal, children }: { personal?: PersonalStart; children: ReactNode }) {
  useState(() => personal && startClock(personal.today));
  const router = useRouter();
  usePreparedRoutes(DETAIL_ROUTES);
  useEffect(() => {
    if (!personal && isDemoSignedOut()) router.replace("/signed-out");
  }, [router, personal]);
  useEffect(() => {
    hydratePreferences();
    hydrateWorkspace(personal?.profile, personal?.accounts);
    if (personal) hydrateMe(personal.me);
    if (personal) document.documentElement.dataset.workspace = "true";
    // Once per browser session, after the page settles: expire abandoned upload reservations and retry queued file removals.
    const tidy = personal && !sessionStorage.getItem("tradeaxis-files-tidied")
      ? window.setTimeout(() => (sessionStorage.setItem("tradeaxis-files-tidied", "1"), void reconcileFilesAction().catch(() => undefined)), 5000)
      : undefined;
    // Effects run once hydration has committed, so the page now responds to input. Browser tests wait for this.
    document.documentElement.dataset.hydrated = "true";
    const closeOnEscape = (e: KeyboardEvent) => e.key === "Escape" && setUi({ mobileNavOpen: false });
    document.addEventListener("keydown", closeOnEscape);
    // The browser may bring a page back whole, even after signing out. The server then decides again.
    const refresh = (e: PageTransitionEvent) => e.persisted && personal && window.location.reload();
    window.addEventListener("pageshow", refresh);
    return () => {
      window.clearTimeout(tidy);
      document.removeEventListener("keydown", closeOnEscape);
      window.removeEventListener("pageshow", refresh);
    };
  }, [personal]);
  return (
    <NavigationProvider>
      {personal && <LiveStream />}
      <Sidebar />
      <div className="shell">
        <Topbar />
        <Main>{children}</Main>
      </div>
      <Toaster />
      {personal && <WelcomeWindow />}
    </NavigationProvider>
  );
}
