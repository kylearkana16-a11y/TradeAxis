"use client";

import { useState, type FormEvent } from "react";
import { StatLine } from "@/components/common/primitives";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { formText, TextField } from "@/components/ui/field";
import type { Trade } from "@/lib/domain/types";
import { formatPlannedRr, parseTradeRisk, realizedR } from "@/lib/finance/r-multiple";
import { REALIZED_R_MISSING } from "@/lib/finance/trading";
import { formatR, toneOf } from "@/lib/format";
import { saveTradeRisk } from "@/state/workspace-store";

/** Planned ratio and initial risk of one trade. Realized R comes only from the saved initial risk. */
export function TradeRiskForm({ trade, saveNotes }: { trade: Trade; saveNotes: () => boolean }) {
  const [message, setMessage] = useState({ error: false, text: "" });
  const r = realizedR(trade);

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const result = parseTradeRisk({ initialRisk: formText(form, "tradeInitialRisk"), plannedRr: formText(form, "tradePlannedRr") });
    if ("error" in result) return setMessage({ error: true, text: result.error });
    const notesStored = saveNotes();
    const stored = saveTradeRisk(trade.id, result.risk);
    setMessage({
      error: false,
      text: notesStored && stored ? "Trade risk saved." : "Saved for this session only; browser storage is unavailable or full.",
    });
  };

  return (
    <Card className="panel info-card">
      <h2>Risk & realized R</h2>
      <form onSubmit={submit} autoComplete="off" noValidate>
        {/* The keys reload the fields once saved values arrive from browser storage. */}
        <div className="mt-3 grid grid-cols-2 items-start gap-3">
          <TextField
            key={`rr-${trade.plannedRr}`}
            id="tradePlannedRr"
            label="Planned risk : reward"
            placeholder="1:2"
            defaultValue={trade.plannedRr ? formatPlannedRr(trade.plannedRr) : ""}
          />
          <TextField
            key={`risk-${trade.initialRisk}`}
            id="tradeInitialRisk"
            label="Initial risk (USD)"
            inputMode="decimal"
            placeholder="100.00"
            defaultValue={trade.initialRisk ? trade.initialRisk.toFixed(2) : ""}
          />
        </div>
        <div className="mt-2">
          <StatLine label="Realized R" value={r === null ? REALIZED_R_MISSING : formatR(r)} tone={toneOf(r)} />
        </div>
        <div className="mt-3 flex items-center justify-between gap-3">
          <span role={message.error ? "alert" : "status"} className={message.error ? "text-xs text-negative" : "text-xs text-muted-foreground"}>
            {message.text}
          </span>
          <Button variant="primary" size="small" type="submit" className="ml-auto">
            Save risk
          </Button>
        </div>
      </form>
    </Card>
  );
}
