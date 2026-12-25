"use client";

import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Glyph } from "@/components/ui/glyph";
import { useFadeOn } from "@/components/ui/motion";
import { Checkbox, Input } from "@/components/ui/input";
import { NativeSelect, toOptions, type SelectOption } from "@/components/ui/native-select";
import { UNAVAILABLE } from "@/lib/analytics/availability";
import { DEFAULT_VIEW, exploreTrades, grossOf, pageOf, sortRows, type ExplorerView } from "@/lib/analytics/explorer";
import { UNASSIGNED } from "@/lib/analytics/query";
import { SESSION_KEYS, SESSION_NAMES, sessionOf } from "@/lib/analytics/sessions";
import { manilaTime } from "@/lib/dates";
import type { Trade } from "@/lib/domain/types";
import { instrumentsOf } from "@/lib/finance/analytics";
import { formatPlannedRr, realizedR } from "@/lib/finance/r-multiple";
import { durationMinutes } from "@/lib/finance/trading";
import { formatDuration, formatNumber, formatPrice, formatR, formatUsd, toneOf } from "@/lib/format";
import { setUi, useUi } from "@/state/ui-store";
import { useOpen } from "@/state/use-open";
import { useWorkspace } from "@/state/workspace-store";
import { DataTable, type Column } from "./data-table";
import { PanelHead, Tabs } from "./primitives";
import { useTradeColumns } from "./trade-table";

const SIDES: SelectOption[] = [
  { value: "all", label: "Both sides" },
  { value: "Buy", label: "Long" },
  { value: "Sell", label: "Short" },
];
const OUTCOMES: SelectOption[] = [
  { value: "all", label: "All outcomes" },
  { value: "win", label: "Wins" },
  { value: "loss", label: "Losses" },
  { value: "breakeven", label: "Breakeven" },
];
const SESSIONS: SelectOption[] = [{ value: "all", label: "All sessions" }, ...SESSION_KEYS.map((value) => ({ value, label: SESSION_NAMES[value] }))];
const PAGE_SIZES: SelectOption[] = ["25", "50", "100"].map((value) => ({ value, label: `${value} per page` }));

const numeric = (header: string, pick: (t: Trade) => number | null | undefined, format: (v: number) => string = formatNumber): Column<Trade> => ({
  header,
  numeric: true,
  sortBy: pick,
  cell: (t) => {
    const value = pick(t);
    return value == null ? "N/A" : format(value);
  },
});
/** Costs are stored above zero and shown as what they did to the result. */
const cost = (value: number) => formatUsd(0 - value, true);

/** Execution fields shown on request. A value the source did not supply is N/A. */
const DETAILS: Column<Trade>[] = [
  { header: "Ticket", sortBy: (t) => t.ticket, cell: (t) => t.ticket ?? "N/A" },
  { header: "Opened", sortBy: (t) => t.openedAt, cell: (t) => (t.openedAt ? manilaTime(t.openedAt) : "N/A") },
  { header: "Closed", sortBy: (t) => t.closedAt, cell: (t) => (t.closedAt ? manilaTime(t.closedAt) : "N/A") },
  numeric("Duration", durationMinutes, formatDuration),
  { header: "Session", sortBy: (t) => SESSION_NAMES[sessionOf(t)], cell: (t) => SESSION_NAMES[sessionOf(t)] },
  numeric("Entry", (t) => t.entryPrice, formatPrice),
  numeric("Exit", (t) => t.exitPrice, formatPrice),
  numeric("Stop loss", (t) => t.stopLoss, formatPrice),
  numeric("Take profit", (t) => t.takeProfit, formatPrice),
  numeric("Lots", (t) => t.lots),
  numeric("Pips", (t) => t.pips),
  numeric("Initial risk", (t) => t.initialRisk, (v) => formatUsd(v)),
  numeric("Planned RR", (t) => t.plannedRr, formatPlannedRr),
  { ...numeric("Realized R", realizedR, formatR), tone: (t) => toneOf(realizedR(t)) },
  numeric("Gross P&L", grossOf, (v) => formatUsd(v, true)),
  numeric("Commission", (t) => t.commission, cost),
  numeric("Swap", (t) => t.swap, cost),
];

interface TradeExplorerProps {
  /** Keeps this list's filters while the reader visits a trade. */
  id: string;
  title: string;
  description?: string;
  trades: readonly Trade[];
  aside?: ReactNode;
  /** Shown when the scope holds no trade at all, before any filter. */
  emptyText?: string;
}

type FilterKey = "instrument" | "direction" | "outcome" | "session" | "strategyId";

