"use client";

import { Checkbox, Input } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { PageFilters } from "@/components/common/filters";
import { TradingMetrics } from "@/components/common/metrics";
import { Badge, PageFooter, PageHeader, PanelHead, SectionTitle } from "@/components/common/primitives";
import { TradeTable } from "@/components/common/trade-table";
import { accountsInScope, forAccounts, inPeriod } from "@/lib/finance/scope";
import { tradeStats } from "@/lib/finance/trading";
import { isReviewed, searchTrades } from "@/lib/journal";
import { setUi, useUi } from "@/state/ui-store";
import { useWorkspace } from "@/state/workspace-store";

export function JournalView() {
  const { period, accountFilter, journalQuery, journalHasImages } = useUi();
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
      <Card className="panel">
        <PanelHead title="Trade history" description="Select a trade to add screenshots and notes.">
          <div className="journal-filter flex-nowrap">
            <Input
              aria-label="Search trades"
              placeholder="Search symbol / ID"
              value={journalQuery}
              onChange={(e) => setUi({ journalQuery: e.target.value })}
            />
            <label className="switch whitespace-nowrap">
              <Checkbox checked={journalHasImages} onChange={(e) => setUi({ journalHasImages: e.target.checked })} />
              Has images
            </label>
          </div>
        </PanelHead>
        <TradeTable trades={searchTrades(trades, { query: journalQuery, withImages: journalHasImages }, workspace)} />
      </Card>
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
