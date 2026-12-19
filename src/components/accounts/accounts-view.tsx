"use client";

import { DataTable, type Column } from "@/components/common/data-table";
import { FirmIcon } from "@/components/common/firm-icon";
import { Badge, PageFooter, PageHeader, Tabs } from "@/components/common/primitives";
import { Button, ButtonLink } from "@/components/ui/button";
import { isLive, isProp, type Account } from "@/lib/domain/types";
import { accountsInScope, firmNames, inPeriod } from "@/lib/finance/scope";
import { tradeStats } from "@/lib/finance/trading";
import { formatUsd, toneOf } from "@/lib/format";
import { setUi, useUi } from "@/state/ui-store";
import { useOpen } from "@/state/use-open";
import { useWorkspace } from "@/state/workspace-store";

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
            + Connect account
          </ButtonLink>
        }
      />
      <Tabs
        label="Account type"
        value={accountTab}
        onChange={(tab) => setUi({ accountTab: tab })}
        items={[
          ["all", `All accounts (${accounts.length})`],
          ["prop", `Prop firm accounts (${accounts.filter(isProp).length})`],
          ["live", `Live trading accounts (${accounts.filter(isLive).length})`],
        ]}
      />
      {groups.map(({ title, rows }) => (
        <div key={title} className="panel account-group-list">
          <div className="account-group-title">
            <h2>{title}</h2>
          </div>
          <AccountList accounts={rows} />
        </div>
      ))}
      <PageFooter>*Latest snapshot. Manual setup does not connect or retrieve trading data.</PageFooter>
      <PageFooter>
        TradeAxis · Interactive design preview. All figures, account records and transactions are synthetic; no broker or Supabase connection.
      </PageFooter>
    </>
  );
}

/** Account rows with their realized P&L for the selected period. */
function AccountList({ accounts }: { accounts: readonly Account[] }) {
  const { period } = useUi();
  const { trades } = useWorkspace();
  const open = useOpen();
  const inView = inPeriod(trades, period);
  const net = (a: Account) => tradeStats(inView.filter((t) => t.account === a.id)).net;
  const columns: Column<Account>[] = [
    {
      header: "Account / firm",
      cell: (a) => (
        <div className="account-name">
          <FirmIcon account={a} />
          <div className="acct-identity">
            <strong>{a.label}</strong>
            <small>{a.name}</small>
          </div>
        </div>
      ),
    },
    { header: "Type", cell: (a) => a.type },
    { header: "Status", cell: (a) => <Badge label={a.status} /> },
    { header: "Platform / login", cell: (a) => <>{a.platform}<span className="subcell">{`#${a.login}`}</span></> },
    { header: "Equity*", numeric: true, cell: (a) => formatUsd(a.equity) },
    { header: "Period net P&L", numeric: true, tone: (a) => toneOf(net(a)), cell: (a) => formatUsd(net(a), true) },
    {
      header: "",
      cell: (a) => (
        <Button size="small" variant="ghost" aria-label={`Overview of ${a.label}`} onClick={(e) => { e.stopPropagation(); open.account(a.id); }}>
          Overview ›
        </Button>
      ),
    },
  ];
  return (
    <DataTable
      className="account-list"
      columns={columns}
      rows={accounts}
      rowKey={(a) => a.id}
      rowLabel={(a) => `Open ${a.label}`}
      empty="No matching sample accounts."
      onOpen={(a) => open.account(a.id)}
    />
  );
}
