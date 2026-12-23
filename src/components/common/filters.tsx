"use client";

import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Glyph } from "@/components/ui/glyph";
import { NativeSelect, type SelectOption } from "@/components/ui/native-select";
import { isDemo } from "@/lib/accounts/environment";
import type { Account, EnvironmentScope, Period, Trade } from "@/lib/domain/types";
import { downloadText, toCsv } from "@/lib/files";
import { strategyName } from "@/lib/finance/attribution";
import { setUi, useUi } from "@/state/ui-store";
import { useWorkspace } from "@/state/workspace-store";
import { PERSONAL } from "@/lib/mode";

const PERIODS: SelectOption[] = [
  { value: "month", label: "This month" },
  { value: "week", label: "This week" },
  { value: "all", label: "All time" },
];

export function PeriodSelect({ label }: { label: string }) {
  const { period } = useUi("period");
  return <NativeSelect aria-label={label} value={period} options={PERIODS} onValueChange={(v) => setUi({ period: v as Period })} />;
}

const ENVIRONMENT_OPTIONS: SelectOption[] = [
  { value: "real", label: "Real accounts" },
  { value: "demo", label: "Demo accounts" },
  { value: "all", label: "Real and demo" },
];

/**
 * Real (default), Demo or All for trading figures, independent of the finance type, account, period and strategy filters. Shown only
 * when the workspace has a demo account. Cash flow, payouts and financial ROI always count real accounts only.
 */
export function EnvironmentSelect({ label = "Environment" }: { label?: string }) {
  const { environment } = useUi("environment");
  const { accounts } = useWorkspace();
  if (!accounts.some(isDemo)) return null;
  return <NativeSelect aria-label={label} value={environment} options={ENVIRONMENT_OPTIONS} onValueChange={(v) => setUi({ environment: v as EnvironmentScope })} />;
}

/** Account name in a filter. Archived accounts stay selectable there, so their history can be reviewed. */
export const accountLabel = (a: Account) => `${a.label}${isDemo(a) ? " · Demo" : ""}${a.archivedAt ? " (archived)" : ""}`;

/** Account options with the login appended, e.g. "Alpha Pro 50K · #87041026". */
export const accountOptions = (accounts: readonly Account[], allLabel?: string): SelectOption[] => [
  ...(allLabel ? [{ value: "all", label: allLabel }] : []),
  ...accounts.map((a) => ({ value: a.id, label: `${accountLabel(a)} · #${a.login}` })),
];

/** Period, account and CSV controls shared by the portfolio-wide pages. */
export function PageFilters({ trades, withAccount = true, choices, fileName = PERSONAL ? "tradeaxis-trades.csv" : "axis-synthetic-trades.csv", children }: {
  /** Trades currently in view; these are what Export writes. */
  trades: readonly Trade[];
  withAccount?: boolean;
  /** Accounts the filter offers; every account by default. */
  choices?: readonly Account[];
  fileName?: string;
  children?: ReactNode;
}) {
  const { accountFilter } = useUi("accountFilter");
  const { accounts: all, strategies } = useWorkspace();
  const accounts = choices ?? all;
  const exportTrades = () =>
    downloadText(
      toCsv([
        ["date", "execution_id", "account", "symbol", "strategy", "direction", "net_pnl_usd"],
        ...trades.map((t) => [t.date, t.id, t.account, t.symbol, strategyName(strategies, t.strategyId), t.direction, t.net]),
      ]),
      "text/csv;charset=utf-8",
      fileName,
    );
  return (
    <div className="filters">
      <PeriodSelect label="Date range" />
      {withAccount && (
        <NativeSelect
          aria-label="Account filter"
          value={accountFilter}
          options={[{ value: "all", label: "All accounts" }, ...accounts.map((a) => ({ value: a.id, label: accountLabel(a) }))]}
          onValueChange={(v) => setUi({ accountFilter: v })}
        />
      )}
      {children}
      <Button title={PERSONAL ? "Export filtered trades" : "Export filtered synthetic trades"} onClick={exportTrades}>
        <Glyph char="↓" />
        Export
      </Button>
    </div>
  );
}
