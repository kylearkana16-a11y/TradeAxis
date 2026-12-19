import { SettingsView } from "@/components/settings/settings-view";

/** The open section comes from `?tab=`, so the page renders per request. */
export const dynamic = "force-dynamic";

export default function SettingsPage() {
  return <SettingsView />;
}
