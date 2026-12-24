"use client";

import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, TextField } from "@/components/ui/field";
import { NativeSelect } from "@/components/ui/native-select";
import type { Trade } from "@/lib/domain/types";
import { formatPlannedRr, parseRatio, ratioOf, RR_PRESETS } from "@/lib/finance/r-multiple";
import { signedCents } from "@/lib/trades/manual-trade";
import { formatIn } from "@/lib/format";
import { PERSONAL } from "@/lib/mode";
import { correctNet } from "@/state/trading-saves";
import { saveTradeRisk } from "@/state/workspace-store";

const CUSTOM = "custom";
const PRESETS = [...RR_PRESETS.map((rr) => ({ value: String(rr), label: `1:${rr}` })), { value: CUSTOM, label: "Custom" }];

export interface RiskDraft {
  initialRisk: string;
  plannedRr: string;
  plannedRisk: string;
  plannedReward: string;
}

const amountText = (value: number | null | undefined) => (value ? value.toFixed(2) : "");
/** The owner's own annotation; for a trade whose risk MT5 recorded (P2J), never the broker value. */
export const riskDraftOf = (trade: Trade): RiskDraft => {
  const own = trade.annotation ?? trade;
  return {
    plannedRr: own.plannedRr ? formatPlannedRr(own.plannedRr) : "",
    plannedRisk: amountText(own.plannedRisk),
    plannedReward: amountText(own.plannedReward),
    initialRisk: amountText(own.initialRisk),
  };
};

/** Typed amount above zero; null while it is empty or incomplete. */
const typedAmount = (text: string) => (/^\d+(\.\d{1,2})?$/.test(text.trim()) && Number(text) > 0 ? Number(text) : null);

/** Keeps the ratio and the planned amounts in step: a new reward sets the ratio, a new risk or ratio sets the reward. */
function withPlan(draft: RiskDraft, changed: keyof RiskDraft): RiskDraft {
  const [risk, reward, ratio] = [typedAmount(draft.plannedRisk), typedAmount(draft.plannedReward), parseRatio(draft.plannedRr)];
  if (risk === null) return draft;
  if (changed === "plannedReward" && reward !== null) return { ...draft, plannedRr: formatPlannedRr(ratioOf(risk, reward)) };
  if ((changed === "plannedRisk" || changed === "plannedRr") && ratio !== null) return { ...draft, plannedReward: (risk * ratio).toFixed(2) };
  return draft;
}

/**
 * Risk annotations inside the Edit Journal form. They supplement a trade whose original monetary risk is unavailable; realized R comes
 * only from the saved initial risk and the actual net P&L, never from the result alone. Amounts are in the account's currency (P2G-R).
 */
export function RiskAnnotationFields({ draft, onChange, disabled, currency = "USD", mt5Risk = null }: { draft: RiskDraft; onChange: (next: RiskDraft) => void; disabled?: boolean; currency?: string; mt5Risk?: number | null }) {
  const ratio = parseRatio(draft.plannedRr);
  const preset = PRESETS.find((p) => p.value === String(ratio))?.value ?? CUSTOM;
  const change = (key: keyof RiskDraft, value: string) => onChange(withPlan({ ...draft, [key]: value }, key));
  const field = (key: keyof RiskDraft) => ({ value: draft[key], disabled, onChange: (e: { target: { value: string } }) => change(key, e.target.value) });
  return (
    <div className="mt-3 grid grid-cols-2 items-start gap-3">
      <TextField
        id="tradeInitialRisk"
        label={`Initial risk (${currency})`}
        inputMode="decimal"
        placeholder="Not recorded"
        help={mt5Risk ? `MT5 recorded ${formatIn(mt5Risk, currency)} at entry, which counts. This annotation is kept separately.` : "Original monetary risk. Enter it only when the source did not record it."}
        {...field("initialRisk")}
      />
      <Field label="Quick ratio" htmlFor="tradeRrPreset">
        <NativeSelect id="tradeRrPreset" value={preset} options={PRESETS} disabled={disabled} onValueChange={(v) => change("plannedRr", v === CUSTOM ? "" : `1:${v}`)} />
      </Field>
      <TextField id="tradePlannedRr" label="Planned risk : reward" placeholder="1:2.35" {...field("plannedRr")} />
      <TextField id="tradePlannedRisk" label={`Planned risk (${currency})`} inputMode="decimal" placeholder="100.00" {...field("plannedRisk")} />
      <TextField id="tradePlannedReward" label={`Planned reward (${currency})`} inputMode="decimal" placeholder="200.00" {...field("plannedReward")} />
    </div>
  );
}

/**
 * The audited net correction of an imported, synchronized or synthetic trade. The recorded broker value stays visible; the correction
 * is its own save, never part of Save Journal. A manual record is corrected with Correct trade.
 */
export function NetCorrectionForm({ trade }: { trade: Trade }) {
  const currency = trade.currency ?? "USD";
  const recorded = trade.recordedNet ?? trade.net;
  const [net, setNet] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState({ error: false, text: "" });
  const value = net ?? trade.net.toFixed(2);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (saving) return;
    const cents = signedCents(value.replace("\u2212", "-"));
    if (cents === undefined) return setMessage({ error: true, text: `Net realized P&L must be a ${currency} amount with two decimals maximum, e.g. -83.33.` });
    setSaving(true);
    if (PERSONAL) {
      const result = await correctNet(trade.id, value);
      setSaving(false);
      if (!result.ok) return setMessage({ error: true, text: result.error });
    } else {
      const amount = cents / 100;
      const stored = saveTradeRisk(trade.id, {
        initialRisk: trade.initialRisk ?? null,
        plannedRr: trade.plannedRr ?? null,
        plannedRisk: trade.plannedRisk,
        plannedReward: trade.plannedReward,
        ...(amount !== recorded && { net: amount }),
      });
      setSaving(false);
      if (!stored) return setMessage({ error: true, text: "Saved for this session only; browser storage is unavailable or full." });
    }
    setNet(null);
    setMessage({ error: false, text: "Net result correction saved." });
  }

  return (
    <Card className="panel info-card page-panel">
      <h2>Correct net result</h2>
      <form onSubmit={submit} autoComplete="off" noValidate>
        <TextField
          id="tradeNet"
          label={`Net realized P&L (${currency})`}
          help={trade.recordedNet === undefined ? "After costs. A separate, audited correction." : `Corrected. Recorded: ${formatIn(recorded, currency, true)}`}
          value={value}
          disabled={saving}
          onChange={(e) => setNet(e.target.value)}
        />
        <div className="mt-3 flex items-center justify-between gap-3">
          <span role={message.error ? "alert" : "status"} className={message.error ? "text-xs text-negative" : "text-xs text-muted-foreground"}>
            {message.text}
          </span>
          <Button variant="primary" size="small" type="submit" className="ml-auto" disabled={saving}>
            {saving ? "Saving…" : "Save correction"}
          </Button>
        </div>
      </form>
    </Card>
  );
}
