"use client";

import { useMemo, useState, type FormEvent } from "react";
import { Card } from "@/components/ui/card";
import { DataTable, type Column } from "@/components/common/data-table";
import { Badge, DetailPair } from "@/components/common/primitives";
import { Button } from "@/components/ui/button";
import { Field, formText, TextField } from "@/components/ui/field";
import { Checkbox } from "@/components/ui/input";
import { NativeSelect, toOptions } from "@/components/ui/native-select";
import { DEMO_TODAY } from "@/lib/dates";
import type { CashRecord, ExchangeRate, Trade } from "@/lib/domain/types";
import { followingRate } from "@/lib/finance/fx";
import { formatMoney } from "@/lib/format";
import { formatRate, isCurrency, parseRate, SUPPORTED_CURRENCIES } from "@/lib/finance/currency";
import { isValidIsoDate } from "@/lib/dates";
import { PERSONAL } from "@/lib/mode";
import { correctExchangeRateAction, createExchangeRateAction, refreshRatesAction, setReportingCurrencyAction } from "@/server/actions/currency";
import { callServer } from "@/state/saved-records";
import { getWorkspace, putRefreshedRates, putReportingCurrency, putSavedRates, useWorkspace } from "@/state/workspace-store";
import { fxSummary } from "@/components/layout/currency-select";

const CODES = toOptions(SUPPORTED_CURRENCIES);
const pairOf = (r: ExchangeRate) => `1 ${r.base} = ${formatRate(r.rate)} ${r.quote}`;

/**
 * P2G-R: the reporting currency and the exchange-rate catalog. P2I-R2: rates are fetched automatically on the server (Frankfurter, ECB
 * reference rates) and saved like any other rate. Manual entry and corrections stay as an advanced fallback with their audit history: a
 * correction is a new revision that keeps the old rate as evidence, and records locked to a corrected rate keep it unless moved.
 */
export function CurrencySettings() {
  const { reportingCurrency, rates, cash, trades, fx } = useWorkspace();
  return (
    <>
      <ReportingCurrency current={reportingCurrency} />
      <Card className="panel info-card">
        <h2>Exchange rates</h2>
        <p>{fxSummary(fx)}</p>
        <p>Each record converts with the rate of its own date. A day without a rate leaves the record unconverted, never zero.</p>
        {!PERSONAL && <p>Demo: rates and the reporting currency are kept for this visit only.</p>}
        <details className="import-details" open={!fx?.enabled}>
          <summary>Manual rates and corrections (advanced)</summary>
          <RateForm key={reportingCurrency} />
          <RateHistory rates={rates} lockedCounts={lockedCounts(cash)} cash={cash} trades={trades} />
        </details>
      </Card>
    </>
  );
}

function ReportingCurrency({ current }: { current: string }) {
  // Follows the saved currency until the owner picks another one: the saved value can arrive after the first render (e.g. after signing in).
  const [picked, setChosen] = useState<string | null>(null);
  const chosen = picked ?? current;
  const [status, setStatus] = useState("");
  const [saving, setSaving] = useState(false);
  async function save() {
    if (saving || chosen === current) return;
    if (!PERSONAL) {
      putReportingCurrency(chosen);
      setChosen(null);
      return setStatus(`Totals are now shown in ${chosen} for this visit.`);
    }
    setSaving(true);
    setStatus("");
    const answer = await callServer(() => setReportingCurrencyAction(chosen));
    setSaving(false);
    if (!answer.ok) return setStatus(answer.error);
    putReportingCurrency(answer.data.reportingCurrency);
    setChosen(null);
    setStatus(`Saved. Totals are now shown in ${answer.data.reportingCurrency}.`);
    // P2I-R2: rates for the new currency are fetched on the server; a failure leaves the totals partial and disclosed.
    const refreshed = await callServer(() => refreshRatesAction());
    if (refreshed.ok) putRefreshedRates(refreshed.data.rates, refreshed.data.fx, refreshed.data.transientRates);
  }
  return (
    <Card className="panel info-card">
      <h2>Reporting currency</h2>
      <DetailPair label="Saved reporting currency" value={current} />
      <p>
        Totals are shown in this currency. Original amounts and account currencies never change; each record is converted with the rate of
        its own date for the chosen currency, and records without one are shown as not converted.
      </p>
      <div className="v7-form-grid">
        <Field label="Reporting currency" htmlFor="reportingCurrency" help="USD is the default.">
          <NativeSelect id="reportingCurrency" value={chosen} options={CODES} onValueChange={setChosen} />
        </Field>
        <div className="full financial-actions">
          <Button variant="primary" onClick={save} disabled={saving || chosen === current}>
            {saving ? "Saving…" : "Save reporting currency"}
          </Button>
        </div>
        <span className="profile-status full" role="status">
          {status}
        </span>
      </div>
    </Card>
  );
}