/** Searchable, sortable and paged list of closed trades, shared by every page that shows a full history. */
export function TradeExplorer({ id, title, description, trades, aside, emptyText }: TradeExplorerProps) {
  const { explorers } = useUi("explorers");
  const workspace = useWorkspace();
  const open = useOpen();
  const base = useTradeColumns();
  const view = explorers[id] ?? DEFAULT_VIEW;
  // Every change except turning the page starts again at the first one.
  const update = (patch: Partial<ExplorerView>) => setUi({ explorers: { ...explorers, [id]: { ...view, page: 0, ...patch } } });
  const columns = view.detailed ? [...base.slice(0, 5), ...DETAILS, ...base.slice(5)] : base;
  const sorted = columns.find((c) => c.header === view.sort) ?? base[0];
  const found = sortRows(exploreTrades(trades, view, workspace), sorted.sortBy!, view.desc);
  const { rows, page, pages, from, to } = pageOf(found, view.page, view.pageSize);
  // Turning the page, sorting and filtering fade the new rows in; the frame and the pager stay.
  const table = useFadeOn<HTMLDivElement>(`${page}|${JSON.stringify(view)}`);
  const filter = (label: string, key: FilterKey, options: SelectOption[]) => (
    <NativeSelect aria-label={label} className="h-8 text-xs" value={view[key]} options={options} onValueChange={(v) => update({ [key]: v })} />
  );
  return (
    <Card className="panel" data-testid="trade-explorer">
      <PanelHead title={title} description={description}>
        <div className="flex flex-wrap items-center gap-2">
          {aside}
          <Tabs
            label="Trade columns"
            items={[["compact", "Compact"], ["detailed", "All columns"]] as const}
            value={view.detailed ? "detailed" : "compact"}
            onChange={(v) => update({ detailed: v === "detailed", page })}
          />
        </div>
      </PanelHead>
      <div className="journal-filter px-4 pb-3 min-[851px]:px-5">
        <Input
          aria-label="Search trades"
          placeholder="Search symbol / ID"
          className="h-8 text-xs"
          value={view.query}
          onChange={(e) => update({ query: e.target.value })}
        />
        {filter("Trade instrument", "instrument", [{ value: "all", label: "All symbols" }, ...toOptions(instrumentsOf(trades).sort())])}
        {filter("Trade side", "direction", SIDES)}
        {filter("Trade outcome", "outcome", OUTCOMES)}
        {filter("Trade session", "session", SESSIONS)}
        {filter("Trade strategy", "strategyId", [
          { value: "all", label: "All strategies" },
          ...workspace.strategies.map((s) => ({ value: s.id, label: s.name })),
          { value: UNASSIGNED, label: "Unassigned" },
        ])}
        <label className="switch whitespace-nowrap">
          <Checkbox checked={view.withImages} onChange={(e) => update({ withImages: e.target.checked })} />
          Has images
        </label>
      </div>
      <div ref={table}>
      <DataTable
        columns={columns}
        rows={rows}
        rowKey={(t) => t.id}
        empty={!trades.length && emptyText ? emptyText : "No matching trades."}
        onOpen={(t) => open.trade(t.id)}
        intent={(t) => open.intent.trade(t.id)}
        sort={{ header: sorted.header, desc: view.desc }}
        onSort={(header) => update({ sort: header, desc: header === sorted.header ? !view.desc : true })}
      />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs text-muted-foreground min-[851px]:px-5">
        <span aria-live="polite">
          {`${from}–${to} of ${found.length} trades${found.length < trades.length ? ` (${trades.length} before filters)` : ""}`}
        </span>
        <div className="flex items-center gap-2">
          <NativeSelect
            aria-label="Trades per page"
            className="h-8 text-xs"
            value={String(view.pageSize)}
            options={PAGE_SIZES}
            onValueChange={(v) => update({ pageSize: Number(v) })}
          />
          <Button size="small" className="size-8 min-h-0 p-0" aria-label="Previous trades" disabled={page === 0} onClick={() => update({ page: page - 1 })}>
            <Glyph char="‹" />
          </Button>
          <span>{`${page + 1} / ${pages}`}</span>
          <Button size="small" className="size-8 min-h-0 p-0" aria-label="Next trades" disabled={page === pages - 1} onClick={() => update({ page: page + 1 })}>
            <Glyph char="›" />
          </Button>
        </div>
      </div>
    </Card>
  );
}

const ACTIVITY = [
  ["closed", "Closed Trades"],
  ["open", "Open Positions"],
  ["pending", "Pending Orders"],
  ["exposure", "Exposure"],
] as const;
type ActivityTab = (typeof ACTIVITY)[number][0];
const NEEDS: Record<Exclude<ActivityTab, "closed">, string> = {
  open: UNAVAILABLE.positions,
  pending: UNAVAILABLE.orders,
  exposure: UNAVAILABLE.exposure,
};

/** Trading activity of one account. Only closed trades are recorded; the other tabs name what they need. */
export function TradeActivity(props: TradeExplorerProps) {
  const [tab, setTab] = useState<ActivityTab>("closed");
  return (
    <>
      <Tabs label="Trading activity" className="mb-3" items={ACTIVITY} value={tab} onChange={setTab} />
      {tab === "closed" ? (
        <TradeExplorer {...props} />
      ) : (
        <Card className="panel info-card">
          <h2>{ACTIVITY.find(([id]) => id === tab)![1]}</h2>
          <p>{`Unavailable. ${NEEDS[tab]}`}</p>
        </Card>
      )}
    </>
  );
}
