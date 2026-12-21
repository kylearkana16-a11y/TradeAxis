"use client";

import { Card } from "@/components/ui/card";
import { PageFilters } from "@/components/common/filters";
import { TradingMetrics } from "@/components/common/metrics";
import { Badge, PageFooter, PageHeader, SectionTitle } from "@/components/common/primitives";
import { TradeExplorer } from "@/components/common/trade-explorer";
import { accountsInScope, forAccounts, inPeriod } from "@/lib/finance/scope";
import { tradeStats } from "@/lib/finance/trading";
import { isReviewed } from "@/lib/journal";
import { useUi } from "@/state/ui-store";
import { useWorkspace } from "@/state/workspace-store";

export function JournalView() {
  const { period, accountFilter } = useUi("period", "accountFilter");
  const workspace = useWorkspace();
  const { accounts, journal } = workspace;
  const trades = forAccounts(inPeriod(workspace.trades, period), accountsInScope(accounts, accountFilter));
  const reviewed = trades.filter((t) => isReviewed(journal[t.id])).length;
  const images = trades.reduce((total, t) => total + (journal[t.id]?.images.length ?? 0), 0);

  return (
    <>
      <PageHeader
        title="Trade journal"
        description="Review trade executions, write your lessons and attach chart evidence."
        actions={<PageFilters trades={trades} />}
      />
      <TradingMetrics stats={tradeStats(trades)} dashWhenEmpty={false} />
      <SectionTitle title="Trade review">
        <small>{`${reviewed} reviewed · ${images} images`}</small>
      </SectionTitle>
      <TradeExplorer id="journal" title="Trade history" description="Select a trade to add screenshots and notes." trades={trades} />
      <Card className="panel info-card page-panel">
        <h2>Automatic screenshot capture</h2>
        <p>
          Planned MT5 chart capture on entry and exit, linked by execution identity. Requires a verified read-only terminal-side integration
          that is permitted by the broker or prop firm. Manual uploads remain available.
        </p>
        <Badge label="Not connected" tone="neutral" />
      </Card>
      <PageFooter>TradeAxis · Synthetic trade data and local-only journal attachments.</PageFooter>
    </>
  );
}
