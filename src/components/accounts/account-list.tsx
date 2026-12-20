"use client";

import { Glyph } from "@/components/ui/glyph";
import { DataTable, type Column } from "@/components/common/data-table";
import { FirmIcon } from "@/components/common/firm-icon";
import { Badge } from "@/components/common/primitives";
import { Button } from "@/components/ui/button";
import type { Account } from "@/lib/domain/types";
import { inPeriod } from "@/lib/finance/scope";
import { tradeStats } from "@/lib/finance/trading";
import { formatUsd, toneOf } from "@/lib/format";
import { useUi } from "@/state/ui-store";
import { useOpen } from "@/state/use-open";
import { useWorkspace } from "@/state/workspace-store";

/** Account rows with their realized P&L for the selected period. */
export function AccountList({ accounts }: { accounts: readonly Account[] }) {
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
          Overview <Glyph char="›" />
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
