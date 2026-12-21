import type { ReactNode } from "react";
import { AppShell } from "@/components/layout/app-shell";
import { manilaToday } from "@/lib/dates";
import { PERSONAL } from "@/lib/mode";
import { openWorkspace } from "@/server/dal/workspace";
import { requireUser } from "@/server/session";

export default async function WorkspaceLayout({ children }: { children: ReactNode }) {
  if (!PERSONAL) return <AppShell>{children}</AppShell>;
  const viewer = await requireUser();
  const { profile } = await openWorkspace(viewer);
  // An empty value keeps the placeholder that the pages show for it.
  const known = Object.fromEntries(Object.entries({ ...profile, email: viewer.email }).filter(([, value]) => value));
  return <AppShell personal={{ today: manilaToday(), profile: known }}>{children}</AppShell>;
}
