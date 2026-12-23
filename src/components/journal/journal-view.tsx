"use client";

import { Card } from "@/components/ui/card";
import { EnvironmentSelect, PageFilters } from "@/components/common/filters";
import { TradingMetrics } from "@/components/common/metrics";
import { Badge, PageFooter, PageHeader, SectionTitle, StatLine } from "@/components/common/primitives";
import { TradeExplorer } from "@/components/common/trade-explorer";
import { SimulatedNotice } from "@/components/common/simulated-notice";
import { connectionLabel, isDemo } from "@/lib/accounts/environment";
import { manilaTime } from "@/lib/dates";
import { accountsInScope, forAccounts, inPeriod, mixesEnvironments } from "@/lib/finance/scope";
import { tradeStats } from "@/lib/finance/trading";
import { isReviewed } from "@/lib/journal";
import { PERSONAL } from "@/lib/mode";
import { useUi } from "@/state/ui-store";
import { useWorkspace } from "@/state/workspace-store";
import type { Account } from "@/lib/domain/types";

export function JournalView() {
  const { period, accountFilter, environment } = useUi("period", "accountFilter", "environment");
  const workspace = useWorkspace();
  const { accounts, journal } = workspace;
  // Real accounts by default; a demo account chosen alone shows its own trades.
  const shown = accountsInScope(accounts, accountFilter, environment);
  const trades = forAccounts(inPeriod(workspace.trades, period), shown);
  // P2G-R: a trade whose day has no rate stays listed in its own currency, so its journal stays reachable; it is not in the totals.
  const listed = [...trades, ...forAccounts(inPeriod(workspace.unconvertedTrades, period), shown)];
  const reviewed = trades.filter((t) => isReviewed(journal[t.id])).length;
  const images = trades.reduce((total, t) => total + (journal[t.id]?.images.length ?? 0), 0);

  return (
    <>
      <PageHeader
        title="Trade journal"
        description="Review trade executions, write your lessons and attach chart evidence."
        actions={
          <PageFilters trades={trades} fileName={PERSONAL ? "tradeaxis-trades.csv" : undefined}>
            <EnvironmentSelect label="Journal environment" />
          </PageFilters>
        }
      />
      <SimulatedNotice simulated={shown.some(isDemo)} mixed={mixesEnvironments(shown)} />
      <TradingMetrics stats={tradeStats(trades)} dashWhenEmpty={false} />
      <SectionTitle title="Trade review">
        <small>{`${reviewed} reviewed · ${images} images`}</small>
      </SectionTitle>
      <TradeExplorer
        id="journal"
        title="Trade history"
        description="Select a trade to edit its journal."
        trades={listed}
        emptyText={PERSONAL && !workspace.trades.length ? NO_TRADES : undefined}
      />
      {PERSONAL && <SyncStatus accounts={shown} />}
      <PageFooter>
        {PERSONAL
          ? "TradeAxis · Trades come from broker synchronization or supported broker CSV imports. Journal annotations remain editable."
          : "TradeAxis · Synthetic trade data and local-only journal attachments."}
      </PageFooter>
    </>
  );
}

const NO_TRADES = "No trades available. Connect your trading platform to synchronize your trading history.";

/**
 * Where trades come from (P2F-R): broker synchronization or supported CSV imports, never manual entry. Until MT5 synchronization (P2J)
 * exists no account is connected, and no connection action is offered. Connected is shown only after a successful synchronization.
 */
function SyncStatus({ accounts }: { accounts: readonly Account[] }) {
  const synced = accounts.some((a) => connectionLabel(a).synced);
  return (
    <Card className="panel info-card page-panel">
      <h2>Trading platform synchronization</h2>
      <p>
        {synced
          ? "Trades are synchronized read-only from your trading platform."
          : "Automatic synchronization is not available yet. Trades will come from MT5 synchronization or supported MT5 CSV imports."}
      </p>
      {accounts.length ? (
        accounts.map((a) => {
          const { label } = connectionLabel(a);
          const last = a.connection?.lastSuccessAt;
          return <StatLine key={a.id} label={a.label} value={last ? `${label} · last sync ${manilaTime(last)}` : label} />;
        })
      ) : (
        <Badge label="No trading account" tone="neutral" />
      )}
    </Card>
  );
}
