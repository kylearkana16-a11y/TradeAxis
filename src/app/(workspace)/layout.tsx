import type { ReactNode } from "react";
import { AppShell } from "@/components/layout/app-shell";
import { manilaToday } from "@/lib/dates";
import { PERSONAL } from "@/lib/mode";
import { describeFailure } from "@/server/actions/results";
import { loadWorkspaceRecords } from "@/server/dal/analytics";
import { publishCaptures } from "@/server/dal/captures";
import { refreshRatesForPage } from "@/server/dal/fx-auto";
import { openWorkspace } from "@/server/dal/workspace";
import { requireUser } from "@/server/session";
import { takeRate } from "@/server/rate-limit";
import type { AccountStart } from "@/state/workspace-store";

export default async function WorkspaceLayout({ children }: { children: ReactNode }) {
  if (!PERSONAL) return <AppShell>{children}</AppShell>;
  const viewer = await requireUser();
  // P2K.4: far above anyone's own use. Past it a page says its records were not loaded, without reading them.
  const allowed = (await takeRate("page", viewer.sub)).ok;
  const { profile } = await openWorkspace(viewer);
  // A failed read is shown as a failure. It never becomes an empty workspace or falls back to sample records.
  // Accounts, the financial ledger and the trading records are read in one transaction (P2G), so every page computes from one consistent
  // set; any part failing shows the whole workspace as not loaded.
  // P2I-R2: missing exchange rates are fetched first (server-side, cached as saved rates; checked at most once a minute per user, and
  // not at all with the provider off). A provider failure never blocks the page:
  // the records then convert with what is saved, disclosed as partial or stale.
  const fx = !allowed ? null : await refreshRatesForPage(viewer, manilaToday()).catch((error: unknown) => {
    describeFailure("refresh exchange rates", error);
    return null;
  });
  // P2J-R1: automatic MT5 screenshots waiting for the owner's session are saved to the journal through the P2H-R path (at most 3 per
  // request; one indexed query when none waits). A failure never blocks the page; the capture stays held and is retried.
  if (allowed) await publishCaptures(viewer).catch((error: unknown) => describeFailure("publish screenshots", error));
  const accounts: AccountStart = !allowed ? { status: "error" } : await loadWorkspaceRecords(viewer).then(
    (records) => ({ status: "ready" as const, ...records, fx: fx?.status ?? null, transientRates: fx?.rates ?? [] }),
    (error: unknown) => {
      const failure = describeFailure("load workspace", error);
      return { status: !failure.ok && failure.code === "denied" ? "denied" : "error" };
    },
  );
  // An empty value keeps the placeholder that the pages show for it.
  const { photoFile, ...details } = profile;
  const photoFileId = photoFile?.status === "ready" ? photoFile.id : "";
  const known = Object.fromEntries(Object.entries({ ...details, photoFileId, email: viewer.email }).filter(([, value]) => value));
  return <AppShell personal={{ today: manilaToday(), profile: known, accounts }}>{children}</AppShell>;
}
