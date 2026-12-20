"use client";

import { Card } from "@/components/ui/card";
import { Glyph } from "@/components/ui/glyph";
import { PageFooter, PageHeader, Tabs } from "@/components/common/primitives";
import { ButtonLink } from "@/components/ui/button";
import { isLive, isProp } from "@/lib/domain/types";
import { accountsInScope, firmNames } from "@/lib/finance/scope";
import { setUi, useUi } from "@/state/ui-store";
import { useWorkspace } from "@/state/workspace-store";
import { AccountNotice } from "./account-notice";
import { AccountList } from "./account-list";

export function AccountsView() {
  const { accountTab } = useUi();
  const { accounts } = useWorkspace();
  const listed = accountsInScope(accounts, accountTab);
  const groups =
    accountTab === "prop"
      ? firmNames(accounts).map((firm) => ({ title: firm, rows: listed.filter((a) => a.name === firm) }))
      : [{ title: accountTab === "live" ? "Live trading accounts" : "All trading accounts", rows: listed }];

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
        ]}
      />
      <AccountNotice />
      {groups.map(({ title, rows }) => (
        <Card key={title} className="panel account-group-list">
          <div className="account-group-title">
            <h2>{title}</h2>
          </div>
          <AccountList accounts={rows} />
        </Card>
      ))}
      <PageFooter>*Latest snapshot. Manual setup does not connect or retrieve trading data.</PageFooter>
      <PageFooter>
        TradeAxis · Interactive design preview. All figures, account records and transactions are synthetic; no broker or Supabase connection.
      </PageFooter>
    </>
  );
}
