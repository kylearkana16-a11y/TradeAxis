"use client";

import { Card } from "@/components/ui/card";
import { Glyph } from "@/components/ui/glyph";
import { useState } from "react";
import { EnvironmentSelect, PeriodSelect } from "@/components/common/filters";
import { Notice, PageHeader } from "@/components/common/primitives";
import { Button } from "@/components/ui/button";
import type { Strategy } from "@/lib/domain/types";
import { isAssigned, taggedTrades } from "@/lib/finance/attribution";
import { SimulatedNotice } from "@/components/common/simulated-notice";
import { isDemo } from "@/lib/accounts/environment";
import { accountsInScope, forAccounts, inPeriod, mixesEnvironments } from "@/lib/finance/scope";
import { tradeStats } from "@/lib/finance/trading";
import { formatPercent, formatUsd, toneOf } from "@/lib/format";
import { PERSONAL } from "@/lib/mode";
import { useNavigate } from "@/state/navigation";
import { archiveStrategy } from "@/state/trading-saves";
import { useUi } from "@/state/ui-store";
import { useOpen } from "@/state/use-open";
import { useWorkspace } from "@/state/workspace-store";
import { StrategyForm } from "./strategy-form";
import { StrategyFooter, StrategyIcon } from "./strategy-parts";

export function StrategyListView() {
  const navigate = useNavigate();
  const { strategies, accounts } = useWorkspace();
  const { environment } = useUi("environment");
  const shown = accountsInScope(accounts, "all", environment);
  /** The strategy being edited, "new" while creating, or null. */
  const [form, setForm] = useState<Strategy | "new" | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [status, setStatus] = useState("");
  const archived = strategies.filter((s) => s.archivedAt).length;
  const listed = strategies.filter((s) => Boolean(s.archivedAt) === showArchived);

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
        <h2>{showArchived ? "Archived strategies" : "Your strategies"}</h2>
        {PERSONAL ? (
          <div className="filters">
            {(archived > 0 || showArchived) && (
              <Button size="small" onClick={() => setShowArchived(!showArchived)}>
                {showArchived ? "Active strategies" : `Archived (${archived})`}
              </Button>
            )}
            <EnvironmentSelect label="Strategy list environment" />
            <PeriodSelect label="Strategy list reporting period" />
          </div>
        ) : (
          <PeriodSelect label="Strategy list reporting period" />
        )}
      </div>
      <SimulatedNotice simulated={shown.some(isDemo)} mixed={mixesEnvironments(shown)} />
      {status && (
        <div className="profile-status" role="status">
          {status}
        </div>
      )}
      <div className="strategy-list">
        {listed.map((s) => (
          <StrategyRow key={s.id} strategy={s} onEdit={() => setForm(s)} onStatus={setStatus} />
        ))}
        {PERSONAL && !listed.length && <p className="muted">{showArchived ? "No archived strategies." : "No strategies yet. Create your first playbook."}</p>}
      </div>
      <Notice className="page-panel">
        <b>Attribution:</b> Only trades explicitly tagged to a strategy count toward its P&L. Account assignments are plans, not automatic
        trade classifications.
      </Notice>
      <StrategyFooter />
    </>
  );
}

function StrategyRow({ strategy, onEdit, onStatus }: { strategy: Strategy; onEdit: () => void; onStatus: (text: string) => void }) {
  const { period, environment } = useUi("period", "environment");
  const { accounts, trades, assignments } = useWorkspace();
  const open = useOpen();
  const [working, setWorking] = useState(false);
  const { id, name, instruments } = strategy;
  // Real accounts by default, as on every trading page.
  const stats = tradeStats(inPeriod(forAccounts(taggedTrades(trades, id), accountsInScope(accounts, "all", environment)), period));
  async function toggleArchive() {
    setWorking(true);
    const result = await archiveStrategy(id, !strategy.archivedAt);
    setWorking(false);
    onStatus(result.ok ? `${name} ${strategy.archivedAt ? "restored" : "archived"}. Its tagged trades and figures are unchanged.` : result.error);
  }
  return (
    <Card className="panel strategy-list-row">
      <StrategyIcon name={name} />
      <div>
        <h2>{strategy.archivedAt ? `${name} (archived)` : name}</h2>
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
        {PERSONAL && (
          <Button size="small" aria-label={`${strategy.archivedAt ? "Restore" : "Archive"} ${name}`} onClick={toggleArchive} disabled={working}>
            {strategy.archivedAt ? "Restore" : "Archive"}
          </Button>
        )}
        <Button size="small" variant="primary" aria-label={`Overview of ${name}`} onClick={() => open.strategy(id)} {...open.intent.strategy(id)}>
          Overview <Glyph char="›" />
        </Button>
      </div>
    </Card>
  );
}
