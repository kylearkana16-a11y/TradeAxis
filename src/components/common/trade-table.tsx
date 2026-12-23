"use client";

import { Glyph } from "@/components/ui/glyph";
import { Button } from "@/components/ui/button";
import type { Trade } from "@/lib/domain/types";
import { formatIn, plural, toneOf } from "@/lib/format";
import { strategyName } from "@/lib/finance/attribution";
import { byDateDesc } from "@/lib/finance/trading";
import { useOpen } from "@/state/use-open";
import { emptyJournal, useWorkspace } from "@/state/workspace-store";
import { DataTable, type Column } from "./data-table";
import { Badge } from "./primitives";

/** Columns of every trade list. */
export function useTradeColumns(): Column<Trade>[] {
  const { accounts, strategies, journal } = useWorkspace();
  const open = useOpen();
  return [
    { header: "Date / Trade ID", sortBy: (t) => `${t.date} ${t.closedAt ?? ""}`, cell: (t) => <>{t.date}<span className="subcell">{t.id}</span></> },
    { header: "Symbol", sortBy: (t) => t.symbol, cell: (t) => <strong>{t.symbol}</strong> },
    { header: "Side", sortBy: (t) => t.direction, cell: (t) => <Badge label={t.direction} tone={t.direction === "Buy" ? "info" : "neutral"} /> },
    { header: "Strategy", sortBy: (t) => strategyName(strategies, t.strategyId), cell: (t) => strategyName(strategies, t.strategyId) },
    { header: "Account", sortBy: (t) => accounts.find((a) => a.id === t.account)?.label, cell: (t) => accounts.find((a) => a.id === t.account)?.label },
    {
      header: "Journal",
      cell: (t) => {
        const entry = journal[t.id] ?? emptyJournal;
        return (
          <>
            <span className="image-indicator">{plural(entry.images.length, "image")}</span>
            <span className="subcell">{entry.notes || entry.lesson || entry.improvements ? "Notes saved" : "No notes"}</span>
          </>
        );
      },
    },
    { header: "Net P&L", numeric: true, sortBy: (t) => t.net, tone: (t) => toneOf(t.net), cell: (t) => formatIn(t.net, t.currency, true) },
    {
      header: "",
      cell: (t) => (
        <Button size="small" variant="ghost" aria-label={`Open journal for ${t.id}`} onClick={(e) => { e.stopPropagation(); open.trade(t.id); }}>
          Journal <Glyph char="›" />
        </Button>
      ),
    },
  ];
}

export function TradeTable({ trades }: { trades: readonly Trade[] }) {
  const columns = useTradeColumns();
  const open = useOpen();
  return <DataTable columns={columns} rows={byDateDesc(trades)} rowKey={(t) => t.id} empty="No matching trades." onOpen={(t) => open.trade(t.id)} intent={(t) => open.intent.trade(t.id)} />;
}
