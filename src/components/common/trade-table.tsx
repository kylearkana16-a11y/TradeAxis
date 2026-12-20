"use client";

import { Glyph } from "@/components/ui/glyph";
import { Button } from "@/components/ui/button";
import type { Trade } from "@/lib/domain/types";
import { formatUsd, plural, toneOf } from "@/lib/format";
import { strategyName } from "@/lib/finance/attribution";
import { byDateDesc } from "@/lib/finance/trading";
import { useOpen } from "@/state/use-open";
import { emptyJournal, useWorkspace } from "@/state/workspace-store";
import { DataTable, type Column } from "./data-table";
import { Badge } from "./primitives";

export function TradeTable({ trades }: { trades: readonly Trade[] }) {
  const { accounts, strategies, journal } = useWorkspace();
  const open = useOpen();
  const columns: Column<Trade>[] = [
    { header: "Date / Trade ID", cell: (t) => <>{t.date}<span className="subcell">{t.id}</span></> },
    { header: "Symbol", cell: (t) => <strong>{t.symbol}</strong> },
    { header: "Side", cell: (t) => <Badge label={t.direction} tone={t.direction === "Buy" ? "info" : "neutral"} /> },
    { header: "Strategy", cell: (t) => strategyName(strategies, t.strategyId) },
    { header: "Account", cell: (t) => accounts.find((a) => a.id === t.account)?.label },
    {
      header: "Journal",
      cell: (t) => {
        const entry = journal[t.id] ?? emptyJournal;
        return (
          <>
            <span className="image-indicator">{plural(entry.images.length, "image")}</span>
            <span className="subcell">{entry.notes || entry.lesson ? "Notes saved" : "No notes"}</span>
          </>
        );
      },
    },
    { header: "Net P&L", numeric: true, tone: (t) => toneOf(t.net), cell: (t) => formatUsd(t.net, true) },
    {
      header: "",
      cell: (t) => (
        <Button size="small" variant="ghost" aria-label={`Open journal for ${t.id}`} onClick={(e) => { e.stopPropagation(); open.trade(t.id); }}>
          Journal <Glyph char="›" />
        </Button>
      ),
    },
  ];
  return <DataTable columns={columns} rows={byDateDesc(trades)} rowKey={(t) => t.id} empty="No matching trades." onOpen={(t) => open.trade(t.id)} />;
}
