"use client";

import { accountCurrency } from "@/lib/finance/fx";
import { useState, type ReactNode } from "react";
import { Badge, Missing, PanelHead, StatLine, Tabs } from "@/components/common/primitives";
import { realizedRText } from "@/components/common/trade-statistics";
import { Card } from "@/components/ui/card";
import { UNAVAILABLE } from "@/lib/analytics/availability";
import type { StreakSummary } from "@/lib/analytics/streaks";
import { longDate, shortDate } from "@/lib/dates";
import { connectionLabel, isDemo } from "@/lib/accounts/environment";
import { isProp } from "@/lib/domain/types";
import type { AccountData } from "@/lib/finance/account";
import type { Coverage } from "@/lib/finance/trading";
import { formatDuration, formatGain, formatNumber, formatPercent, formatRatio, formatIn, formatUsd, plural, toneOf } from "@/lib/format";
import { useWorkspace } from "@/state/workspace-store";
import { PERSONAL } from "@/lib/mode";

const TABS = [
  ["information", "Information"],
  ["statistics", "Statistics"],
  ["general", "General"],
] as const;
type InfoTab = (typeof TABS)[number][0];

const DESCRIPTIONS: Record<InfoTab, string> = {
  information: "Gains and flows of the selected period · latest balance snapshot",
  statistics: "Closed trades of the selected period",
  general: "Account identity and connection",
};

/** A row whose value is missing says so and gives the reason. */
function Row({ label, value, tone, missing }: { label: string; value: ReactNode; tone?: string; missing?: string | false | null }) {
  return <StatLine label={label} tone={missing ? undefined : tone} value={missing ? <Missing reason={missing} /> : value} />;
}

/** Average with the trades it covers when some have no value. */
const averaged = ({ average, covered, count }: Coverage, format: (v: number) => string) =>
  average === null ? "N/A" : format(average) + (covered < count ? ` · ${covered} of ${count} trades` : "");

const streakText = ({ current }: StreakSummary, noun: string) => (current ? plural(current.length, `${current.outcome === "win" ? "winning" : "losing"} ${noun}`) : "None");

function Information({ data: { account, analysis, stats, highest, live, prop } }: { data: AccountData }) {
  const { returns, unavailable } = analysis;
  const missing = !returns ? UNAVAILABLE[unavailable ?? "noBase"] : !stats.count && UNAVAILABLE.noTrades;
  const gain = (value: number | null | undefined) => ({ value: formatGain(value ?? null), tone: toneOf(value), missing });
  return (
    <>
      <Row label="Gain" {...gain(returns?.gain)} />
      <Row label="Absolute gain" {...gain(returns?.absoluteGain)} />
      <Row label="Daily compound gain" {...gain(returns?.daily)} />
      <Row label="Monthly compound gain" {...gain(returns?.monthly)} />
      <Row label="Max drawdown (closed trades)" value={formatPercent(returns?.drawdown?.max ?? null, 2)} missing={missing} />
      <Row label="Net profit" value={stats.count ? formatUsd(stats.net, true) : "—"} tone={toneOf(stats.net)} />
      <Row label="Balance" value={formatIn(account.balance, accountCurrency(account))} />
      <Row label="Equity" value={formatIn(account.equity, accountCurrency(account))} />
      <Row label="Highest balance (derived)" value={highest && `${formatIn(highest.value, accountCurrency(account))} · ${shortDate(highest.date)}`} missing={!highest && "No balance snapshot."} />
      <Row label="Swap and interest" value={formatUsd(stats.swap === null ? null : 0 - stats.swap, true)} missing={stats.swap === null && "Swap is not recorded on every trade."} />
      {isProp(account) ? (
        <>
          <Row label="Initial allocation" value={formatIn(account.size, accountCurrency(account))} />
          <Row label="Payouts received" value={formatUsd(prop.payouts)} />
        </>
      ) : (
        <>
          <Row label="Deposits" value={formatUsd(live.deposits)} />
          <Row label="Withdrawals" value={formatUsd(live.withdrawals)} />
        </>
      )}
      <Row label="Snapshot taken" value={account.observedAt ?? "No snapshot"} />
      <Row label="Data source" value={PERSONAL ? "Saved records. Balance and equity only from a recorded snapshot" : "Synthetic / manual"} />
    </>
  );
}

