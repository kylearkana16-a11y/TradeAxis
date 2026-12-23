"use client";

import { useState, type FormEvent } from "react";
import { accountLabel } from "@/components/common/filters";
import { ConfirmPhraseForm } from "@/components/common/confirm-phrase-form";
import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, TextField } from "@/components/ui/field";
import { NativeSelect } from "@/components/ui/native-select";
import { isActive, type Trade } from "@/lib/domain/types";
import { realizedR } from "@/lib/finance/r-multiple";
import { formatR, formatIn } from "@/lib/format";
import { manualTradeDraft, parseManualTrade, removalPhrase, type ManualTradeInput } from "@/lib/trades/manual-trade";
import { useNavigate } from "@/state/navigation";
import { correctTrade, removeSavedTrade } from "@/state/trading-saves";
import { useWorkspace } from "@/state/workspace-store";

/**
 * The audited correction of a historical manual trade (personal mode). TradeAxis no longer creates trades by hand (P2F-R); records
 * saved before that keep this correction. It changes the existing row only: the id, journal and strategy stay. The server validates
 * the same text again and stores exact decimals. Values left empty stay unknown; no broker identifier is ever invented.
 */
export function TradeCorrectionForm({ trade, onSaved, onCancel }: { trade: Trade; onSaved: (message: string) => void; onCancel: () => void }) {
  const { accounts } = useWorkspace();
  const choices = accounts.filter((a) => isActive(a) || a.id === trade.account);
  const [draft, setDraft] = useState<ManualTradeInput>(() => manualTradeDraft(trade));
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const set = (key: keyof ManualTradeInput) => (e: { target: { value: string } }) => setDraft({ ...draft, [key]: e.target.value });
  const field = (key: keyof ManualTradeInput) => ({ value: draft[key], onChange: set(key) });
  const preview = parseManualTrade(draft, accounts, new Date(), trade.account);
  const net = "columns" in preview ? Number(preview.columns.recordedNet) : null;
  const risk = "columns" in preview && preview.columns.initialRisk ? Number(preview.columns.initialRisk) : null;
  const r = net === null ? null : realizedR({ net, initialRisk: risk });

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (saving) return;
    if ("error" in preview) return setError(preview.error);
    setError("");
    setSaving(true);
    const result = await correctTrade(trade.id, draft);
    setSaving(false);
    if (!result.ok) return setError(result.error);
    onSaved("Trade corrected. Its journal notes and strategy are unchanged; every figure is recalculated.");
  }

  return (
    <Card className="panel strategy-form page-panel">
      <h2>Correct manual trade</h2>
      <p className="muted" style={{ fontSize: 12 }}>
        An audited correction of this historical manual record. Empty optional fields stay unknown. Trading P&L never creates a financial record.
      </p>
      <form onSubmit={submit} autoComplete="off" noValidate>
        <div className="strat-field-list">
          <Field label="Trading account" htmlFor="tradeAccount">
            <NativeSelect
              id="tradeAccount"
              value={draft.accountId}
              onValueChange={(v) => setDraft({ ...draft, accountId: v })}
              options={choices.map((a) => ({ value: a.id, label: accountLabel(a) }))}
            />
          </Field>
          <TextField id="tradeSymbol" label="Instrument" placeholder="XAUUSD" {...field("symbol")} />
          <Field label="Direction" htmlFor="tradeDirection">
            <NativeSelect id="tradeDirection" value={draft.direction} onValueChange={(v) => setDraft({ ...draft, direction: v })} options={[{ value: "Buy", label: "Buy" }, { value: "Sell", label: "Sell" }]} />
          </Field>
          <TextField id="tradeLots" label="Position size (lots, optional)" inputMode="decimal" placeholder="0.50" {...field("lots")} />
          <TextField id="tradeOpenedAt" type="datetime-local" label="Opened (Manila time, optional)" {...field("openedAt")} />
          <TextField id="tradeClosedAt" type="datetime-local" label="Closed (Manila time)" {...field("closedAt")} />
          <TextField id="tradeEntryPrice" label="Entry price (optional)" inputMode="decimal" {...field("entryPrice")} />
          <TextField id="tradeExitPrice" label="Exit price (optional)" inputMode="decimal" {...field("exitPrice")} />
          <TextField id="tradeStopLoss" label="Stop loss (optional)" inputMode="decimal" {...field("stopLoss")} />
          <TextField id="tradeTakeProfit" label="Take profit (optional)" inputMode="decimal" {...field("takeProfit")} />
          <Field label="P&L entered as" htmlFor="tradePnlBasis" help={draft.pnlBasis === "gross" ? "Costs are subtracted once. Enter each, 0 when none." : "Already after every cost. Costs are recorded, not subtracted again."}>
            <NativeSelect
              id="tradePnlBasis"
              value={draft.pnlBasis}
              onValueChange={(v) => setDraft({ ...draft, pnlBasis: v })}
              options={[{ value: "net", label: "Net (after costs)" }, { value: "gross", label: "Gross (before costs)" }]}
            />
          </Field>
          <TextField id="tradePnl" label={`P&L (${trade.currency ?? "USD"})`} inputMode="decimal" placeholder="245.00 or -50.00" {...field("pnl")} />
          <TextField id="tradeCommission" label={`Commission (${trade.currency ?? "USD"})`} inputMode="decimal" placeholder="Optional" {...field("commission")} />
          <TextField id="tradeSwap" label={`Swap (${trade.currency ?? "USD"})`} inputMode="decimal" placeholder="Optional" help="Negative when interest was received." {...field("swap")} />
          <TextField id="tradeOtherFees" label={`Other fees (${trade.currency ?? "USD"})`} inputMode="decimal" placeholder="Optional" {...field("otherFees")} />
          <TextField id="tradeInitialRiskEntry" label={`Initial risk (${trade.currency ?? "USD"}, optional)`} inputMode="decimal" placeholder="50.00" {...field("initialRisk")} />
          <TextField id="tradePlannedRrEntry" label="Planned risk : reward (optional)" placeholder="1:2" {...field("plannedRr")} />
        </div>
        <p className="muted" style={{ fontSize: 12 }} role="status">
          {`Net P&L ${net === null ? "—" : formatIn(net, trade.currency, true)} · Realized R ${r === null ? "N/A (initial risk not supplied)" : formatR(r)}`}
        </p>
        <div role="alert" className="text-xs text-negative">
          {error}
        </div>
        <div className="strat-actions" style={{ marginTop: 12 }}>
          <Button type="submit" variant="primary" disabled={saving}>
            {saving ? "Saving…" : "Save correction"}
          </Button>
          <Button onClick={onCancel} disabled={saving}>
            Cancel
          </Button>
        </div>
      </form>
    </Card>
  );
}

/** Removes a manual trade from every view and figure. The server keeps the row, its journal and an audit line. */
export function RemoveTradeButton({ trade, back }: { trade: Trade; back: string }) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const phrase = removalPhrase(trade.symbol);
  return (
    <>
      <Button variant="destructive" onClick={() => setOpen(true)}>
        Remove trade
      </Button>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent>
          <AlertDialogTitle>Remove this trade?</AlertDialogTitle>
          <AlertDialogDescription>
            {`${trade.symbol} · ${trade.date} · ${formatIn(trade.net, trade.currency, true)}. It leaves every list, total and report. Financial records are not affected.`}
          </AlertDialogDescription>
          <ConfirmPhraseForm
            phrase={phrase}
            action="Remove trade"
            warning="The trade cannot be restored from the app. Its record and audit history are kept."
            working="Removing…"
            onConfirm={async () => {
              const result = await removeSavedTrade(trade.id, phrase);
              if (!result.ok) return result.error;
              setOpen(false);
              navigate?.(back);
            }}
          />
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
