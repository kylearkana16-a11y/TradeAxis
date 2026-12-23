"use client";

import { useState, type FormEvent } from "react";
import { StatLine } from "@/components/common/primitives";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, TextField } from "@/components/ui/field";
import { NativeSelect } from "@/components/ui/native-select";
import type { Trade } from "@/lib/domain/types";
import { formatPlannedRr, parseRatio, parseTradeRisk, ratioOf, realizedR, RR_PRESETS } from "@/lib/finance/r-multiple";
import { REALIZED_R_MISSING } from "@/lib/finance/trading";
import { formatR, formatUsd, toneOf } from "@/lib/format";
import { PERSONAL } from "@/lib/mode";
import { saveRisk } from "@/state/trading-saves";
import { saveTradeRisk } from "@/state/workspace-store";
import type { SaveNotes } from "./trade-detail-view";

const CUSTOM = "custom";
const PRESETS = [...RR_PRESETS.map((rr) => ({ value: String(rr), label: `1:${rr}` })), { value: CUSTOM, label: "Custom" }];

const amountText = (value: number | null | undefined) => (value ? value.toFixed(2) : "");
const draftOf = (trade: Trade) => ({
  plannedRr: trade.plannedRr ? formatPlannedRr(trade.plannedRr) : "",
  plannedRisk: amountText(trade.plannedRisk),
  plannedReward: amountText(trade.plannedReward),
  initialRisk: amountText(trade.initialRisk),
  net: trade.net.toFixed(2),
});
type Draft = ReturnType<typeof draftOf>;

/** Typed amount above zero; null while it is empty or incomplete. */
const typedAmount = (text: string) => (/^\d+(\.\d{1,2})?$/.test(text.trim()) && Number(text) > 0 ? Number(text) : null);

/** Keeps the ratio and the planned amounts in step: a new reward sets the ratio, a new risk or ratio sets the reward. */
function withPlan(draft: Draft, changed: keyof Draft): Draft {
  const [risk, reward, ratio] = [typedAmount(draft.plannedRisk), typedAmount(draft.plannedReward), parseRatio(draft.plannedRr)];
  if (risk === null) return draft;
  if (changed === "plannedReward" && reward !== null) return { ...draft, plannedRr: formatPlannedRr(ratioOf(risk, reward)) };
  if ((changed === "plannedRisk" || changed === "plannedRr") && ratio !== null) return { ...draft, plannedReward: (risk * ratio).toFixed(2) };
  return draft;
}

/** Plan, initial risk and actual result of one trade. Realized R comes only from the saved initial risk and the actual net P&L. */
export function TradeRiskForm({ trade, saveNotes }: { trade: Trade; saveNotes: SaveNotes }) {
  const [message, setMessage] = useState({ error: false, text: "" });
  const [edits, setEdits] = useState<Draft | null>(null);
  const draft = edits ?? draftOf(trade);
  const r = realizedR(trade);
  const recorded = trade.recordedNet ?? trade.net;
  const ratio = parseRatio(draft.plannedRr);
  const preset = PRESETS.find((p) => p.value === String(ratio))?.value ?? CUSTOM;
  const change = (key: keyof Draft, value: string) => setEdits(withPlan({ ...draft, [key]: value }, key));
  const field = (key: keyof Draft) => ({ value: draft[key], onChange: (e: { target: { value: string } }) => change(key, e.target.value) });

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const result = parseTradeRisk(draft, recorded);
    if ("error" in result) return setMessage({ error: true, text: result.error });
    const notesStored = await saveNotes();
    if (PERSONAL) {
      // The server validates the same text again and stores it exactly; the page shows its saved version.
      const saved = await saveRisk(trade.id, draft);
      if (!saved.ok) return setMessage({ error: true, text: saved.error });
      setEdits(null);
      return setMessage({ error: notesStored !== true, text: notesStored === true ? "Trade risk saved." : `Trade risk saved. ${notesStored}` });
    }
    const stored = saveTradeRisk(trade.id, result.risk);
    setEdits(null);
    setMessage({
      error: false,
      text: notesStored === true && stored ? "Trade risk saved." : "Saved for this session only; browser storage is unavailable or full.",
    });
  };

  return (
    <Card className="panel info-card">
      <h2>Risk & realized R</h2>
      <form onSubmit={submit} autoComplete="off" noValidate>
        <div className="mt-3 grid grid-cols-2 items-start gap-3">
          <Field label="Quick ratio" htmlFor="tradeRrPreset">
            <NativeSelect
              id="tradeRrPreset"
              value={preset}
              options={PRESETS}
              onValueChange={(v) => change("plannedRr", v === CUSTOM ? "" : `1:${v}`)}
            />
          </Field>
          <TextField id="tradePlannedRr" label="Planned risk : reward" placeholder="1:2.35" {...field("plannedRr")} />
          <TextField id="tradePlannedRisk" label="Planned risk (USD)" inputMode="decimal" placeholder="100.00" {...field("plannedRisk")} />
          <TextField id="tradePlannedReward" label="Planned reward (USD)" inputMode="decimal" placeholder="200.00" {...field("plannedReward")} />
          <TextField id="tradeInitialRisk" label="Initial risk (USD)" inputMode="decimal" placeholder="100.00" {...field("initialRisk")} />
          <TextField
            id="tradeNet"
            label="Net realized P&L (USD)"
            help={trade.recordedNet === undefined ? "After costs." : `Corrected. Recorded: ${formatUsd(recorded, true)}`}
            {...field("net")}
          />
        </div>
        <div className="mt-2">
          <StatLine label="Planned RR" value={formatPlannedRr(trade.plannedRr)} />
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