function Statistics({ data: { analysis, stats, streaks } }: { data: AccountData }) {
  const { returns, pnlDrawdown, recoveryFactor } = analysis;
  const usd = (value: number | null) => (value === null || !stats.count ? "N/A" : formatUsd(value, true));
  return (
    <>
      <Row label="Closed trades" value={stats.count} />
      <Row label="Wins / losses / BE" value={`${stats.wins} / ${stats.losses} / ${stats.breakEven}`} />
      <Row label="Win rate" value={formatPercent(stats.winRate)} />
      <Row label="Profit factor" value={formatRatio(stats.profitFactor)} />
      <Row label="Profit retention" value={formatPercent(stats.profitRetention)} missing={stats.profitRetention === null && (stats.count ? UNAVAILABLE.noWins : UNAVAILABLE.noTrades)} />
      <Row label="Gross profit" value={usd(stats.grossProfit)} tone={toneOf(stats.grossProfit)} />
      <Row label="Gross loss" value={usd(stats.grossLoss)} tone={toneOf(stats.grossLoss)} />
      <Row label="Average win" value={usd(stats.averageWin)} tone={toneOf(stats.averageWin)} />
      <Row label="Average loss" value={usd(stats.averageLoss)} tone={toneOf(stats.averageLoss)} />
      <Row label="Best trade" value={usd(stats.best)} />
      <Row label="Worst trade" value={usd(stats.worst)} />
      <Row label="Expectancy per trade" value={usd(stats.expectancy)} />
      <Row label="Execution costs" value={formatUsd(stats.fees)} />
      <Row label="Planned risk : reward" value={averaged(stats.plannedRr, (v) => `1:${formatNumber(v)}`)} missing={stats.plannedRr.average === null && "No planned ratio entered."} />
      <Row label="Realized R" value={realizedRText(stats)} />
      <Row label="Average duration" value={averaged(stats.duration, formatDuration)} missing={stats.duration.average === null && UNAVAILABLE.times} />
      <Row label="Total lots" value={stats.lots === null ? "" : formatNumber(stats.lots)} missing={stats.lots === null && UNAVAILABLE.lots} />
      <Row label="Current trade streak" value={streakText(streaks.trades, "trade")} />
      <Row label="Current day streak" value={streakText(streaks.days, "day")} />
      <Row label="Longest winning streak" value={plural(streaks.trades.wins.longest?.length ?? 0, "trade")} />
      <Row label="Longest losing streak" value={plural(streaks.trades.losses.longest?.length ?? 0, "trade")} />
      <Row label="Largest P&L fall" value={formatUsd(pnlDrawdown)} missing={pnlDrawdown === null && UNAVAILABLE.noTrades} />
      <Row label="Recovery factor" value={formatRatio(recoveryFactor)} missing={recoveryFactor === null && "No fall from a profit peak in this period."} />
      <Row label="Daily return variability" value={formatPercent(returns?.variability ?? null, 2)} missing={returns?.variability == null && UNAVAILABLE.days} />
      <Row label="Sharpe ratio (daily)" value={formatRatio(returns?.sharpe ?? null)} missing={returns?.sharpe == null && UNAVAILABLE.days} />
    </>
  );
}

function General({ data: { account, firstTrade } }: { data: AccountData }) {
  const { strategies, assignments } = useWorkspace();
  const assigned = (assignments[account.id] ?? []).map((id) => strategies.find((s) => s.id === id)?.name).filter(Boolean);
  const unknown = "Not recorded";
  return (
    <>
      <Row label="Account name" value={account.label} />
      <Row label={isProp(account) ? "Prop firm" : "Broker"} value={account.name} />
      <Row label="Trading login" value={account.login} />
      <Row label="Server" value={account.server} />
      <Row label="Platform" value={account.platform} />
      <Row label="Currency" value={accountCurrency(account)} />
      <Row label="Account type" value={account.stage ? `${account.type} · ${account.stage}` : account.type} />
      {PERSONAL && <Row label="Environment" value={isDemo(account) ? "Demo. Not counted in real portfolio totals" : "Real"} />}
      <Row label="Status" value={<Badge label={account.status} />} />
      <Row label="Leverage" value={unknown} />
      <Row label="Trading since" value={firstTrade ? longDate(firstTrade) : "No closed trades"} />
      <Row label="Added to TradeAxis" value={account.addedAt ? longDate(account.addedAt) : unknown} />
      <Row label="Broker time zone" value={unknown} />
      <Row label="Displayed time zone" value="Asia/Manila" />
      <Row label="Assigned strategies" value={assigned.join(", ") || "None"} />
      <Row label="Connection method" value={PERSONAL ? "Manual. Nothing is synchronized from the broker" : "None. Records are manual or imported"} />
      <Row label="Sync status" value={<Badge label={connectionLabel(account).label} tone="neutral" />} />
    </>
  );
}

export function AccountInformation({ data }: { data: AccountData }) {
  const [tab, setTab] = useState<InfoTab>("information");
  return (
    <Card className="panel page-panel" data-testid="account-information">
      <PanelHead title="Account details" description={DESCRIPTIONS[tab]}>
        <Tabs label="Account details" items={TABS} value={tab} onChange={setTab} />
      </PanelHead>
      <div className="stats-grid">
        {tab === "information" && <Information data={data} />}
        {tab === "statistics" && <Statistics data={data} />}
        {tab === "general" && <General data={data} />}
      </div>
    </Card>
  );
}
