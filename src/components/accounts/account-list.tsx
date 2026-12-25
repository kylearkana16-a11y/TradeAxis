"use client";

import { DataTable, type Column } from "@/components/common/data-table";
import { FirmIcon } from "@/components/common/firm-icon";
import { Badge } from "@/components/common/primitives";
import type { Account } from "@/lib/domain/types";
import { PERSONAL } from "@/lib/mode";
import { inPeriod } from "@/lib/finance/scope";
import { tradeStats } from "@/lib/finance/trading";
import { formatUsd, toneOf } from "@/lib/format";
import { useUi } from "@/state/ui-store";
import { useOpen } from "@/state/use-open";
import { useLiveAccount } from "@/state/live-store";
import { useWorkspace } from "@/state/workspace-store";
import { connectionLabel } from "@/lib/accounts/environment";
import { AccountActions } from "./account-actions";
import { DemoBadge } from "./demo-badge";
import type { RateBook } from "@/lib/finance/fx";
import { currentValueText } from "@/lib/finance/current-value";

/** P2J-R1-R: each account's own newest equity; only this cell re-renders with it. */
function LiveEquity({ account, book, to }: { account: Account; book: RateBook; to: string }) {
  return <>{currentValueText(useLiveAccount(account).equity, account, book, to)}</>;
}

/** Account rows with their realized P&L for the selected period. */
export function AccountList({ accounts }: { accounts: readonly Account[] }) {
  const { period } = useUi("period");
  const { trades, book, reportingCurrency } = useWorkspace();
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
            <strong>
              {a.label}
              <DemoBadge account={a} />
            </strong>
            <small>{a.name}</small>
          </div>
        </div>
      ),
    },
    { header: "Type", cell: (a) => a.type },
    {
      header: "Status",
      cell: (a) => (
        <>
          <Badge label={a.archivedAt ? "Archived" : a.status} tone={a.archivedAt ? "neutral" : undefined} />
          {/* Lifecycle status above, broker connection below: a saved account is never shown as connected before a real sync. */}
          {PERSONAL && <span className="subcell">{connectionLabel(a).label}</span>}
        </>
      ),
    },
    { header: "Platform / login", cell: (a) => <>{a.platform}<span className="subcell">{`#${a.login}`}</span></> },
    { header: "Equity*", numeric: true, cell: (a) => <LiveEquity account={a} book={book} to={reportingCurrency} /> },
    { header: "Period net P&L", numeric: true, tone: (a) => toneOf(net(a)), cell: (a) => formatUsd(net(a), true) },
    { header: "Actions", numeric: true, cell: (a) => <AccountActions account={a} /> },
  ];
  return (
    <DataTable
      className="account-list"
      columns={columns}
      rows={accounts}
      rowKey={(a) => a.id}
      rowLabel={(a) => `Open ${a.label}`}
      empty={PERSONAL ? "No matching accounts." : "No matching sample accounts."}
      onOpen={(a) => open.account(a.id)}
      intent={(a) => open.intent.account(a.id)}
    />
  );
}
