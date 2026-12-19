"use client";

import { DetailPair, PageFooter, PageHeader, Tabs } from "@/components/common/primitives";
import { ButtonLink } from "@/components/ui/button";
import { toggleTheme, useUi } from "@/state/ui-store";
import { oneOf, useQueryState } from "@/state/use-query-state";
import { ProfileSettings } from "./profile-settings";

const TABS = [
  ["profile", "Trader profile"],
  ["connections", "Account connections"],
  ["workspace", "Workspace preferences"],
] as const;

const DESCRIPTIONS = {
  profile: "Manage your trader identity, connected accounts and workspace preferences.",
  connections: "Manage trader settings and account connections.",
  workspace: "Manage workspace preferences and trading account connections.",
};

export function SettingsView() {
  const [params, update] = useQueryState();
  const tab = oneOf(params.get("tab"), ["profile", "connections", "workspace"], "profile");
  return (
    <>
      <PageHeader title="Settings" description={DESCRIPTIONS[tab]} />
      <Tabs items={TABS} value={tab} onChange={(next) => update({ tab: next })} label="Settings section" />
      {tab === "profile" && <ProfileSettings />}
      {tab === "connections" && (
        <div className="panel info-card">
          <h2>Account connections</h2>
          <p>Open the dedicated connection workspace to add accounts, initial fees and financial records.</p>
          <ButtonLink variant="primary" href="/accounts/connections">
            Open account connections ›
          </ButtonLink>
        </div>
      )}
      {tab === "workspace" && <WorkspacePreferences />}
      <PageFooter>TradeAxis · Design preview only.</PageFooter>
    </>
  );
}

function WorkspacePreferences() {
  const { theme } = useUi();
  return (
    <div className="panel info-card">
      <h2>Workspace</h2>
      <DetailPair label="Name" value="My Workspace" />
      <DetailPair label="Reporting currency" value="USD" />
      <DetailPair label="Reporting timezone" value="Asia/Manila" />
      <div className="detail-pair">
        <span>Dark mode</span>
        <label className="switch">
          <input type="checkbox" aria-label="Enable dark mode" checked={theme === "dark"} onChange={toggleTheme} />
          Enable
        </label>
      </div>
    </div>
  );
}
