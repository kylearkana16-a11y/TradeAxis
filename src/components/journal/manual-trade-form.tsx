"use client";

import { useRef, useState, type FormEvent } from "react";
import { accountLabel } from "@/components/common/filters";
import { ConfirmPhraseForm } from "@/components/common/confirm-phrase-form";
import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, TextField } from "@/components/ui/field";
import { NativeSelect } from "@/components/ui/native-select";
import { isActive, type Trade } from "@/lib/domain/types";
import { realizedR } from "@/lib/finance/r-multiple";
import { formatR, formatUsd } from "@/lib/format";
import { MANUAL_TRADE_KEYS, manualTradeDraft, parseManualTrade, removalPhrase, type ManualTradeInput } from "@/lib/trades/manual-trade";
import { useNavigate } from "@/state/navigation";
import { correctTrade, createTrade, formId, removeSavedTrade } from "@/state/trading-saves";
import { useWorkspace } from "@/state/workspace-store";

const UNASSIGNED = "unassigned";
const empty = Object.fromEntries(MANUAL_TRADE_KEYS.map((k) => [k, ""])) as unknown as ManualTradeInput;

/**
 * Manual trade entry and correction (personal mode, P2F). The server validates the same text again with the same rules and stores
 * exact decimals. Values left empty stay unknown; nothing is filled in. No broker identifier is ever invented for a manual trade.
 */
export function ManualTradeForm({ trade, onSaved, onCancel }: { trade?: Trade; onSaved: (message: string, id: string) => void; onCancel: () => void }) {
  const { accounts, strategies } = useWorkspace();
  const choices = accounts.filter((a) => isActive(a) || a.id === trade?.account);
  const [draft, setDraft] = useState<ManualTradeInput>(() =>
    trade ? manualTradeDraft(trade) : { ...empty, accountId: choices[0]?.id ?? "", direction: "Buy", pnlBasis: "net" },
  );
  const [strategyId, setStrategyId] = useState(UNASSIGNED);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  // Chosen once when the form opens, so a repeated submission saves one trade.
  const id = useRef(trade?.id ?? formId());

  const set = (key: keyof ManualTradeInput) => (e: { target: { value: string } }) => setDraft({ ...draft, [key]: e.target.value });
  const field = (key: keyof ManualTradeInput) => ({ value: draft[key], onChange: set(key) });
  const preview = parseManualTrade(draft, accounts, new Date(), trade?.account);
  const net = "columns" in preview ? Number(preview.columns.recordedNet) : null;
  const risk = "columns" in preview && preview.columns.initialRisk ? Number(preview.columns.initialRisk) : null;
  const r = net === null ? null : realizedR({ net, initialRisk: risk });

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (saving) return;
    if ("error" in preview) return setError(preview.error);
    setError("");
    setSaving(true);
    const result = trade
      ? await correctTrade(trade.id, draft)
      : await createTrade(id.current, draft, strategyId === UNASSIGNED ? null : strategyId);
    setSaving(false);
    if (!result.ok) return setError(result.error);
    onSaved(trade ? "Trade corrected. Its journal notes and strategy are unchanged; every figure is recalculated." : "Manual trade saved.", result.data.trade.id);
  }

  if (!choices.length) {
    return (
      <Card className="panel strategy-form page-panel">
        <h2>Add manual trade</h2>
        <p className="muted">Add a trading account first. A trade always belongs to one of your accounts.</p>
        <Button onClick={onCancel}>Close</Button>
      </Card>
    );
  }

  return (
    <Card className="panel strategy-form page-panel">
      <h2>{trade ? "Correct manual trade" : "Add manual trade"}</h2>
      <p className="muted" style={{ fontSize: 12 }}>
        A closed trade entered by hand. Empty optional fields stay unknown. Trading P&L never creates a financial record.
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
          <TextField id="tradePnl" label="P&L (USD)" inputMode="decimal" placeholder="245.00 or -50.00" {...field("pnl")} />
          <TextField id="tradeCommission" label="Commission (USD)" inputMode="decimal" placeholder="Optional" {...field("commission")} />
          <TextField id="tradeSwap" label="Swap (USD)" inputMode="decimal" placeholder="Optional" help="Negative when interest was received." {...field("swap")} />
          <TextField id="tradeOtherFees" label="Other fees (USD)" inputMode="decimal" placeholder="Optional" {...field("otherFees")} />
          <TextField id="tradeInitialRiskEntry" label="Initial risk (USD, optional)" inputMode="decimal" placeholder="50.00" {...field("initialRisk")} />
          <TextField id="tradePlannedRrEntry" label="Planned risk : reward (optional)" placeholder="1:2" {...field("plannedRr")} />
          {!trade && (
            <Field label="Primary strategy" htmlFor="tradeStrategyEntry">
              <NativeSelect
                id="tradeStrategyEntry"
                value={strategyId}
                onValueChange={setStrategyId}
                options={[{ value: UNASSIGNED, label: "Unassigned / needs review" }, ...strategies.filter((s) => !s.archivedAt).map((s) => ({ value: s.id, label: s.name }))]}
              />
            </Field>
          )}
        </div>
        <p className="muted" style={{ fontSize: 12 }} role="status">
          {`Net P&L ${net === null ? "—" : formatUsd(net, true)} · Realized R ${r === null ? "N/A (initial risk not supplied)" : formatR(r)}`}
        </p>
        <div role="alert" className="text-xs text-negative">
          {error}
        </div>
        <div className="strat-actions" style={{ marginTop: 12 }}>
          <Button type="submit" variant="primary" disabled={saving}>
            {saving ? "Saving…" : trade ? "Save correction" : "Save trade"}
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
            {`${trade.symbol} · ${trade.date} · ${formatUsd(trade.net, true)}. It leaves every list, total and report. Financial records are not affected.`}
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
