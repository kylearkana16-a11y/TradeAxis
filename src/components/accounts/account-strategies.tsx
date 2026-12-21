"use client";

import { Glyph } from "@/components/ui/glyph";
import { Card } from "@/components/ui/card";
import { useState, type FormEvent } from "react";
import { DataTable, type Column } from "@/components/common/data-table";
import { Button } from "@/components/ui/button";
import type { Strategy } from "@/lib/domain/types";
import type { AccountData } from "@/lib/finance/account";
import { hasHistory, taggedTrades } from "@/lib/finance/attribution";
import { tradeStats } from "@/lib/finance/trading";
import { formatPercent, formatUsd, toneOf } from "@/lib/format";
import { useOpen } from "@/state/use-open";
import { assignStrategies, useWorkspace } from "@/state/workspace-store";
import { checkedStrategies, StrategyChecks } from "./strategy-checks";

/** Planned strategies for the account, with results only from trades explicitly tagged to each one. */
export function AccountStrategies({ data }: { data: AccountData }) {
  const { strategies, assignments } = useWorkspace();
  const open = useOpen();
  const [editing, setEditing] = useState(false);
  const [sessionOnly, setSessionOnly] = useState(false);
  const { id } = data.account;
  const planned = assignments[id] ?? [];
  const assigned = planned.map((sid) => strategies.find((s) => s.id === sid)).filter((s) => s !== undefined);
  const historical = strategies.filter((s) => !planned.includes(s.id) && hasHistory(data.allTrades, s.id, id));
  const stats = (s: Strategy) => tradeStats(taggedTrades(data.trades, s.id));
  const show = (s: Strategy) => open.strategy(s.id, id);

  const save = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setSessionOnly(!assignStrategies(id, checkedStrategies(new FormData(e.currentTarget))));
    setEditing(false);
  };

  const columns: Column<Strategy>[] = [
    { header: "Strategy", cell: (s) => s.name },
    { header: "Trades", cell: (s) => stats(s).count },
    { header: "Win rate", cell: (s) => formatPercent(stats(s).winRate) },
    {
      header: "Net P&L",
      numeric: true,
      tone: (s) => toneOf(stats(s).net),
      cell: (s) => (stats(s).count ? formatUsd(stats(s).net, true) : "—"),
    },
  ];

  return (
    <Card className="panel info-card page-panel">
      <div className="small-section-title">
        <h2>Assigned strategies</h2>
        <Button size="small" aria-expanded={editing} onClick={() => setEditing(!editing)}>
          Edit assignments
        </Button>
      </div>
      <div className="strategy-assigned-row">
        {assigned.map((s) => (
          <Button key={s.id} size="small" onClick={() => show(s)} {...open.intent.strategy(s.id, id)}>
            {s.name} <Glyph char="›" />
          </Button>
        ))}
        {!assigned.length && <span className="muted">No planned strategy assigned.</span>}
      </div>
      {historical.length > 0 && (
        <div className="strategy-assigned-row">
          <span className="muted">Historical:</span>
          {historical.map((s) => (
            <Button key={s.id} size="small" variant="ghost" onClick={() => show(s)} {...open.intent.strategy(s.id, id)}>
              {s.name}
            </Button>
          ))}
        </div>
      )}
      {editing && (
        <form onSubmit={save}>
          <StrategyChecks strategies={strategies} assigned={planned} />
          <Button type="submit" variant="primary" size="small" style={{ marginTop: 12 }}>
            Save assignments
          </Button>
        </form>
      )}
      {sessionOnly && (
        <div className="profile-status" role="status">
          Browser storage unavailable; saved for this session only.
        </div>
      )}
      <div style={{ marginTop: 12 }}>
        <DataTable
          columns={columns}
          rows={[...assigned, ...historical]}
          rowKey={(s) => s.id}
          rowLabel={(s) => `Open ${s.name}`}
          empty="No strategies to show."
          onOpen={show}
          intent={(s) => open.intent.strategy(s.id, id)}
        />
      </div>
    </Card>
  );
}
