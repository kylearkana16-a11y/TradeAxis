"use client";

import { Card } from "@/components/ui/card";
import { Glyph } from "@/components/ui/glyph";
import { useState } from "react";
import { PeriodSelect } from "@/components/common/filters";
import { Notice, PageHeader } from "@/components/common/primitives";
import { Button } from "@/components/ui/button";
import type { Strategy } from "@/lib/domain/types";
import { isAssigned, taggedTrades } from "@/lib/finance/attribution";
import { inPeriod } from "@/lib/finance/scope";
import { tradeStats } from "@/lib/finance/trading";
import { formatPercent, formatUsd, toneOf } from "@/lib/format";
import { useNavigate } from "@/state/navigation";
import { useUi } from "@/state/ui-store";
import { useOpen } from "@/state/use-open";
import { useWorkspace } from "@/state/workspace-store";
import { StrategyForm } from "./strategy-form";
import { StrategyFooter, StrategyIcon } from "./strategy-parts";

export function StrategyListView() {
  const navigate = useNavigate();
  const { strategies } = useWorkspace();
  /** The strategy being edited, "new" while creating, or null. */
  const [form, setForm] = useState<Strategy | "new" | null>(null);

  return (
    <>
      <PageHeader
        title="Strategies"
        description="Create playbooks, assign trading accounts and track historical results."
        actions={
          <Button variant="primary" onClick={() => setForm("new")}>
            <Glyph char="+" /> Create strategy
          </Button>
        }
      />
      {form && (
        <StrategyForm
          key={form === "new" ? form : form.id}
          strategy={form === "new" ? undefined : form}
          // Not `open.strategy`, which clears the notice the form has just left for that page.
          onSaved={(id) => navigate?.(`/strategies/${id}`)}
          onCancel={() => setForm(null)}
        />
      )}
      <div className="strategy-section">
        <h2>Your strategies</h2>
        <PeriodSelect label="Strategy list reporting period" />
      </div>
      <div className="strategy-list">
        {strategies.map((s) => (
          <StrategyRow key={s.id} strategy={s} onEdit={() => setForm(s)} />
        ))}
      </div>
      <Notice className="page-panel">
        <b>Attribution:</b> Only trades explicitly tagged to a strategy count toward its P&L. Account assignments are plans, not automatic
        trade classifications.
      </Notice>
      <StrategyFooter />
    </>
  );
}

function StrategyRow({ strategy, onEdit }: { strategy: Strategy; onEdit: () => void }) {
  const { period } = useUi("period");
  const { accounts, trades, assignments } = useWorkspace();
  const open = useOpen();
  const { id, name, instruments } = strategy;
  const stats = tradeStats(inPeriod(taggedTrades(trades, id), period));
  return (
    <Card className="panel strategy-list-row">
      <StrategyIcon name={name} />
      <div>
        <h2>{name}</h2>
        <p>{instruments || "Instruments not set"}</p>
        <p>{`${accounts.filter((a) => isAssigned(assignments, id, a.id)).length} assigned accounts`}</p>
      </div>
      <div className="strategy-mini-metric">
        <span>Net realized P&L</span>
        <strong className={toneOf(stats.net)}>{stats.count ? formatUsd(stats.net, true) : "—"}</strong>
      </div>
      <div className="strategy-mini-metric">
        <span>Win rate</span>
        <strong>{formatPercent(stats.winRate)}</strong>
      </div>
      <div className="strategy-mini-metric strategy-row-trades">
        <span>Closed trades</span>
        <strong>{stats.count}</strong>
      </div>
      <div className="strat-actions">
        <Button size="small" aria-label={`Edit ${name}`} onClick={onEdit}>
          Edit
        </Button>
        <Button size="small" variant="primary" aria-label={`Overview of ${name}`} onClick={() => open.strategy(id)} {...open.intent.strategy(id)}>
          Overview <Glyph char="›" />
        </Button>
      </div>
    </Card>
  );
}