/** Keyed by the reporting currency, so its default quote currency is the saved one, also when that arrives after the first render. */
function RateForm() {
  const { reportingCurrency } = useWorkspace();
  const [draftId, setDraftId] = useState(() => crypto.randomUUID());
  const [status, setStatus] = useState("");
  const [saving, setSaving] = useState(false);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (saving) return;
    const form = new FormData(e.currentTarget);
    const input = {
      id: draftId,
      base: formText(form, "rateBase"),
      quote: formText(form, "rateQuote"),
      date: formText(form, "rateDate"),
      rate: formText(form, "rateValue"),
      source: formText(form, "rateSource"),
      reference: formText(form, "rateReference"),
    };
    if (!PERSONAL) {
      const local = previewRate(input, getWorkspace().rates);
      if (typeof local === "string") return setStatus(local);
      putSavedRates([...getWorkspace().rates, local]);
      setDraftId(crypto.randomUUID());
      return setStatus(`Rate kept for this visit: 1 ${input.base} = ${input.rate} ${input.quote} on ${input.date}.`);
    }
    setSaving(true);
    setStatus("");
    const answer = await callServer(() => createExchangeRateAction(input));
    setSaving(false);
    if (!answer.ok) return setStatus(answer.error);
    putSavedRates(answer.data.rates);
    setDraftId(crypto.randomUUID());
    setStatus(`Rate saved: 1 ${input.base} = ${input.rate} ${input.quote} on ${input.date}. Every view was converted again.`);
  }
  return (
    <form onSubmit={submit} autoComplete="off" aria-label="Add exchange rate">
      <div className="v7-form-grid">
        <Field label="Original currency" htmlFor="rateBase">
          <NativeSelect id="rateBase" name="rateBase" defaultValue={reportingCurrency === "PHP" ? "USD" : "PHP"} options={CODES} />
        </Field>
        <Field label="Quote / reporting currency" htmlFor="rateQuote">
          <NativeSelect id="rateQuote" name="rateQuote" defaultValue={reportingCurrency} options={CODES} />
        </Field>
        <TextField id="rateDate" label="Effective date" type="date" required defaultValue={DEMO_TODAY} max={DEMO_TODAY} />
        <TextField id="rateValue" label="Exchange rate" inputMode="decimal" required placeholder="0.0175" help="Above zero, up to 10 decimals." />
        <TextField id="rateSource" label="Source" required maxLength={120} placeholder="Bank statement, broker, central bank" />
        <TextField id="rateReference" label="Reference (optional)" maxLength={160} placeholder="Statement or document reference" />
        <div className="full financial-actions">
          <Button variant="primary" type="submit" disabled={saving}>
            {saving ? "Saving…" : "Save exchange rate"}
          </Button>
        </div>
        <span className="profile-status full" role="alert">
          {status}
        </span>
      </div>
    </form>
  );
}

