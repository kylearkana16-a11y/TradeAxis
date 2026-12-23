import type { ReactNode } from "react";
import { AppShell } from "@/components/layout/app-shell";
import { manilaToday } from "@/lib/dates";
import { PERSONAL } from "@/lib/mode";
import { describeFailure } from "@/server/actions/results";
import { listAccountData } from "@/server/dal/accounts";
import { openWorkspace } from "@/server/dal/workspace";
import { requireUser } from "@/server/session";
import type { AccountStart } from "@/state/workspace-store";

export default async function WorkspaceLayout({ children }: { children: ReactNode }) {
  if (!PERSONAL) return <AppShell>{children}</AppShell>;
  const viewer = await requireUser();
  const { profile } = await openWorkspace(viewer);
  // A failed read is shown as a failure. It never becomes an empty workspace or falls back to sample records.
  const accounts: AccountStart = await listAccountData(viewer).then(
    (data) => ({ status: "ready" as const, ...data }),
    (error: unknown) => {
      const failure = describeFailure("load accounts", error);
      return { status: !failure.ok && failure.code === "denied" ? "denied" : "error" };
    },
  );
  // An empty value keeps the placeholder that the pages show for it.
  const known = Object.fromEntries(Object.entries({ ...profile, email: viewer.email }).filter(([, value]) => value));
  return <AppShell personal={{ today: manilaToday(), profile: known, accounts }}>{children}</AppShell>;
}
