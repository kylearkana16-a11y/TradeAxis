"use client";

import { Checkbox } from "@/components/ui/input";
import { Glyph } from "@/components/ui/glyph";
import { Card } from "@/components/ui/card";
import { DetailPair, PageFooter, PageHeader, Tabs } from "@/components/common/primitives";
import { ButtonLink } from "@/components/ui/button";
import { PERSONAL } from "@/lib/mode";
import { showGuide, useMe } from "@/state/me-store";
import { toast } from "@/state/toasts";
import { toggleTheme, useUi } from "@/state/ui-store";
import { oneOf, useQueryState } from "@/state/use-query-state";
import { CurrencySettings } from "./currency-settings";
import { PrivacySettings } from "./privacy-settings";
import { ProfileSettings } from "./profile-settings";
import { SecuritySettings } from "./security-settings";
import { UsageSettings } from "./usage-settings";

const TABS = [
  ["profile", "Trader profile"],
  ["connections", "Account connections"],
  ["workspace", "Workspace preferences"],
] as const;
/** P2K.5: needs a signed-in user, so the demo has neither. */
const PERSONAL_TABS = [...TABS, ["security", "Security"], ["privacy", "Privacy and data"]] as const;
const IDS = PERSONAL_TABS.map(([id]) => id);

const DESCRIPTIONS = {
  profile: "Manage your trader identity, connected accounts and workspace preferences.",
  connections: "Manage trader settings and account connections.",
  workspace: "Manage workspace preferences and trading account connections.",
  security: "Manage your password, sessions and connected devices.",
  privacy: "Manage your consents, export your data or delete your account.",
};

export function SettingsView() {
  const [params, update] = useQueryState();
  const tab = oneOf(params.get("tab"), PERSONAL ? IDS : IDS.slice(0, 3), "profile");
  return (
    <>
      <PageHeader title="Settings" description={DESCRIPTIONS[tab]} />
      <Tabs className="mb-4" items={PERSONAL ? PERSONAL_TABS : TABS} value={tab} onChange={(next) => update({ tab: next })} label="Settings section" />
      {tab === "profile" && <ProfileSettings />}
      {tab === "connections" && (
        <Card className="panel info-card">
          <h2>Account connections</h2>
          <p>Open the dedicated connection workspace to add accounts, initial fees and financial records.</p>
          <ButtonLink variant="primary" href="/accounts/connections">
            Open account connections <Glyph char="›" />
          </ButtonLink>
        </Card>
      )}
      {tab === "workspace" && <WorkspacePreferences />}
      {tab === "security" && <SecuritySettings />}
      {tab === "privacy" && <PrivacySettings />}
      <PageFooter>TradeAxis · Design preview only.</PageFooter>
    </>
  );
}

function GuideSetting() {
  const { ready, guideHidden } = useMe();
  return (
    <Card className="panel info-card">
      <h2>Getting started</h2>
      <div className="detail-pair">
        <span>Show the guide on the Overview</span>
        <label className="switch">
          <Checkbox
            aria-label="Show getting started"
            checked={!guideHidden}
            disabled={!ready}
            onChange={async (e) => {
              const result = await showGuide(e.currentTarget.checked);
              if (!result.ok) toast(result.error, "error");
            }}
          />
          Show
        </label>
      </div>
    </Card>
  );
}

function WorkspacePreferences() {
  const { theme } = useUi("theme");
  return (
    <>
    <Card className="panel info-card">
      <h2>Workspace</h2>
      <DetailPair label="Name" value="My Workspace" />
      <DetailPair label="Reporting timezone" value="Asia/Manila" />
      <div className="detail-pair">
        <span>Dark mode</span>
        <label className="switch">
          <Checkbox aria-label="Enable dark mode" checked={theme === "dark"} onChange={toggleTheme} />
          Enable
        </label>
      </div>
    </Card>
    {PERSONAL && <GuideSetting />}
    <UsageSettings />
    <CurrencySettings />
    </>
  );
}
