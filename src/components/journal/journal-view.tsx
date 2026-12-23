"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Glyph } from "@/components/ui/glyph";
import { EnvironmentSelect, PageFilters } from "@/components/common/filters";
import { TradingMetrics } from "@/components/common/metrics";
import { Badge, PageFooter, PageHeader, SectionTitle } from "@/components/common/primitives";
import { TradeExplorer } from "@/components/common/trade-explorer";
import { SimulatedNotice } from "@/components/common/simulated-notice";
import { isDemo } from "@/lib/accounts/environment";
import { accountsInScope, forAccounts, inPeriod, mixesEnvironments } from "@/lib/finance/scope";
import { tradeStats } from "@/lib/finance/trading";
import { isReviewed } from "@/lib/journal";
import { PERSONAL } from "@/lib/mode";
import { useOpen } from "@/state/use-open";
import { ManualTradeForm } from "./manual-trade-form";
import { useUi } from "@/state/ui-store";
import { useWorkspace } from "@/state/workspace-store";

export function JournalView() {
  const { period, accountFilter, environment } = useUi("period", "accountFilter", "environment");
  const workspace = useWorkspace();
  const open = useOpen();
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState("");
  const { accounts, journal } = workspace;
  // Real accounts by default; a demo account chosen alone shows its own trades.
  const shown = accountsInScope(accounts, accountFilter, environment);
  const trades = forAccounts(inPeriod(workspace.trades, period), shown);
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
            {PERSONAL && !adding && (
              <Button variant="primary" onClick={() => setAdding(true)}>
                <Glyph char="+" /> Add trade
              </Button>
            )}
          </PageFilters>
        }
      />
      {adding && (
        <ManualTradeForm
          onSaved={(text, id) => {
            setAdding(false);
            setNotice(text);
            open.trade(id);
          }}
          onCancel={() => setAdding(false)}
        />
      )}
      {notice && (
        <div className="profile-status" role="status">
          {notice}
        </div>
      )}
      <SimulatedNotice simulated={shown.some(isDemo)} mixed={mixesEnvironments(shown)} />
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
      <PageFooter>
        {PERSONAL ? "TradeAxis · Saved trades and journal notes. Screenshots are not stored yet." : "TradeAxis · Synthetic trade data and local-only journal attachments."}
      </PageFooter>
    </>
  );
}
