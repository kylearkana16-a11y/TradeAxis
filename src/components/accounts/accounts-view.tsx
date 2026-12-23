"use client";

import { Card } from "@/components/ui/card";
import { Glyph } from "@/components/ui/glyph";
import { PageFooter, PageHeader, Tabs } from "@/components/common/primitives";
import { ButtonLink } from "@/components/ui/button";
import { isActive, isLive, isProp } from "@/lib/domain/types";
import { accountChoices, firmNames } from "@/lib/finance/scope";
import { setUi, useUi } from "@/state/ui-store";
import { PERSONAL } from "@/lib/mode";
import { useWorkspace, useWorkspaceStatus } from "@/state/workspace-store";
import { WorkspaceEmpty } from "./workspace-empty";
import { AccountNotice } from "./account-notice";
import { AccountList } from "./account-list";

export function AccountsView() {
  const { accountTab } = useUi("accountTab");
  const workspace = useWorkspace();
  const status = useWorkspaceStatus();
  const accounts = workspace.accounts.filter(isActive);
  const archived = workspace.accounts.filter((a) => !isActive(a));
  const listed = accountTab === "archived" ? archived : accountChoices(accounts, accountTab);
  const groups =
    accountTab === "prop"
      ? firmNames(accounts).map((firm) => ({ title: firm, rows: listed.filter((a) => a.name === firm) }))
      : [{ title: { all: "All trading accounts", live: "Live trading accounts", archived: "Archived accounts" }[accountTab], rows: listed }];

  return (
    <>
      <PageHeader
        title="Accounts"
        description="Manage prop firm and personal live trading accounts."
        actions={
          <ButtonLink variant="primary" href="/accounts/connections">
            <Glyph char="+" /> Connect account
          </ButtonLink>
        }
      />
      <Tabs
        className="mb-4"
        label="Account type"
        value={accountTab}
        onChange={(tab) => setUi({ accountTab: tab })}
        items={[
          ["all", `All accounts (${accounts.length})`],
          ["prop", `Prop firm accounts (${accounts.filter(isProp).length})`],
          ["live", `Live trading accounts (${accounts.filter(isLive).length})`],
          ["archived", `Archived (${archived.length})`],
        ]}
      />
      <AccountNotice />
      {PERSONAL && (
        <WorkspaceEmpty status={status} empty={!workspace.accounts.length} text="No trading accounts yet. Add one with Connect account." />
      )}
      {groups.map(({ title, rows }) => (
        <Card key={title} className="panel account-group-list">
          <div className="account-group-title">
            <h2>{title}</h2>
          </div>
          <AccountList accounts={rows} />
        </Card>
      ))}
      {/* One footer: in a personal workspace PageFooter shows the private-workspace notice in place of either text. */}
      <PageFooter>
        *Latest snapshot. Manual setup does not connect or retrieve trading data. All figures, account records and transactions are synthetic; no
        broker or Supabase connection.
      </PageFooter>
    </>
  );
}