/** Demo only: the same checks as the server, for a rate kept in this visit. */
function previewRate(input: { id: string; base: string; quote: string; date: string; rate: string; source: string; reference: string }, rates: readonly ExchangeRate[]): ExchangeRate | string {
  const rate = parseRate(input.rate);
  if (!isCurrency(input.base) || !isCurrency(input.quote) || input.base === input.quote) return "Choose two different supported currencies.";
  if (!isValidIsoDate(input.date) || input.date > DEMO_TODAY) return `Enter a valid rate date, not after ${DEMO_TODAY}.`;
  if (!rate) return "Enter a rate above zero, with at most 10 whole digits and 10 decimals.";
  if (!input.source) return "Name the rate's source.";
  const taken = rates.some((r) => !r.supersededAt && r.date === input.date && ((r.base === input.base && r.quote === input.quote) || (r.base === input.quote && r.quote === input.base)));
  if (taken) return "A rate for this currency pair and day is already saved (either direction). Correct that rate instead.";
  return { id: input.id, base: input.base, quote: input.quote, date: input.date, rate, source: input.source, ...(input.reference && { reference: input.reference }), createdAt: new Date().toISOString() };
}

/** Saved records locked to each rate, so a correction says what it would leave or move. */
function lockedCounts(cash: readonly { fxRateId?: string; native?: { fxRateId?: string } }[]) {
  const counts = new Map<string, number>();
  for (const r of cash) {
    const id = r.native?.fxRateId ?? r.fxRateId;
    if (id) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return counts;
}

interface RateHistoryProps {
  rates: readonly ExchangeRate[];
  lockedCounts: Map<string, number>;
  cash: readonly CashRecord[];
  trades: readonly Trade[];
}

function RateHistory({ rates, lockedCounts: counts, cash, trades }: RateHistoryProps) {
  const [correcting, setCorrecting] = useState<ExchangeRate | null>(null);
  const sorted = useMemo(() => [...rates].sort((a, b) => b.date.localeCompare(a.date) || a.createdAt.localeCompare(b.createdAt)), [rates]);
  const columns: Column<ExchangeRate>[] = [
    { header: "Date", cell: (r) => r.date },
    { header: "Rate", cell: (r) => <><strong>{pairOf(r)}</strong>{r.reason && <span className="subcell">{`Correction: ${r.reason}`}</span>}</> },
    { header: "Source / reference", cell: (r) => <>{r.source}{r.reference && <span className="subcell">{r.reference}</span>}</> },
    { header: "Status", cell: (r) => <Badge label={r.supersededAt ? "Superseded" : r.supersedes ? "Corrected" : "Active"} tone={r.supersededAt ? "pending" : "neutral"} /> },
    { header: "Locked records", numeric: true, cell: (r) => counts.get(r.id) ?? 0 },
    {
      header: "Action",
      cell: (r) => !r.supersededAt && (
        <Button size="small" aria-label={`Correct ${pairOf(r)} on ${r.date}`} onClick={() => setCorrecting(r)}>
          Correct
        </Button>
      ),
    },
  ];
  return (
    <>
      <h3 className="mt-4">Saved rates and revisions</h3>
      <DataTable columns={columns} rows={sorted} rowKey={(r) => r.id} empty="No exchange rates saved yet." />
      {correcting && (
        <CorrectionForm
          rate={correcting}
          locked={counts.get(correcting.id) ?? 0}
          followingTrades={followingRate(trades, correcting.id)}
          followingCash={followingRate(cash, correcting.id)}
          onDone={() => setCorrecting(null)}
        />
      )}
    </>
  );
}

interface CorrectionFormProps {
  rate: ExchangeRate;
  locked: number;
  /** Converted with this rate and no lock of their own: the correction reconverts them. */
  followingTrades: readonly Trade[];
  followingCash: readonly CashRecord[];
  onDone: () => void;
}

/** Original amount and currency of a converted item. */
const original = (fx: CashRecord["fx"]) => (fx ? formatMoney(fx.originalAmount, fx.from) : "");

function CorrectionForm({ rate, locked, followingTrades, followingCash, onDone }: CorrectionFormProps) {
  const following = followingTrades.length + followingCash.length;
  const [draftId] = useState(() => crypto.randomUUID());
  const [status, setStatus] = useState("");
  const [saving, setSaving] = useState(false);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (saving) return;
    const form = new FormData(e.currentTarget);
    const input = {
      id: draftId,
      rate: formText(form, "correctRate"),
      source: formText(form, "correctSource"),
      reference: formText(form, "correctReference"),
      reason: formText(form, "correctReason"),
      reprice: form.get("correctReprice") === "on",
    };
    if (!PERSONAL) {
      const rates = getWorkspace().rates.map((r) => (r.id === rate.id ? { ...r, supersededAt: new Date().toISOString() } : r));
      const local = previewRate({ ...input, base: rate.base, quote: rate.quote, date: rate.date }, rates);
      if (typeof local === "string") return setStatus(local);
      if (!input.reason) return setStatus("Give the reason for the correction.");
      putSavedRates([...rates, { ...local, supersedes: rate.id, reason: input.reason }]);
      return onDone();
    }
    setSaving(true);
    setStatus("");
    const answer = await callServer(() => correctExchangeRateAction(rate.id, input));
    setSaving(false);
    if (!answer.ok) return setStatus(answer.error);
    // Moved records take the new rate in place; the stored (native) records are the ones replaced.
    const moved = new Set(answer.data.records);
    putSavedRates(answer.data.rates, getWorkspace().storedCash.filter((r) => moved.has(r.id)).map((r) => ({ ...r, fxRateId: input.id })));
    onDone();
  }
  return (
    <form onSubmit={submit} autoComplete="off" aria-label="Correct exchange rate" className="mt-4">
      <h3>{`Correct ${pairOf(rate)} on ${rate.date}`}</h3>
      <p>The saved rate is kept as superseded, with your reason. Records saved with it keep it unless you move them below.</p>
      <div className="v7-form-grid">
        <TextField id="correctRate" label="Corrected rate" inputMode="decimal" required defaultValue={formatRate(rate.rate)} />
        <TextField id="correctSource" label="Source" required maxLength={120} defaultValue={rate.source} />
        <TextField id="correctReference" label="Reference (optional)" maxLength={160} defaultValue={rate.reference} />
        <TextField id="correctReason" label="Reason for the correction" required maxLength={500} full />
        {following > 0 && (
          <div className="full" aria-label="Records the correction reconverts">
            <p>
              {`Reconverted with the corrected rate: these ${following} ${following === 1 ? "item follows" : "items follow"} the active rate of their day and have no locked rate. Original amounts never change; the superseded rate stays as evidence.`}
            </p>
            <ul>
              {followingTrades.map((t) => (
                <li key={`t-${t.id}`}>{`Trade ${t.date} · ${t.symbol} · ${original(t.fx)}`}</li>
              ))}
              {followingCash.map((r) => (
                <li key={`c-${r.id}`}>{`Record ${r.date} · ${r.description || r.kind} · ${original(r.fx)}`}</li>
              ))}
            </ul>
            <label className="switch">
              <Checkbox name="correctConfirm" required /> {`I reviewed the ${following} reconverted ${following === 1 ? "item" : "items"}`}
            </label>
          </div>
        )}
        {PERSONAL && locked > 0 && (
          <label className="switch full">
            <Checkbox name="correctReprice" /> {`Also convert the ${locked} saved ${locked === 1 ? "record" : "records"} locked to this rate with the correction (each change is audited)`}
          </label>
        )}
        <div className="full financial-actions">
          <Button variant="primary" type="submit" disabled={saving}>
            {saving ? "Saving…" : "Save correction"}
          </Button>
          <Button onClick={onDone}>Cancel</Button>
        </div>
        <span className="profile-status full" role="alert">
          {status}
        </span>
      </div>
    </form>
  );
}
